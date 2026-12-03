"""Loopback-only workspace, API, and maintenance commands."""
import argparse
import functools
import json
import os
import re
import subprocess
import sys
import threading
import webbrowser
import zipfile
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urlsplit

import engine

HERE = Path(__file__).resolve().parent
WEB = HERE / "web"
HOST = "127.0.0.1"


@functools.lru_cache(maxsize=2)
def development(directory, checksum):
    return engine.read_sales(directory / "development" / "sales.csv.gz", checksum)


@functools.lru_cache(maxsize=2)
def prediction(directory, run_id, mode, checksum):
    return engine.read_sales(directory / "run" / f"{mode}.csv.gz", checksum)


class Workspace:
    def __init__(self, data):
        self.data = data
        self.data.mkdir(parents=True, exist_ok=True)
        self.pointer = self.data / "active.json"
        self.lock = threading.Lock()
        self.job = None

    def directory(self):
        if not self.pointer.exists():
            return None
        dataset = engine.load(self.pointer)["id"]
        if not re.fullmatch("[0-9a-f]{20}", dataset):
            raise ValueError("Invalid local dataset identifier.")
        return self.data / dataset

    def status(self):
        directory = self.directory()
        manifest = engine.load(directory / "manifest.json") if directory else None
        run_file = directory / "run" / "manifest.json" if directory else None
        evaluation_file = directory / "run" / "evaluation.json" if directory else None
        return {"manifest": manifest, "run": engine.load(run_file) if run_file and run_file.exists() else None,
                "evaluated": bool(evaluation_file and evaluation_file.exists()),
                "job": dict(self.job) if self.job else None,
                "calendar": {str(week): event for week, event in engine.ANNOUNCED.items()}}

    def start(self, operation, payload=None):
        if not self.lock.acquire(blocking=False):
            raise ValueError("A data job is already running. Wait for it to finish.")
        try:
            directory = self.directory()
            if operation != "import" and directory is None:
                raise ValueError("Import weekly sales first.")
            if operation == "evaluate" and not (directory / "run" / "manifest.json").exists():
                raise ValueError("Prepare a frozen forecast first.")
            self.job = {"operation": operation, "state": "running", "message": "Starting"}
            thread = threading.Thread(target=self.work, args=(operation, directory, payload), daemon=True)
            thread.start()
            return self.status()
        except Exception:
            self.lock.release()
            raise

    def work(self, operation, directory, payload):
        def progress(message):
            self.job["message"] = message

        try:
            if operation == "import":
                manifest = engine.import_dataset(self.data, payload, progress)
                engine.atomic_json(self.pointer, {"id": manifest["id"]})
            else:
                env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
                with subprocess.Popen([sys.executable, "-B", "-u", str(HERE / "app.py"), operation, str(directory)],
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                      text=True, encoding="utf-8", env=env) as task:
                    for line in task.stdout:
                        progress(line.strip())
                    if task.wait():
                        raise ValueError(self.job["message"])
            self.job.update(state="done", message={"import": "Data imported and holdout sealed",
                                                  "train": "Forecast frozen", "evaluate": "Evaluation complete"}[operation])
        except (ValueError, OSError, RuntimeError, zipfile.BadZipFile) as exc:
            self.job.update(state="error", message=str(exc))
        except Exception:
            self.job.update(state="error", message="The operation failed. See the console for details.")
            raise
        finally:
            self.lock.release()

    def report(self, context):
        directory = self.directory()
        if not directory:
            raise ValueError("Import weekly sales to see a report.")
        manifest = engine.load(directory / "manifest.json")
        actual = development(directory, manifest["development_hash"])
        run_file = directory / "run" / "manifest.json"
        run = engine.load(run_file) if run_file.exists() else None
        mode = run["model"] if run else None
        if context.get("dataset") != manifest["id"]:
            raise ValueError("The active dataset changed. Refresh the dashboard to view it.")
        if any(value is not None and not isinstance(value, dict) for value in
               (context.get("event"), context.get("cost"))):
            raise ValueError("Invalid scenario or cost assumptions.")
        forecasts = prediction(directory, run["id"], mode, run["prediction_hashes"][mode]) if run else {}
        return engine.report(manifest, run, actual, forecasts, context)

    def evaluation(self):
        directory = self.directory()
        path = directory / "run" / "evaluation.json" if directory else None
        return engine.load(path) if path and path.exists() else None

    def ask(self, text, context):
        if not isinstance(text, str) or not text.strip() or len(text) > 400:
            raise ValueError("Enter a question of up to 400 characters.")
        if not isinstance(context, dict):
            raise ValueError("Choose a report before asking about its results.")
        text = re.sub(r"\s+", " ", text).strip()
        query = text.lower()
        if re.search(r"\b(accuracy|accurate|wape|backtest|testing)\b", query):
            results = self.evaluation()
            message = "Use Forecast accuracy to prepare predictions and explicitly evaluate the sealed weeks."
            if results:
                wape = results["metrics"]["covered_stores"]["wape"]
                message = (f"Covered-store weekly error was {wape:.2f}% WAPE over the ten sealed weeks."
                           if wape is not None else "Covered-store WAPE is undefined because measured sales sum to zero in absolute value.")
            return {"intent": "Forecast accuracy", "message": message, "page": "accuracy"}
        if re.search(r"\b(dataset|import|source|available data)\b", query):
            manifest = self.status()["manifest"]
            message = (f"{manifest['development_rows']:,} development rows from {manifest['first']} through {manifest['origin']}."
                       if manifest else "Import the Walmart Recruiting weekly sales files to see coverage.")
            return {"intent": "Data availability", "message": message, "page": "data"}
        if re.search(r"\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b", query):
            return {"intent": "Clarify dates", "message": "Write each date as YYYY-MM-DD to remove ambiguity."}
        dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", query)
        if not dates:
            month = r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?"
            named = re.findall(rf"\b({month})\s+(\d{{1,2}})(?:,?\s+(\d{{4}}))?\b", query)
            if named:
                year = next((year for _, _, year in reversed(named) if year), None)
                if not year:
                    return {"intent": "Clarify dates", "message": "Please include the year with the date."}
                dates = [datetime.strptime(f"{month[:3]} {day} {specific_year or year}", "%b %d %Y").date().isoformat()
                         for month, day, specific_year in named]
        stores = [int(item) for item in re.findall(r"\bstore\s+(\d{1,2})\b", query)]
        depts = [int(item) for item in re.findall(r"\b(?:dept\.?|department)\s+(\d{1,2})\b", query)]
        if re.search(r"\b(daily|wednesday|tuesday|monday|thursday|friday|saturday|sunday)\b", query) and not dates:
            return {"intent": "Weekly data", "message": "This dataset records weekly sales. Enter a full date to see its estimated share."}
        update = dict(context)
        if len(dates) > 2:
            return {"intent": "Clarify dates", "message": "Use one start date and one end date per report."}
        if dates:
            update.update(start=dates[0], end=dates[-1])
        elif match := re.search(r"\bnext\s+(?:(\d+|two|four)\s+)?(week|weeks|month)\b", query):
            number, unit = match.groups()
            count = 4 if unit == "month" else {"two": 2, "four": 4, None: 1}.get(number, number)
            count = int(count)
            if not 1 <= count <= 10:
                return {"intent": "Clarify forecast", "message": "Choose 1 to 10 weeks ahead of the August 2012 origin."}
            update.update(start=str(engine.ORIGIN + engine.DAY), end=str(engine.ORIGIN + count * engine.WEEK))
        elif match := re.search(r"\blast\s+([1-9]\d?)?\s*weeks?\b", query):
            count = int(match.group(1) or 1)
            update.update(start=str(engine.ORIGIN - count * engine.WEEK + engine.DAY), end=str(engine.ORIGIN))
        elif re.search(r"\b(today|tomorrow|yesterday|this year|next year|this week|next quarter|\d{4})\b", query) or re.search(rf"\b(?:{month})\b", query):
            return {"intent": "Clarify dates", "message": "Enter exact dates for the 2010–2012 historical replay."}
        elif "forecast" in query and not ("same" in query or "those dates" in query):
            update.update(start=str(engine.ORIGIN + engine.DAY), end=str(engine.ORIGIN + 4 * engine.WEEK))
        direction = re.search(r"(\d+(?:\.\d+)?)\s*%\s*(lower|higher|down|up|less|more)", query)
        if direction:
            number, word = direction.groups()
            return {"intent": "Plan a scenario", "message": "Review the dates and confirm the assumed effect in Events & scenarios.",
                    "page": "scenarios", "suggestion": float(number) * (-1 if word in {"lower", "down", "less"} else 1)}
        if re.search(r"\b(promotion|event|closure|festival)\b", query):
            return {"intent": "Plan a scenario", "message": "Choose the dates, affected scope, and any expected sales change.",
                    "page": "scenarios"}
        if not re.search(r"\b(sales?|forecast|sell|sold|profit|loss|costs?|compare|holiday|revenue)\b", query):
            return {"intent": "Choose a question", "message": "Try sales for a date range, compare two stores, ask about profit, or check accuracy."}
        if re.search(r"\bstore\s+\d{3,}|\bdepartment\s+\d{3,}", query):
            return {"intent": "Clarify scope", "message": "Pick a store or department ID from the dashboard filters."}
        if len(stores) > 2 or len(depts) > 2:
            return {"intent": "Clarify scope", "message": "Compare two IDs at a time, or use the dashboard rankings."}
        if "all stores" in query:
            update["store"] = None
        if "all departments" in query:
            update["department"] = None
        if stores:
            update["store"] = stores[0]
        if depts:
            update["department"] = depts[0]
        data = self.report(update)
        if "compare" in query and max(len(stores), len(depts)) >= 2:
            field, values = ("store", stores) if len(stores) >= 2 else ("department", depts)
            compared = self.report({**update, field: values[1]})
            return {"intent": f"Compare {field}s", "report": data, "comparison": compared, "context": update}
        if re.search(r"\bholiday", query):
            return {"intent": "Compare holiday weeks", "report": data, "context": update, "page": "history"}
        if re.search(r"\b(profit|loss|costs?)\b", query):
            return {"intent": "Estimate profit", "report": data, "context": update, "page": "costs"}
        return {"intent": "Sales for the selected dates", "report": data, "context": update,
                "page": "forecast" if data["end"] > str(engine.ORIGIN) else "history"}


class Handler(BaseHTTPRequestHandler):
    server_version = "RetailForecast"
    sys_version = ""

    def reply(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        self.end_headers()
        self.wfile.write(data)

    def json(self, data, status=200):
        self.reply(status, json.dumps(data, allow_nan=False).encode(), "application/json; charset=utf-8")

    def local(self):
        hosts = {f"{host}:{self.server.server_port}" for host in (HOST, "localhost")}
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        return (host in hosts and self.headers.get("Sec-Fetch-Site") not in {"cross-site", "same-site"}
                and (not origin or origin == f"http://{host}"))

    def do_GET(self):
        if not self.local():
            self.json({"error": "Open the workspace on localhost."}, 403)
            return
        path = urlsplit(self.path).path
        assets = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
                  "/app.js": ("app.js", "text/javascript"), "/viewer.js": ("viewer.js", "text/javascript")}
        if path in assets:
            filename, kind = assets[path]
            self.reply(200, (WEB / filename).read_bytes(), f"{kind}; charset=utf-8")
        elif path == "/health":
            self.json({"status": "ready", "app": "Retail Forecast"})
        elif path == "/api/v1/status":
            self.json(self.server.workspace.status())
        elif path == "/api/v1/evaluation":
            self.json(self.server.workspace.evaluation())
        else:
            self.json({"error": "Page not found."}, 404)

    def do_POST(self):
        if not self.local():
            self.json({"error": "Only the local workspace can submit requests."}, 403)
            return
        path = urlsplit(self.path).path
        workspace = self.server.workspace
        try:
            size = int(self.headers.get("Content-Length", "0"))
            limit = engine.FILE_LIMIT if path == "/api/v1/import" else 24 * 1024
            if not 0 < size <= limit:
                raise ValueError(f"Request size must be between 1 and {limit:,} bytes.")
            body = self.rfile.read(size)
            if path == "/api/v1/import":
                if self.headers.get_content_type() != "application/octet-stream":
                    raise ValueError("Upload the CSV or ZIP using the data page.")
                self.json(workspace.start("import", body), 202)
                return
            if self.headers.get_content_type() != "application/json":
                raise ValueError("Expected a JSON request.")
            data = json.loads(body)
            if not isinstance(data, dict):
                raise ValueError("Expected a request object.")
            if path == "/api/v1/report":
                self.json(workspace.report(data))
            elif path == "/api/v1/ask":
                self.json(workspace.ask(data.get("text"), data.get("context", {})))
            elif path in ("/api/v1/train", "/api/v1/evaluate"):
                self.json(workspace.start(path.rsplit("/", 1)[1]), 202)
            else:
                self.json({"error": "Page not found."}, 404)
        except (ValueError, TypeError, OSError, OverflowError) as exc:
            self.json({"error": str(exc)}, 400)


def serve(args):
    try:
        server = ThreadingHTTPServer((HOST, args.port), Handler)
    except OSError:
        if args.open:
            url = f"http://{HOST}:{args.port}"
            try:
                with urlopen(f"{url}/health", timeout=1) as response:
                    if json.load(response).get("app") == "Retail Forecast":
                        webbrowser.open(url)
                        return
            except (OSError, ValueError, AttributeError):
                pass
        raise
    server.workspace = Workspace(args.data)
    url = f"http://{HOST}:{server.server_port}"
    print(f"Retail Forecast is running at {url}", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="operation", required=True)
    launch = commands.add_parser("serve")
    default_folder = Path(os.environ.get("LOCALAPPDATA", HERE / ".local")) / "Retail Forecast" / "data"
    launch.add_argument("--data", type=Path, default=default_folder)
    launch.add_argument("--port", type=int, default=8765)
    launch.add_argument("--open", action="store_true")
    for command in ("train", "evaluate"):
        commands.add_parser(command).add_argument("dataset", type=Path)
    args = parser.parse_args()
    if args.operation == "serve":
        serve(args)
    else:
        try:
            {"train": engine.train, "evaluate": engine.evaluate}[args.operation](args.dataset.resolve())
        except (ValueError, OSError) as exc:
            parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
