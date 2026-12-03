# Implementation walkthrough

This guide follows the code in execution order and links directly to the relevant lines. It explains each functional block so the implementation can be checked against the recorded result.

## Engine

- [engine.py lines 1–48](../app/engine.py#L1) define the benchmark dates, horizon, supported source schemas, competition holiday calendar, and candidate names.
- [Date and numeric utilities](../app/engine.py#L50) validate ISO dates, build weekly anchors, normalize amounts, and use deterministic reporting precision.
- [Hashing and atomic JSON](../app/engine.py#L78) checksum files and publish manifests through a temporary file and replacement.
- [ZIP handling](../app/engine.py#L95) checks archive size, accepted filenames, nested archives, and unsafe paths.
- [Source validation](../app/engine.py#L131) checks columns, dates, IDs, duplicates, numeric values, holiday consistency, and missingness.
- [Dataset import](../app/engine.py#L200) verifies the Recruiting calendar, creates the two partitions, and records their checksums.
- [Sales reader](../app/engine.py#L255) verifies a partition checksum before reconstructing keyed weekly histories.
- [History features](../app/engine.py#L265) calculate the most recent observation, recent mean, and bounded seasonal scale using data through the origin.
- [Candidate calculation](../app/engine.py#L276) applies the chosen baseline or seasonal rule to each target week. Missing seasonal history falls back to the recent average.
- [Active series and predictions](../app/engine.py#L291) select eligible development histories and produce all ten fixed-origin weeks.
- [Metrics](../app/engine.py#L310) calculate WAPE, MAE, RMSE, signed bias, and holiday-weighted MAE.
- [Scoring](../app/engine.py#L322) joins predicted and observed keys, rolls up covered-store, store-week, and department-week totals, and records coverage.
- [Training and selection](../app/engine.py#L355) runs four chronological folds, selects on development WAPE, writes predictions, and saves checksums.
- [Evaluation](../app/engine.py#L409) verifies frozen files and expected holdout dates before reading the sealed partition.
- [Partial-week allocation](../app/engine.py#L439) distributes integer reporting units over seven days and preserves the weekly total.
- [Scope and summaries](../app/engine.py#L445) filter store and department selections, allocate range totals, and apply explicit event adjustments.
- [Scenario validation](../app/engine.py#L520) validates dates, scope, name, and user-provided percentage.
- [Cost calculations](../app/engine.py#L532) implement mutually exclusive cost and net-margin modes with scope checks.
- [Report assembly](../app/engine.py#L563) validates context and combines the weekly rows, comparisons, contributors, scenario, and cost results.

## Service and dashboard

- [Workspace and cached reads](../app/app.py#L26) keep the active dataset and reuse checksum-keyed development and forecast data.
- [Job handling](../app/app.py#L35) serializes imports, training, and evaluation and reports actual job status.
- [Question parsing](../app/app.py#L113) handles supported intents and date/scope interpretation without executing user text.
- [HTTP handler](../app/app.py#L217) exposes the local API, validates requests, and serves static assets.
- [Server startup](../app/app.py#L296) binds to loopback and supplies the command-line entry points.
- [Dashboard context](../app/web/app.js#L53) stores per-dataset filters and assumptions locally and requests reports from the service.
- [Dashboard views](../app/web/app.js#L228) render overview, history, forecast, questions, scenarios, costs, evaluation, and settings.
- [Browser events](../app/web/app.js#L448) coordinate jobs, forms, saved assumptions, questions, and exports.
- [Chart and report viewer](../app/web/viewer.js#L26) draw keyboard-inspectable weekly charts and build an offline report.
- [Styles and layout](../app/web/style.css) define responsive navigation, cards, tables, focus states, and mobile breakpoints.
- [Software tests](../app/test_engine.py#L26) cover the split, checksum verification, leakage fixture, partial weeks, scenarios, costs, and question handling.

## M5 reproduction adapter

- [Source verification](../scripts/m5_backtest.py#L1) checks the published MD5 values before reading data.
- [Calendar and split](../scripts/m5_backtest.py#L29) verifies continuous days, chooses complete Friday-ending weeks, and configures the fixed origin.
- [Aggregation](../scripts/m5_backtest.py#L48) validates 30,490 series and builds store–department weekly totals.
- [Partition writing](../scripts/m5_backtest.py#L69) writes separate development and sealed files with hashes.
- [Model and evaluation](../scripts/m5_backtest.py#L86) calls the existing engine, persists the frozen checksums, evaluates, and records the result.

The adapter uses the engine's integer cent representation to carry hundredths of a unit through predictions. Reporting converts those internal values back to units. It disables the Recruiting holiday map for the M5 experiment.
