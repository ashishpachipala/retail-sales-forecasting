# Retail Forecast

An independent, local-first sales forecasting workspace with an interactive manager dashboard and an audited historical M5 backtest.

![Overview dashboard, before data import](docs/screenshots/app-overview.png)

The dashboard brings together weekly sales history, date-range forecasts, business scenarios, cost assumptions, a guided question interface, and shareable reports. It runs locally using Python and a browser.

## Measured backtest

The existing forecasting engine was separately tested on Walmart's M5 historical **unit sales**. It achieved **3.2335% WAPE**, equivalent to **96.7665% accuracy** under the definition `100 − WAPE`, on ten covered-store weekly totals from March 18 through May 20, 2016. This result is specific to that historical period and aggregation level.

The test used 30,490 item–store series aggregated into 70 store–department series. Four chronological development folds selected the **seasonal with recent trend** candidate. Predictions were frozen and checksummed before the ten held-out weekly actuals were evaluated. The last two source days were excluded because they did not complete a Saturday–Friday week.

![M5 backtest results report](docs/screenshots/m5-results-report.png)

The screenshot above is a generated report from the recorded evaluation. The live dashboard currently uses the Walmart Recruiting weekly **dollar-sales** format. It does not import M5 unit sales or display the separate M5 backtest directly.

| Week ending | Actual units | Predicted units | Difference | Weekly accuracy |
| --- | ---: | ---: | ---: | ---: |
| 2016-03-18 | 297,551 | 287,765.51 | −9,785.49 | 96.71% |
| 2016-03-25 | 281,241 | 272,366.01 | −8,874.99 | 96.84% |
| 2016-04-01 | 282,697 | 295,514.06 | +12,817.06 | 95.47% |
| 2016-04-08 | 309,668 | 303,044.39 | −6,623.61 | 97.86% |
| 2016-04-15 | 306,203 | 296,395.86 | −9,807.14 | 96.80% |
| 2016-04-22 | 286,524 | 279,209.18 | −7,314.82 | 97.45% |
| 2016-04-29 | 285,110 | 284,428.87 | −681.13 | 99.76% |
| 2016-05-06 | 315,125 | 314,774.26 | −350.74 | 99.89% |
| 2016-05-13 | 312,451 | 297,901.23 | −14,549.77 | 95.34% |
| 2016-05-20 | 311,979 | 286,147.91 | −25,831.09 | 91.72% |

Difference means prediction minus actual. Weekly accuracy uses absolute percentage error for that week. Overall accuracy uses aggregate WAPE across all ten weeks, rather than the mean of the rounded weekly percentages.

Read the [full analysis](docs/PROJECT_ANALYSIS.md), [implementation walkthrough](docs/CODE_WALKTHROUGH.md), and [raw evaluation record](evidence/m5-results.json). Frozen prediction files and their checksums are included in `evidence/`.

## Start locally

Requirements are Python 3.11 or newer and a modern browser. The application has no required third-party Python packages.

```powershell
cd app
python app.py serve --open
```

On Windows, double-click `app/Launch Retail Forecast.cmd`. The app opens at [127.0.0.1:8765](http://127.0.0.1:8765/). Keep the terminal open while using it.

To see the dashboard with real Recruiting data, sign in to [the original Kaggle competition](https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data), accept its rules, download the files, then import the ZIP or `train.csv` through **Data & settings**. The empty dashboard screenshots show the state before that import.

```powershell
cd app
python -B -m unittest -v
```

## Screenshots

| Screen | Description |
| --- | --- |
| [Overview](docs/screenshots/app-overview.png) | Main dashboard and import state |
| [Sales history](docs/screenshots/app-history.png) | Recorded sales and rankings |
| [Plan a forecast](docs/screenshots/app-forecast.png) | Date presets and forecast filters |
| [Ask your data](docs/screenshots/app-ask.png) | Guided questions |
| [Events and scenarios](docs/screenshots/app-scenarios.png) | Event and promotion assumptions |
| [Costs and profit](docs/screenshots/app-costs.png) | Conditional cost assumptions |
| [Forecast accuracy](docs/screenshots/app-accuracy.png) | Recruiting dataset evaluation screen |
| [Data and settings](docs/screenshots/app-data.png) | Import and source audit |
| [Mobile overview](docs/screenshots/app-mobile.png) | Responsive layout |
| [M5 results report](docs/screenshots/m5-results-report.png) | Generated report of the measured M5 backtest |

## Project layout

```text
app/
  app.py                 Local HTTP server and versioned API
  engine.py              Import, split, forecasting, evaluation, scenarios and costs
  test_engine.py         Isolated fixture tests
  web/                   Dashboard, styles and report viewer
scripts/
  m5_backtest.py         Reproduction adapter for the separate M5 experiment
evidence/
  m5-results.json        Recorded validation and test metrics
  scaled.csv.gz          Frozen selected predictions
  recent.csv.gz          Frozen baseline predictions
docs/
  PROJECT_ANALYSIS.md    Dataset, methodology, results and limitations
  CODE_WALKTHROUGH.md    File-by-file implementation guide
  architecture-specification.md
  screenshots/
```

## Development story

The project began with a short natural-language request and an architecture specification. A working dashboard was created through an initial prompt and follow-up instructions. Further conversation added fixes, real-data acquisition, the separate M5 experiment, verification, and documentation. The full result reflects that iterative work.

## Sources and use

- [Walmart Recruiting — Store Sales Forecasting](https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data) is the dashboard's intended dataset.
- [M5 dataset on Zenodo](https://zenodo.org/records/10203108) supplied the separate backtest's calendar and `sales_train_evaluation.csv`. The downloaded files matched the record's published MD5 checksums.
- [M5 Forecasting — Accuracy](https://www.kaggle.com/competitions/m5-forecasting-accuracy) describes the original forecasting competition.

Original data files are excluded from the repository. Review the source dataset terms before redistributing data or using it commercially. This independent project is not affiliated with Walmart.

