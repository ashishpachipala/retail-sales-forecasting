# Project analysis

## Goal and current scope

Retail Forecast turns weekly sales into an approachable local planning workflow. The dashboard supports the Walmart Recruiting competition dataset. A separate M5 experiment adapts daily item quantities into weekly store–department totals and invokes the same forecasting engine.

The existing dashboard offers filters, history, a ten-week replay, scenario comparisons, conditional profit estimates, a deterministic question parser, evaluation views, CSV exports, and a standalone viewer report. It runs on localhost. The interface is independent and is not an official Walmart service.

## Data provenance

The Recruiting dataset is documented by [Kaggle](https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data). Its sales rows contain store, department, weekly date, weekly sales in USD, and holiday status. It was not available for this recorded run, so Recruiting-specific real-data accuracy remains unmeasured.

The M5 experiment used [the University of Nicosia's Zenodo record](https://zenodo.org/records/10203108), which identifies its source as the M5 Kaggle competition. The downloaded files were checked against that record:

| File | Published and observed MD5 |
| --- | --- |
| `sales_train_evaluation.csv` | `b806dfc9f30a745102b708c09951f6aa` |
| `calendar.csv` | `3ffeab2991b0c8e861d008b39ea4c95c` |

The sales file has 30,490 item–store series and 1,941 continuous daily observations. The adapter validates the schema, duplicate series IDs, day continuity, nonnegative quantities, ten stores, and seven departments. It aggregates each item into its store and department. Every daily value is an item quantity. The measurements below are in units.

The original files are not included here. Dataset usage and redistribution depend on the original source terms.

## Split and modeling

1. The adapter maps day IDs to dates through `calendar.csv` and aggregates complete Saturday–Friday weeks. The first complete week ends February 4, 2011.
2. The latest complete week ends May 20, 2016. The following two source days are outside the test because they do not form a complete week.
3. The fixed origin is March 11, 2016. All ten subsequent complete weeks form the holdout. The development partition has 267 weeks, and the holdout has ten.
4. The adapter writes separate checksummed development and sealed sales partitions. The source's static item/store/department identifiers are used to build the aggregation; holdout quantities are not model features or selection inputs.
5. `engine.train` reads the development partition, verifies it has no dates after the configured origin, and evaluates five candidates on four chronological ten-week folds with origins June 5, August 14, and October 23, 2015, and January 1, 2016.
6. Candidates use the last observation, a recent four-week mean, a 52-week seasonal value, holiday alignment, and seasonal scaling from recent history. M5 holiday flags were disabled in this adapter, so the holiday-aligned candidate reduces to the seasonal candidate.
7. The smallest mean covered-store WAPE across development folds selects the candidate. The strongest of the first three candidates serves as the comparison baseline.
8. The selected and baseline ten-week predictions are persisted and SHA-256 checksummed. Only then does `engine.evaluate` open the sealed partition and score frozen predictions.

| Candidate | Mean development covered-store WAPE |
| --- | ---: |
| Last recorded week | 6.8100% |
| Recent four-week average | 8.1715% |
| Same week last year | 8.5790% |
| Holiday aligned | 8.5790% |
| Seasonal with recent trend | **3.0449%** |

## Recorded fixed-origin results

The selected model produced 3.2335370777% covered-store WAPE and 96.7664629223% accuracy under `100 − WAPE`. The baseline WAPE was 4.0923873090%. The selected model's weekly aggregate MAE was 9,663.584 units and RMSE was 11,882.27697 units. Its bias was −7,100.172 units per week. Actual total was 2,988,549 units and predicted total was 2,917,547.28 units.

All 700 observed store–department–week rows had predictions, and there were no unmatched predictions. `evidence/m5-results.json` records the complete fold and evaluation metrics, including each store and department.

```text
WAPE = 100 × sum(abs(actual − prediction)) / sum(abs(actual))
accuracy = 100 − WAPE
MAE = mean(abs(actual − prediction))
RMSE = sqrt(mean((actual − prediction)²))
```

Errors and percentages are computed at each stated level. Aggregate weekly errors are calculated after summing the components for each week. The overall percentage is not the average of per-series percentages. An undefined denominator yields no WAPE.

## How the software works

The local HTTP service owns the import, reporting, training, and evaluation calculations. The browser sends a shared date range, store, department, event, and cost context to it. The service produces weekly rows and totals that feed cards, charts, tables, question answers, and exports.

The Recruiting importer audits headers, dates, numeric fields, duplicate keys, holiday flags, optional store metadata, and checksums. It separates development and holdout data before model selection. The split is a local workflow guard, and a machine owner can still access local files.

For partial weeks, the app allocates a weekly amount uniformly across included days with deterministic cent reconciliation. Event changes are explicit assumptions applied to the selected forecast dates. The cost form supports an entered net-margin assumption or cost components. Profit is unavailable until a suitable cost profile is supplied.

The question interface uses deterministic matching and guided fallback. It is designed for supported phrasing and selected report context.

## Verification

The recorded software checks include seven isolated Python tests for import, split, leakage resistance, frozen checksums, date allocation, cost and scenario arithmetic, and questions. Browser checks covered desktop and mobile navigation, importing fixture data, filters, charts, training, scenarios, cost inputs, questions, exports, offline report viewing, and holdout evaluation.

Those tests use fixture data. The M5 numbers above come from the independently obtained and checksum-verified historical source. The generated report image is derived from the saved evaluation; dashboard screenshots show its no-dataset state.

## Limits and outstanding work

- The live application is configured for Recruiting's 2010–2012 dollar-sales schema. The M5 run is a separate adapter and is not integrated into its dataset import or interactive screens.
- The M5 test is an aggregate unit-sales historical replay over one ten-week period. It does not establish present-day performance, revenue accuracy, individual item accuracy, or a calibrated prediction interval.
- The engine uses bounded baseline and seasonal methods. LightGBM, CatBoost, hierarchical reconciliation, and the complete architecture specification remain future work.
- The Recruiting dataset has not been imported or independently scored in this project.
- The application is local-first and does not provide multi-user authentication or a hosted live dashboard. Offline exported reports include the selected data and should be shared intentionally.
- The M5 adapter persists sealed weekly aggregates before fitting and reads them for evaluation only after the prediction files are frozen. The split is enforced by paths and checksums, not cryptographic isolation from the machine owner.

## Reproduce the M5 run

Download `calendar.csv` and `sales_train_evaluation.csv` from [Zenodo](https://zenodo.org/records/10203108) into `data/m5/`. Run `python scripts/m5_backtest.py` from the repository root. The script verifies the source MD5 values and writes prepared partitions under `data/m5/prepared/` and a result under `data/m5-results/`. It refuses to overwrite a previous prepared dataset.

The forecast files here are the original frozen outputs. `scaled.csv.gz` SHA-256 is `de5ec886fc0b0b36c8c7dda6fb668009ecc4edcd66f6081e02b69bcfd39975cd`. `recent.csv.gz` SHA-256 is `eb25aa7e34c2e6aef08d73b2583e8258db40a95031973fc6ea2307e2110cb539`.
