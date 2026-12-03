"""Tests use an isolated generated fixture. It is never bundled as sales data."""
import csv
import io
import tempfile
import unittest
import zipfile
from pathlib import Path

import engine
from app import Workspace


def fixture(holdout_offset=0):
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(("Store", "Dept", "Date", "Weekly_Sales", "IsHoliday"))
    for index, week in enumerate(engine.weeks(engine.FIRST, engine.LAST)):
        for store in (1, 2):
            for department in (1, 2):
                value = 1000 * store + (index % 10) * 100 + department if index else -10
                value += holdout_offset if week > engine.ORIGIN else 0
                writer.writerow((store, department, week, value, week in engine.ANNOUNCED))
    return buffer.getvalue().encode()


class RetailForecastTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.workspace = Workspace(self.root)

    def deliver(self, data):
        manifest = engine.import_dataset(self.root, data, lambda _: None)
        engine.atomic_json(self.workspace.pointer, {"id": manifest["id"]})
        return manifest, self.workspace.directory()

    def test_strict_partition_and_excluded_actuals(self):
        first, directory1 = self.deliver(fixture())
        original = engine.train(directory1, lambda _: None)
        actual = engine.read_sales(directory1 / "development" / "sales.csv.gz")
        holdout = engine.read_sales(directory1 / "sealed" / "sales.csv.gz")
        self.assertEqual(set(next(iter(actual.values()))), set(engine.weeks(engine.FIRST, engine.ORIGIN)))
        self.assertEqual(set(next(iter(holdout.values()))), set(engine.weeks(engine.ORIGIN + engine.WEEK, engine.LAST)))
        self.assertEqual(first["development_rows"], 133 * 4)
        self.assertEqual(first["holdout_rows"], 10 * 4)
        self.assertEqual(first["negative_development_rows"], 4)
        self.assertIsNone(self.workspace.evaluation())
        later, directory2 = self.deliver(fixture(9000))
        changed = engine.train(directory2, lambda _: None)
        self.assertNotEqual(first["holdout_hash"], later["holdout_hash"])
        self.assertEqual(original["model"], changed["model"])
        self.assertEqual(original["folds"], changed["folds"])
        self.assertEqual(engine.frozen(directory1, original, original["model"]),
                         engine.frozen(directory2, changed, changed["model"]))
        self.assertNotEqual(engine.evaluate(directory1)["weeks"], engine.evaluate(directory2)["weeks"])

    def test_freeze_verification(self):
        _, directory = self.deliver(fixture())
        with self.assertRaisesRegex(ValueError, "freeze"):
            engine.evaluate(directory)
        run = engine.train(directory, lambda _: None)
        path = directory / "run" / f"{run['model']}.csv.gz"
        path.write_bytes(path.read_bytes() + b"modified")
        with self.assertRaisesRegex(ValueError, "checksum"):
            engine.evaluate(directory)

    def test_import_errors_and_nested_csv(self):
        invalid = fixture().splitlines()
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            self.deliver(b"\n".join(invalid + [invalid[-1]]))
        with self.assertRaisesRegex(ValueError, "Expected 143"):
            self.deliver(b"\n".join(invalid[:-4]))
        inner = io.BytesIO()
        with zipfile.ZipFile(inner, "w") as archive:
            archive.writestr("train.csv", fixture())
        outer = io.BytesIO()
        with zipfile.ZipFile(outer, "w") as archive:
            archive.writestr("train.csv.zip", inner.getvalue())
            archive.writestr("stores.csv", "Store,Type,Size\n1,A,500\n2,B,400")
        manifest, _ = self.deliver(outer.getvalue())
        self.assertEqual(manifest["files"]["stores.csv"]["rows"], 2)
        outer = io.BytesIO()
        with zipfile.ZipFile(outer, "w") as archive:
            archive.writestr("../train.csv", fixture())
        with self.assertRaisesRegex(ValueError, "unsafe"):
            self.deliver(outer.getvalue())

    def test_cent_allocation_and_friday_crossing(self):
        for amount in (-113, -7, -1, 0, 1, 7, 113):
            with self.subTest(amount=amount):
                self.assertEqual(sum(engine.portion(amount, n, n + 1) for n in range(7)), amount)
                self.assertEqual(engine.portion(amount, 0, 7), amount)
        manifest, directory = self.deliver(fixture())
        engine.train(directory, lambda _: None)
        report = self.workspace.report({"dataset":manifest["id"], "start":"2012-08-16", "end":"2012-08-19"})
        self.assertEqual([row["days"] for row in report["weekly"]], [2, 2])
        self.assertEqual([row["kind"] for row in report["weekly"]], ["Recorded · allocated", "Forecast · allocated"])
        self.assertEqual(report["base"], sum(row["base"] for row in report["weekly"]))
        self.assertEqual(report["base"], sum(value for _, value in report["contributors"]["stores"]))
        self.assertEqual(report["base"], sum(value for _, value in report["contributors"]["departments"]))
        self.assertNotIn("actual", report["weekly"][1])

    def test_scenarios_costs_and_questions(self):
        manifest, directory = self.deliver(fixture())
        engine.train(directory, lambda _: None)
        context = {"dataset":manifest["id"], "start":"2012-08-18", "end":"2012-08-24", "store":1, "department":None}
        base = self.workspace.report(context)
        self.assertIsNone(base["costs"].get("profit"))
        closure = {"name":"Closed","start":"2012-08-18","end":"2012-08-18","percent":-100,"store":1,"department":None}
        costs = {"mode":"costs","cogs":70,"variable":10,"fixed":3000,"other":0,"store":1,"department":None}
        report = self.workspace.report({**context,"event":closure,"cost":costs})
        self.assertEqual(base["base"], report["base"])
        self.assertEqual(report["scenario"], base["base"] - engine.portion(base["base"],0,1))
        self.assertEqual(report["costs"]["profit"], report["scenario"] - report["costs"]["total"])
        self.assertLess(report["costs"]["profit"], 0)
        selected = self.workspace.ask("Compare Store 1 and Store 2 for the same dates.", context)
        self.assertEqual(selected["report"]["start"], context["start"])
        self.assertEqual(selected["comparison"]["store"], 2)
        self.assertEqual(self.workspace.ask("How much on 08/09?", context)["intent"], "Clarify dates")
        self.assertEqual(self.workspace.ask("What if sales are 10% lower?", context)["suggestion"], -10)
        self.assertEqual(self.workspace.ask("Tell me the sales from August 28 to September 6, 2012.", context)["report"]["end"], "2012-09-06")
        self.assertIn("Return costs", self.workspace.report({**context,"start":"2010-01-30","end":"2010-02-05","cost":costs})["costs"]["reason"])
        with self.assertRaises(ValueError):
            self.workspace.report({**context, "end":"2012-11-02"})

    def test_undefined_metric(self):
        self.assertIsNone(engine.metrics([(engine.ORIGIN, 0, 50)])["wape"])
        self.assertAlmostEqual(engine.metrics([(engine.ORIGIN, 200, 180)])["wape"], 10)

    def test_unmatched_predictions_prevent_target_pass(self):
        _, directory = self.deliver(fixture())
        run = engine.train(directory, lambda _: None)
        for mode in run["prediction_hashes"]:
            path = directory / "run" / f"{mode}.csv.gz"
            data = engine.read_sales(path)
            data[3, 1] = {week: 100 for week in engine.weeks(engine.ORIGIN + engine.WEEK, engine.LAST)}
            run["prediction_hashes"][mode] = engine.file_forecast(path, data)
        engine.atomic_json(directory / "run" / "manifest.json", run)
        result = engine.evaluate(directory, lambda _: None)
        self.assertEqual(result["unmatched_predictions"], 10)
        self.assertFalse(any(result["target_met"].values()))


if __name__ == "__main__":
    unittest.main()
