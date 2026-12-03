"""Weekly sales import, fixed-origin evaluation, and shared report calculations."""
import csv
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import tempfile
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

FIRST = date(2010, 2, 5)
ORIGIN = date(2012, 8, 17)
LAST = date(2012, 10, 26)
WEEK = timedelta(days=7)
DAY = timedelta(days=1)
HORIZON = 10
FILE_LIMIT = 48 * 1024 * 1024
SOURCE = "https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data"
HOLIDAYS = {
    "Super Bowl": ["2010-02-12", "2011-02-11", "2012-02-10", "2013-02-08"],
    "Labor Day": ["2010-09-10", "2011-09-09", "2012-09-07", "2013-09-06"],
    "Thanksgiving": ["2010-11-26", "2011-11-25", "2012-11-23", "2013-11-29"],
    "Christmas": ["2010-12-31", "2011-12-30", "2012-12-28", "2013-12-27"],
}
ANNOUNCED = {date.fromisoformat(day): event for event, dates in HOLIDAYS.items() for day in dates}
SCHEMAS = {
    "train.csv": {"Store", "Dept", "Date", "Weekly_Sales", "IsHoliday"},
    "stores.csv": {"Store", "Type", "Size"},
    "features.csv": {"Store", "Date", "Temperature", "Fuel_Price", "CPI", "Unemployment", "IsHoliday",
                     *(f"MarkDown{i}" for i in range(1, 6))},
    "test.csv": {"Store", "Dept", "Date", "IsHoliday"},
}
EXPECTED = {"train.csv": 421570, "stores.csv": 45, "features.csv": 8190, "test.csv": 115064}
MODELS = ("recent", "average", "seasonal", "holiday", "scaled")
MODEL_NAMES = {
    "recent": "Last recorded week",
    "average": "Recent 4-week average",
    "seasonal": "Same week last year",
    "holiday": "Prior year, holiday aligned",
    "scaled": "Seasonal with recent trend",
}


def iso(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("Use a complete date in YYYY-MM-DD format.")
    return date.fromisoformat(value)


def weeks(start, end):
    return (start + n * WEEK for n in range((end - start) // WEEK + 1))


def friday(day):
    return day + timedelta(days=(4 - day.weekday()) % 7)


def cents(value):
    return int(Decimal(value).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def amount(value, lower, upper):
    try:
        value = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("Enter a valid number.") from exc
    if not value.is_finite() or not lower <= value <= upper:
        raise ValueError(f"Enter a number between {lower} and {upper}.")
    return value


def sha(data):
    return hashlib.sha256(data).hexdigest()


def atomic_json(path, value):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as tmp:
        json.dump(value, tmp, separators=(",", ":"), allow_nan=False)
    try:
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def unpack(data):
    if not data.startswith(b"PK"):
        return {"train.csv": data}
    found = {}
    total = 0

    def scan(blob, depth=0):
        nonlocal total
        with zipfile.ZipFile(io.BytesIO(blob)) as archive:
            if len(archive.infolist()) > 100:
                raise ValueError("Too many entries in the ZIP.")
            for item in archive.infolist():
                path = item.filename.replace("\\", "/")
                if path.startswith("/") or ":" in path or ".." in path.split("/"):
                    raise ValueError("The ZIP contains an unsafe filename.")
                name = path.split("/")[-1].lower()
                nested = name.endswith(".csv.zip") and name[:-4] in SCHEMAS and depth == 0
                if item.is_dir() or (name not in SCHEMAS and not nested):
                    continue
                total += item.file_size
                if total > FILE_LIMIT:
                    raise ValueError("Uncompressed CSVs exceed the 48 MB import limit.")
                contents = archive.read(item)
                if nested:
                    scan(contents, depth + 1)
                elif name in found:
                    raise ValueError(f"The ZIP contains more than one {name}.")
                else:
                    found[name] = contents

    scan(data)
    if "train.csv" not in found:
        raise ValueError("The ZIP must contain train.csv or train.csv.zip.")
    return found


def read_source(name, data, progress):
    rows = csv.DictReader(io.StringIO(data.decode("utf-8-sig")))
    if not rows.fieldnames or len(set(rows.fieldnames)) != len(rows.fieldnames):
        raise ValueError(f"{name} has missing or duplicate headers.")
    if not SCHEMAS[name].issubset(rows.fieldnames):
        missing = ", ".join(sorted(SCHEMAS[name] - set(rows.fieldnames)))
        raise ValueError(f"{name} is missing columns: {missing}.")
    results, keys, flags, types, missingness = [], set(), {}, {}, Counter()
    for number, row in enumerate(rows, 2):
        try:
            if None in row or any(value is None for value in row.values()):
                raise ValueError("Incorrect number of fields.")
            store = int(row["Store"])
            if not 1 <= store <= 45:
                raise ValueError("Store ID must be within 1–45.")
            if name == "stores.csv":
                if row["Type"] not in {"A", "B", "C"} or int(row["Size"]) <= 0:
                    raise ValueError("Invalid store type or size.")
                key = (store,)
                types[str(store)] = {"type": row["Type"], "size": int(row["Size"])}
            else:
                day = iso(row["Date"])
                holiday = row["IsHoliday"].strip().lower()
                if day.weekday() != 4 or holiday not in ("true", "false"):
                    raise ValueError("Each row needs a Friday date and True or False for IsHoliday.")
                flag = holiday == "true"
                if flag != (day in ANNOUNCED) or flags.setdefault((store, day), flag) != flag:
                    raise ValueError("Holiday flag conflicts with the competition calendar or another row.")
                if name == "features.csv":
                    key = store, day
                    for field in SCHEMAS[name] - {"Store", "Date", "IsHoliday"}:
                        if row[field].strip().upper() in {"", "NA", "N/A", "NULL"}:
                            missingness[field] += 1
                        else:
                            amount(row[field], -10**12, 10**12)
                else:
                    dept = int(row["Dept"])
                    if not 1 <= dept <= 99:
                        raise ValueError("Department ID must be within 1–99.")
                    key = store, dept, day
                    if name == "train.csv":
                        sales = amount(row["Weekly_Sales"], -10**12, 10**12) * 100
                        if sales != int(sales):
                            raise ValueError("Sales values must have cent precision.")
                        results.append((store, dept, day.isoformat(), int(sales)))
            if key in keys:
                raise ValueError("Duplicate weekly key.")
            keys.add(key)
            if number % 100000 == 0:
                progress(f"Auditing {name} · {number - 1:,} rows checked")
        except (KeyError, TypeError, ValueError, InvalidOperation) as exc:
            raise ValueError(f"{name}, row {number}: {exc}") from exc
    if not keys:
        raise ValueError(f"{name} contains no records.")
    dates = sorted({key[-1].isoformat() for key in keys if name != "stores.csv"})
    audit = {"sha256": sha(data), "rows": len(keys), "missing": dict(missingness),
             "stores": sorted({key[0] for key in keys}), "first": dates[0] if dates else None,
             "last": dates[-1] if dates else None, "columns": rows.fieldnames}
    return results, flags, types, audit


def write_sales(path, rows):
    with path.open("wb") as stream:
        with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed:
            with io.TextIOWrapper(compressed, encoding="utf-8", newline="") as out:
                csv.writer(out).writerows(rows)
    return sha(path.read_bytes())


def import_dataset(root, blob, progress=print):
    files = unpack(blob)
    dataset_id = sha("".join(f"{name}:{sha(data)}\n" for name, data in sorted(files.items())).encode())[:20]
    destination = root / dataset_id
    if destination.is_dir():
        return load(destination / "manifest.json")
    reports, store_types, flags = {}, {}, {}
    for name, data in files.items():
        progress(f"Auditing {name}")
        records, flags[name], types, reports[name] = read_source(name, data, progress)
        store_types.update(types)
        if name == "train.csv":
            rows = records
    observed = {date.fromisoformat(row[2]) for row in rows}
    if observed != set(weeks(FIRST, LAST)):
        raise ValueError(f"Expected 143 complete Friday anchors from {FIRST} to {LAST}. "
                         f"Found {len(observed)} anchors from {min(observed)} to {max(observed)}.")
    if "stores.csv" in reports:
        for name, audit in reports.items():
            if set(audit["stores"]) - set(reports["stores.csv"]["stores"]):
                raise ValueError(f"{name} references stores missing from stores.csv.")
    feature_flags = flags.get("features.csv", {})
    if feature_flags and any(key not in feature_flags or feature_flags[key] != flag
                             for file in ("train.csv", "test.csv") for key, flag in flags.get(file, {}).items()):
        raise ValueError("The feature dates or holiday flags do not cover the sales keys.")
    if "test.csv" in flags and {day for _, day in flags["test.csv"]} != set(weeks(LAST + WEEK, date(2013, 7, 26))):
        raise ValueError("test.csv should span all 39 unlabeled Fridays from 2012-11-02 through 2013-07-26.")
    development = [row for row in rows if row[2] <= ORIGIN.isoformat()]
    holdout = [row for row in rows if row[2] > ORIGIN.isoformat()]
    warnings = [f"{name} has {audit['rows']:,} rows. The published count is {EXPECTED[name]:,}."
                for name, audit in reports.items() if audit["rows"] != EXPECTED[name]]
    warnings.extend(f"{name} was not supplied." for name in SCHEMAS if name not in files)
    manifest = {
        "id": dataset_id, "source": SOURCE, "license": "Subject to the Kaggle competition rules",
        "imported": datetime.now(timezone.utc).isoformat(), "files": reports, "warnings": warnings,
        "first": FIRST.isoformat(), "origin": ORIGIN.isoformat(), "last": LAST.isoformat(),
        "stores": sorted({row[0] for row in development}), "departments": sorted({row[1] for row in development}),
        "development_rows": len(development), "holdout_rows": len(holdout),
        "negative_development_rows": sum(row[3] < 0 for row in development), "store_types": store_types,
    }
    root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix=".import-", dir=root))
    try:
        (temporary / "development").mkdir()
        (temporary / "sealed").mkdir()
        manifest["development_hash"] = write_sales(temporary / "development" / "sales.csv.gz", development)
        manifest["holdout_hash"] = write_sales(temporary / "sealed" / "sales.csv.gz", holdout)
        atomic_json(temporary / "manifest.json", manifest)
        temporary.rename(destination)
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)
    return manifest


def read_sales(path, expected=None):
    if expected and sha(path.read_bytes()) != expected:
        raise ValueError("The dataset checksum has changed. Restore a trusted copy.")
    series = defaultdict(dict)
    with gzip.open(path, "rt", encoding="utf-8", newline="") as source:
        for store, dept, week, value in csv.reader(source):
            series[int(store), int(dept)][date.fromisoformat(week)] = int(value)
    return dict(series)


def available(history, origin):
    if any(day > origin for day in history):
        raise ValueError("Only observations through the forecast origin can be used.")
    recent = [history[origin - n * WEEK] for n in range(4) if origin - n * WEEK in history]
    recent = recent or [history[max(history)]]
    older = [history[origin - (n + 52) * WEEK] for n in range(4) if origin - (n + 52) * WEEK in history]
    average = sum(recent) / len(recent)
    scale = max(.5, min(1.5, average / (sum(older) / len(older)))) if older and min(older) > 0 and average > 0 else 1
    return recent[0], average, scale


def guess(history, week, cache, mode):
    recent, average, scale = cache
    if mode == "recent":
        return recent
    if mode == "average":
        return average
    previous = week - 52 * WEEK
    holiday = ANNOUNCED.get(week)
    if holiday and mode in ("holiday", "scaled"):
        previous = next((date.fromisoformat(day) for day in HOLIDAYS[holiday]
                         if day.startswith(str(week.year - 1))), previous)
    value = history.get(previous)
    return average if value is None else value * (scale if mode == "scaled" else 1)


def active(series, origin):
    cutoff = origin - 51 * WEEK
    for key, history in series.items():
        history = {day: value for day, value in history.items() if day <= origin}
        if history and max(history) >= cutoff:
            yield key, history, available(history, origin)


def calculate_predictions(series, origin, models):
    predicted = {mode: {} for mode in models}
    for key, history, stats in active(series, origin):
        for mode in models:
            predicted[mode][key] = {
                week: cents(guess(history, week, stats, mode))
                for week in weeks(origin + WEEK, origin + HORIZON * WEEK)
            }
    return predicted


def metrics(samples):
    errors = [prediction - actual for _, actual, prediction in samples]
    count = len(errors)
    denominator = sum(abs(actual) for _, actual, _ in samples)
    weights = [5 if day in ANNOUNCED else 1 for day, _, _ in samples]
    return {"n": count, "wape": 100 * sum(map(abs, errors)) / denominator if denominator else None,
            "mae": sum(map(abs, errors)) / count / 100 if count else None,
            "wmae": sum(abs(error) * weight for error, weight in zip(errors, weights)) / sum(weights) / 100 if count else None,
            "rmse": (sum(error**2 for error in errors) / count)**.5 / 100 if count else None,
            "bias": sum(errors) / count / 100 if count else None}


def score(predictions, actuals):
    groups = defaultdict(list)
    network, store_weeks, department_weeks = defaultdict(lambda: [0, 0]), defaultdict(lambda: [0, 0]), defaultdict(lambda: [0, 0])
    missing = 0
    for (store, dept), history in actuals.items():
        expected = predictions.get((store, dept), {})
        for week, actual in history.items():
            predicted = expected.get(week)
            if predicted is None:
                missing += 1
                predicted = 0
            groups["store_department"].append((week, actual, predicted))
            for bucket in (network[week], store_weeks[store, week], department_weeks[dept, week]):
                bucket[0] += actual
                bucket[1] += predicted
    groups["covered_stores"] = [(week, *pair) for week, pair in sorted(network.items())]
    groups["store_week"] = [(week, *pair) for (_, week), pair in store_weeks.items()]
    for (store, week), pair in store_weeks.items():
        groups[f"Store {store:02}"].append((week, *pair))
    for (dept, week), pair in department_weeks.items():
        groups[f"Department {dept:02}"].append((week, *pair))
    total = len(groups["store_department"])
    extra = sum(day not in actuals.get(key, {}) for key, points in predictions.items() for day in points)
    return {"metrics": {group: metrics(samples) for group, samples in groups.items()}, "missing": missing,
            "coverage": (total - missing) / total if total else None, "unmatched_predictions": extra,
            "weeks": [[str(week), actual, prediction] for week, actual, prediction in groups["covered_stores"]]}


def file_forecast(path, values):
    return write_sales(path, ((store, dept, week.isoformat(), value)
                              for (store, dept), history in values.items() for week, value in history.items()))


def train(directory, progress=print):
    manifest = load(directory / "manifest.json")
    progress("Loading development sales")
    series = read_sales(directory / "development" / "sales.csv.gz", manifest["development_hash"])
    if any(week > ORIGIN for history in series.values() for week in history):
        raise ValueError("The development partition contains future observations.")
    run = directory / "run"
    if run.exists():
        return load(run / "manifest.json")
    # Every fold is fixed-origin. All validation targets come from the development partition.
    folds = []
    for offset in (40, 30, 20, 10):
        origin = ORIGIN - offset * WEEK
        progress(f"Validating weeks after {origin}")
        predicted = calculate_predictions(series, origin, MODELS)
        observed = {key: {week: value for week, value in history.items() if origin < week <= origin + HORIZON * WEEK}
                    for key, history in series.items()}
        folded = {}
        for mode, candidate in predicted.items():
            result = score(candidate, observed)
            folded[mode] = {**{level: result["metrics"].get(level, {}) for level in
                                ("covered_stores", "store_week", "store_department")},
                            "coverage": result["coverage"]}
        folds.append({"origin": str(origin), "candidates": folded})

    def average_error(mode):
        errors = [fold["candidates"][mode]["covered_stores"].get("wape") for fold in folds]
        return sum(errors) / len(errors) if all(error is not None for error in errors) else float("inf")

    baseline = min(MODELS[:3], key=average_error)
    selected = min(MODELS, key=average_error)
    progress("Freezing forecasts before evaluation")
    versions = calculate_predictions(series, ORIGIN, tuple(dict.fromkeys((selected, baseline))))
    temporary = Path(tempfile.mkdtemp(prefix=".run-", dir=directory))
    try:
        frozen = {mode: file_forecast(temporary / f"{mode}.csv.gz", prediction)
                  for mode, prediction in versions.items()}
        report = {"id": sha(json.dumps(frozen, sort_keys=True).encode())[:20], "origin": str(ORIGIN),
                  "model": selected, "model_name": MODEL_NAMES[selected], "baseline": baseline,
                  "baseline_name": MODEL_NAMES[baseline], "prediction_hashes": frozen, "folds": folds,
                  "validation_wape": {mode: error if error != float("inf") else None
                                      for mode in MODELS for error in (average_error(mode),)}}
        atomic_json(temporary / "manifest.json", report)
        temporary.rename(run)
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)
    return report


def frozen(directory, run, mode):
    return read_sales(directory / "run" / f"{mode}.csv.gz", run["prediction_hashes"][mode])


def evaluate(directory, progress=print):
    if not (directory / "run" / "manifest.json").exists():
        raise ValueError("Train and freeze the predictions before opening the holdout.")
    output = directory / "run" / "evaluation.json"
    if output.exists():
        return load(output)
    run = load(directory / "run" / "manifest.json")
    main = frozen(directory, run, run["model"])
    baseline = frozen(directory, run, run["baseline"])
    allowed_weeks = set(weeks(ORIGIN + WEEK, LAST))
    if any(set(points) != allowed_weeks for version in (main, baseline) for points in version.values()):
        raise ValueError("The frozen predictions do not match the ten evaluation weeks.")
    progress("Checking sealed weeks against frozen predictions")
    manifest = load(directory / "manifest.json")
    observed = read_sales(directory / "sealed" / "sales.csv.gz", manifest["holdout_hash"])
    if {week for points in observed.values() for week in points} != allowed_weeks:
        raise ValueError("The holdout dates do not match the sealed split.")
    result, comparison = score(main, observed), score(baseline, observed)
    report = {**result, "protocol": "Fixed origin · 10 weeks", "baseline": comparison,
              "evaluated_at": datetime.now(timezone.utc).isoformat()}
    gates = {}
    for level, measured in report["metrics"].items():
        error, reference = measured["wape"], comparison["metrics"][level]["wape"]
        gates[level] = error is not None and error <= 10 and result["coverage"] == 1 and result["unmatched_predictions"] == 0 and (
            run["model"] == run["baseline"] or (reference is not None and error < reference))
    report["target_met"] = gates
    atomic_json(output, report)
    return report


def portion(value, low, high):
    sign = 1 if value >= 0 else -1
    size, remainder = divmod(abs(value), 7)
    return sign * (size * (high - low) + min(high, remainder) - min(low, remainder))


def scoped(series, store, dept):
    return ((key, rows) for key, rows in series.items()
            if (not store or key[0] == store) and (not dept or key[1] == dept))


def scope(manifest, context):
    result = []
    for field, allowed in (("store", "stores"), ("department", "departments")):
        value = context.get(field)
        if value in ("", None):
            result.append(None)
        elif isinstance(value, int) and not isinstance(value, bool) and value in manifest[allowed]:
            result.append(value)
        else:
            raise ValueError(f"Choose a valid {field} from the imported data.")
    return tuple(result)


def summarize(actual, prediction, start, end, store, dept, event=None):
    aggregated, coverage = defaultdict(int), Counter()
    contributors = {"stores": defaultdict(int), "departments": defaultdict(int)}
    day_by_week = {}
    for week in weeks(friday(start), friday(end)):
        window = week - 6 * DAY
        low, high = (max(start, window) - window).days, (min(end, week) - window).days + 1
        day_by_week[week] = window, low, high
    for series, future in ((actual, False), (prediction, True)):
        for (store_id, dept_id), values in scoped(series, store, dept):
            for week, (window, low, high) in day_by_week.items():
                if (week > ORIGIN) != future or week not in values:
                    continue
                value = values[week]
                aggregated[week] += value
                coverage[week] += 1
                # Keep rankings reconciled to the base report after deterministic cent allocation.
                if low == 0 and high == 7:
                    contributors["stores"][store_id] += value
                    contributors["departments"][dept_id] += value
    rows = []
    for week, (window, low, high) in day_by_week.items():
        value = aggregated[week] if coverage[week] else None
        selected = portion(value, low, high) if value is not None else None
        adjusted = selected
        included_start, included_end = window + low * DAY, window + (high - 1) * DAY
        if event and value is not None and week > ORIGIN:
            event_low, event_high = max(included_start, event["start"]), min(included_end, event["end"])
            if event_low <= event_high and event["percent"] is not None:
                affected = portion(value, (event_low - window).days, (event_high - window).days + 1)
                adjusted += cents(affected * event["percent"] / 100)
        kind = "Forecast" if week > ORIGIN else "Recorded"
        if high - low < 7:
            kind += " · allocated"
        rows.append({"week": str(week), "start": str(included_start), "end": str(included_end), "days": high - low,
                     "kind": kind, "weekly": value, "base": selected, "scenario": adjusted,
                     "coverage": coverage[week], "holiday": ANNOUNCED.get(week)})
    # Partial weeks allocate the aggregate first. Assign residual cents within each ranking to match that aggregate.
    for week, (window, low, high) in day_by_week.items():
        if (low, high) == (0, 7) or not coverage[week]:
            continue
        series = prediction if week > ORIGIN else actual
        per_week = {"stores": defaultdict(int), "departments": defaultdict(int)}
        for (store_id, dept_id), values in scoped(series, store, dept):
            if week in values:
                per_week["stores"][store_id] += values[week]
                per_week["departments"][dept_id] += values[week]
        for level, groups in per_week.items():
            prior = 0
            for entity, value in sorted(groups.items()):
                next_total = prior + value
                contributors[level][entity] += portion(next_total, low, high) - portion(prior, low, high)
                prior = next_total
    return rows, {level: sorted(values.items(), key=lambda item: (-item[1], item[0]))
                  for level, values in contributors.items()}


def validated_event(value, store, dept):
    if not value or (value.get("store"), value.get("department")) != (store, dept):
        return None
    name = str(value.get("name", "")).strip()
    start, end = iso(value.get("start")), iso(value.get("end"))
    if not name or len(name) > 100 or start > end or start <= ORIGIN or end > LAST:
        raise ValueError("Give the event a name and dates in the forecast period.")
    percent = value.get("percent")
    return {"name": name, "start": start, "end": end,
            "percent": None if percent in ("", None) else amount(percent, -100, 1000)}


def cost_report(value, store, dept, revenue, days, rows):
    if not value:
        return {"reason": "Add your cost assumptions"}
    if (value.get("store"), value.get("department")) != (store, dept):
        return {"reason": "Add costs for the selected scope"}
    if revenue is None or any(row["scenario"] is None for row in rows):
        return {"reason": "Complete sales coverage is required"}
    if revenue <= 0 or any(row["scenario"] < 0 for row in rows):
        return {"reason": "Return costs need a separate policy"}
    mode = value.get("mode")
    if mode == "margin":
        margin = amount(value.get("margin"), -100, 100)
        profit = cents(revenue * margin / 100)
        return {"mode": "Assumed net margin", "profit": profit, "total": revenue - profit, "margin": float(margin)}
    if mode != "costs":
        raise ValueError("Choose a cost method.")
    cogs_rate = amount(value.get("cogs"), 0, 100)
    variable_rate = amount(value.get("variable"), 0, 100)
    fixed_weekly = amount(value.get("fixed"), 0, 10**10)
    other_cost = amount(value.get("other", 0), 0, 10**10)
    cogs = cents(revenue * cogs_rate / 100)
    variable = cents(revenue * variable_rate / 100)
    fixed = sum(portion(cents(fixed_weekly * 100), (iso(row["start"]) - (iso(row["week"]) - 6 * DAY)).days,
                        (iso(row["end"]) - (iso(row["week"]) - 6 * DAY)).days + 1) for row in rows)
    other = cents(other_cost * 100)
    total = cogs + variable + fixed + other
    profit = revenue - total
    return {"mode": "Entered costs", "profit": profit, "gross": revenue - cogs, "total": total, "cogs": cogs,
            "variable": variable, "fixed": fixed, "other": other, "margin": 100 * profit / revenue}


def report(manifest, run, actual, prediction, context):
    start, end = iso(context.get("start")), iso(context.get("end"))
    if not FIRST - 6 * DAY <= start <= end <= LAST:
        raise ValueError(f"Choose inclusive dates from {FIRST - 6 * DAY} through {LAST}, with start before end.")
    store, dept = scope(manifest, context)
    event = validated_event(context.get("event"), store, dept)
    rows, contributors = summarize(actual, prediction, start, end, store, dept, event)
    complete = all(row["base"] is not None for row in rows)
    base = sum(row["base"] for row in rows) if complete else None
    scenario = sum(row["scenario"] for row in rows) if complete else None
    count = (end - start).days + 1
    offset = ((count + 6) // 7) * WEEK
    prior_start, prior_end = start - offset, end - offset
    comparison = None
    if prior_start >= FIRST - 6 * DAY and prior_end <= ORIGIN and base is not None:
        prior, _ = summarize(actual, {}, prior_start, prior_end, store, dept)
        if all(row["base"] is not None for row in prior):
            previous = sum(row["base"] for row in prior)
            comparison = {"start": str(prior_start), "end": str(prior_end), "sales": previous,
                          "percent": 100 * (base - previous) / previous if previous > 0 else None}
    known = sum(row["base"] is not None for row in rows)
    covered = len(contributors["stores"])
    labels = sorted({row["kind"] for row in rows})
    return {"dataset_id": manifest["id"], "run_id": run["id"] if run else None,
            "origin": str(ORIGIN), "start": str(start), "end": str(end), "store": store, "department": dept,
            "source": SOURCE, "model": run["model_name"] if run else None, "days": count, "weekly": rows,
            "base": base, "scenario": scenario, "contributors": contributors, "covered": covered,
            "kind": "Mixed weeks" if len(labels) > 1 else labels[0], "available_weeks": known,
            "comparison": comparison, "costs": cost_report(context.get("cost"), store, dept, scenario, count, rows),
            "event": {**event, "start": str(event["start"]), "end": str(event["end"]),
                      "percent": float(event["percent"]) if event["percent"] is not None else None} if event else None,
            "cost_inputs": context.get("cost") if context.get("cost") and
            (context["cost"].get("store"), context["cost"].get("department")) == (store, dept) else None}
