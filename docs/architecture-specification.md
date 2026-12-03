# Walmart Business Intelligence & Forecasting — End-to-End Codex Build Specification

**Objective:** Build a fully working, interactive, local-first web application that turns real Walmart weekly sales data into understandable historical reports, future sales forecasts, conditional profit/loss estimates and interactive business scenarios. A nontechnical business owner must be able to use it without knowing machine learning, SQL or forecasting terminology.

This is an implementation contract, adapted from `FORECASTING_ARCHITECTURE(1).md`. Implement and run the project; do not merely return a plan or a mockup. The source is historical US Walmart retail data, not the previous Indonesian restaurant dataset. The application is an independent demonstration, not an official Walmart product.

## 1. Codex execution rules

- Inspect the existing workspace, preserve useful code and create a separate Walmart dataset profile. Never mix the restaurant data with Walmart data. Do not overwrite original data or archived results.
- Maintain `BUILD_STATUS.md` with completed phases, test results, actual metrics, blockers, next step and commands. Resume from it after interruption.
- Build the entire flow: source import -> audit -> sealed split -> analytics -> feature generation -> training -> evaluation -> interactive web app -> exports -> automated tests.
- Use CPU-first Python models, no GPU, cloud infrastructure, paid prediction API or runtime LLM required. Plain-language queries use a local deterministic intent parser and guided questions. Do not pretend this parser supports unrestricted conversation.
- Do not invent sales, receipts, product names, costs, daily figures, external features, confidence levels or accuracy. Synthetic fixtures are isolated to software tests, not displayed as real data.
- Use bounded experiments, caching, deterministic seeds and reproducible lockfiles. Run tests and open the actual app. If blocked by missing source files or permissions, implement all other parts, clearly report the blocker, and never claim real-data testing succeeded.
- Do not purchase services, deploy publicly, or send business data to third parties. Verify Kaggle competition terms and dataset rights before distribution or commercial use.

## 2. Real source dataset and expected audit

Source: Walmart Recruiting — Store Sales Forecasting, Kaggle.
- https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data
- https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/overview
- Secondary cross-check of dimensions: https://github.com/DevDhapodkar/Walmart-Store-Sales-Forecasting-KDD

Use the original four files. The following are published expectations, not an audit of files supplied with this specification. Verify actual files before training.

| File | Expected rows | Fields / purpose |
|---|---:|---|
| train.csv | 421,570 | Store, Dept, Date, Weekly_Sales, IsHoliday |
| stores.csv | 45 | Store, Type, Size |
| features.csv | 8,190 | Store, Date, Temperature, Fuel_Price, MarkDown1–5, CPI, Unemployment, IsHoliday |
| test.csv | 115,064 | Store, Dept, Date, IsHoliday; no sales labels |

Expected labeled dates: 2010-02-05 through 2012-10-26, 143 distinct weekly Friday anchors; 45 stores; 81 distinct department IDs across the dataset. The unlabeled competition forecast file spans 39 weeks, 2012-11-02 through 2013-07-26. Store count does not mean every department exists at every store. Use USD and label aggregates as **covered stores**, not the entire Walmart corporation.

Supported real information: weekly department/store sales, store type and size, holiday indicator, temperature, fuel price, CPI, unemployment and partially available anonymized markdown features. Missing markdowns (especially before November 2011) are not automatically zero.

Not supplied: individual dates within a week, orders, item quantities, product names, store city/coordinates, operating expenses, cost of goods, actual profits/losses, or daily sales proportions. Never present them as known. Do not infer department names from IDs. Do not equate net sales with net profit. Do not claim real present-day Walmart forecasts from old data.

Acquisition: look in `data/raw/walmart/` first. If access is authorized and Kaggle credentials and accepted competition terms are available, use `kaggle competitions download -c walmart-recruiting-store-sales-forecasting -p data/raw/walmart` and safely extract files. Otherwise show the original download link and upload instructions. Do not bypass login or use unknown repackaged datasets silently. Support manual CSV/ZIP import with size limits and safe extraction. Record SHA-256, source, date accessed, column mapping, license notes, row counts, missingness and date bounds in an immutable manifest.

## 3. Mandatory split: exclude the last ten historical weeks

The standard data split is:

| Partition | First Friday anchor | Last Friday anchor | Weeks |
|---|---|---|---:|
| Development (training + chronological validation) | 2010-02-05 | 2012-08-17 | 133 |
| Sealed labeled holdout | 2012-08-24 | 2012-10-26 | 10 |
| Separate unlabeled competition forecast set | 2012-11-02 | 2013-07-26 | 39 |

The ten hidden weeks are Aug 24, Aug 31, Sep 7, Sep 14, Sep 21, Sep 28, Oct 5, Oct 12, Oct 19 and Oct 26, 2012. Never train on these sales or use them to select features, fit encoders, build active-series lists, tune models or choose ensembles. Historical app analytics default to development only; no hidden sales before explicit evaluation.

Split by distinct chronological week anchors, not row counts. Confirm expected contiguous Fridays and completeness; if a different dataset version has gaps or different bounds, report actual dates and stop for explicit split configuration rather than silently changing the standard benchmark. Preserve every row per selected week. Raw files remain immutable. Store development and holdout separately, enforce path allowlists and independent processes, and test row conservation and disjoint keys. The training process must not read raw train.csv after splitting. Seal hashes and use separate artifact directories. Local separation is a workflow guard, not tamperproof protection from the machine owner.

**Protocol A — fixed origin (primary):** origin 2012-08-17. Forecast all ten subsequent weeks from that one origin. Save and checksum predictions before evaluation reveals actuals. No hidden sales in any lag or recursive prediction input. All ten weeks remain excluded from fitting.

**Protocol B — optional rolling weekly replay:** separate frozen model and scorecard. Predict week t from available data through t-1, persist prediction, then reveal week t actuals for subsequent lag updates only. Never retrain parameters, tune or choose models on this holdout. Clearly distinguish this mode from A. Do not enable it implicitly when a user asks for strict exclusion.

The official 39-week test.csv has no public actual sales labels and cannot be used to compute measured local forecast accuracy. Export optional predictions for it separately, with horizons and caveats.

## 4. Data model and processing

Use DuckDB + Parquet for the local data center; Python 3.11/3.12 as verified, pandas, PyArrow, scikit-learn, LightGBM, CatBoost, FastAPI/Pydantic, Streamlit/Plotly (or an existing working frontend) and pytest. Bound threads to 2–4 by default, avoid huge memory use, use single-writer locking, atomic artifacts and model registry. Do not introduce Docker, Redis or distributed systems as requirements.

| Canonical table | Grain / key fields |
|---|---|
| dataset_manifest | source, version, checksums, bounds, audit, split, currency, calendar convention |
| stores | Store, Type, Size |
| sales_weekly | store_id, department_id, week_end, recorded_sales_usd, source row, coverage |
| external_weekly | store_id, week_end, holiday flag, external variables, known_at, availability and provenance |
| coverage_weekly | store/department/week, observed, missing, structural zero if proven, eligibility |
| store_weekly / company_weekly | sums of observed weekly sales with coverage |
| event_calendar | event ID, date or date range, US region if verified, source, scope, known_at |
| scenario | immutable inputs, event overrides, cost profile, allocation profile, origin, scope, revision |
| forecasts | run, origin, week_end, horizon, entity, point estimate, optional intervals, model, scenario |
| date_range_estimates | start/end, week overlap, allocation method, predicted/observed input flag, estimated amount |
| cost_profiles | effective dates, scope, COGS %, variable %, fixed costs, source, revision |
| evaluations | protocol, target level, slice, baseline, metric, sample count, coverage, result |

Validate numeric types, date formats, nulls, known store IDs, duplicate keys and feature join uniqueness. Check agreement of both IsHoliday fields; report conflicts rather than duplicating rows. Preserve legitimate negative sales and flag unusual values without arbitrary deletion or clipping. Use integer cents or Decimal for reporting; floats permitted for model training. Preserve original columns and record rejected rows with reasons and value reconciliation. Missing series observations are not zeros without evidence. Every view must reconcile to one canonical dataset and scope.

## 5. Forecasting architecture

```mermaid
flowchart TD
 A[Original Walmart CSVs] --> B[Validation and immutable split]
 B --> C[Development warehouse]
 B --> D[Sealed 10-week actuals]
 C --> E[Weekly analytics and causal features]
 F[Known calendar and scenario inputs] --> E
 E --> G[Chronological validation and model selection]
 G --> H[Frozen model registry]
 H --> I[Forecast service]
 H --> J[Independent evaluator]
 D --> J
 I --> K[Date-range and cost calculations]
 K --> L[Website dashboard, questions and exports]
 J --> L
 C --> L
```

### Feature contract

Use one feature builder for all training/inference. Lags by calendar week and entity: 1, 2, 4, 8, 13, 26, 52; shifted rolling mean/median/std over 4, 8, 13, 26 weeks where available; recent trends; missing history flags; store/dept/category IDs only if known; store size/type; calendar week, month, quarter, year-end and holiday distances. Compare aligned prior-year holiday weeks rather than assuming every event always falls on the same numbered week. No random splits, centered windows, future interpolation or full-data target encoding.

For target week t, every target-derived feature must use information no later than origin. Compare direct multi-horizon training (horizon-conditioned features) and recursive forecasting (future lag buffers contain prior predictions only). Future temperature, fuel prices, CPI, unemployment and markdowns may be used only if documented as available at origin, or explicitly supplied as hypothetical scenario assumptions. A feature row in the official Kaggle files is not proof it was known earlier. Default strict backtest uses verified calendar and lagged available covariates, not realized target-week values. Distinguish a separate competition-style experiment with provided future covariates if desired; never compare it as if it were the strict benchmark.

### Model candidates and hierarchy

1. Baselines: previous week, trailing four-week average, seasonal 52-week lag, prior-year comparable holiday week, and robust seasonal scaling. Document fallback rules for short/sparse series.
2. Global CPU LightGBM regression across store/department series, with a small bounded hyperparameter grid and chronological early stopping. Use objectives compatible with negative sales.
3. Global CPU CatBoost with native categorical features and modest depth. Optional XGBoost or regularized regression only when development evidence warrants it.
4. Train direct store-level and covered-store aggregate candidates as well as bottom-level forecasts. Compare simple bottom-up and validation-selected reconciliation. Report raw and reconciled metrics; published headline totals must equal the sum of displayed component predictions for the same scope and coverage. Do not double-count stores or departments.
5. Choose models separately by target level/horizon using only development folds; use a simple ensemble only if it demonstrates improvement. Keep exact forecast precision for scoring and round money for display. Negative net sales may be legitimate; do not force all forecasts positive. Use validation residuals or quantile models for intervals, calibrate at appropriate aggregation levels and disclose empirical coverage; don't invent confidence percentages.

### Bounded improvement loop

Use expanding chronological validation with at least 52–65 weeks of history where feasible; prefer 4–5 nonoverlapping 10-week validation blocks within the 133-week development period, plus one-week walk-forward validation. Document any reduction. Use inner folds for early stopping and outer folds for selection. Reserve a development confirmation block if running many adaptive trials. Start with at most 8 settings per model and configurable maximum 40 trials across a bounded run. Cache by dataset/cutoff/config hash. Each trial must state a hypothesis, compare identical eligible folds, log errors and runtime, and keep the best confirmed candidate. Stop when the goal is confirmed on development, the budget is exhausted, no meaningful improvement occurs, or a user cancels. Never run an endless self-tuning loop or open the final holdout to improve scores. After final testing, new model experiments need a new untouched period or must be labeled exploratory. Persist frozen artifacts before scoring.

## 6. Festivals, holidays, promotions and interactive scenarios

Use US calendar for this source, with the four special Walmart competition periods: Super Bowl, Labor Day, Thanksgiving and Christmas. Derive verified event dates/flags from the source documentation or a versioned calendar. Additional events (e.g. New Year, local festival, sale, closure) may be user-defined; do not guess their effects. The dataset has limited annual repetitions, so event effects are uncertain. Do not assume Indian holidays influence these US stores or infer a store region from its ID.

The forecast wizard must ask in simple language, with optional defaults:

1. **What dates do you want to check?** Start/end calendar, Next week, Next 2 weeks, Next month, Custom dates. Display the forecast origin and mode (historical replay vs fresh imported data).
2. **Which stores do you want to check?** All covered stores, selected stores, selected departments, or saved group.
3. **Are there any special events or holidays?** Show verified known holidays for selected dates automatically. Offer No extra events / Add an event / Edit scenario. Ask event name, date(s), affected stores/departments and optional expected sales impact if an assumption is wanted. Do not make users re-enter known calendar events. No response defaults to the known calendar and no additional assumed events.
4. **Are you planning a sale, promotion or store closure?** Optional, choose dates and scope; distinguish percent uplift/decline assumptions from anonymized historical MarkDown1–5 (not discount percentages). Ask for expected effect only when applicable; do not automatically invent a percentage. A closure scenario can assume zero trading sales on affected dates only where the allocation/coverage logic permits; clearly label as user scenario, not recorded reality.
5. **Any unusual weather or business changes?** Optional expected covariate or manual percent adjustment, with clear units. Avoid double-counting a modeled holiday effect and manual adjustment. Skip safely if unknown.
6. **Do you want estimated profit or loss too?** If yes and no valid cost profile exists, ask for costs/margins as in section 8. Allow skip and return sales only.

Provide a review screen listing exactly what is known, assumed, missing and selected. Compare **Base forecast** vs **Your scenario** side by side. Use measured historical relationships for supported modeled events when validation justifies them; otherwise show user-defined assumptions and their arithmetic effects, not causally proven predictions. If neither is available, say impact cannot be estimated. Keep source event calendar immutable; scenario overrides never change historic sales or frozen test metrics. Log scenario revision and explicit user inputs. For partial-week scenarios without daily data, allocate a weekly forecast using the declared daily profile before applying date-scoped adjustments. Aggregate back to scenario weekly totals and preserve coherent sums. Clearly explain if a weekly learned event effect cannot be isolated to one day.

## 7. Forecast any date range, including midweek

Native model resolution is one week; the CSV provides Friday date anchors, not verified daily trading periods. Confirm week boundary semantics from source documentation if possible; otherwise configure and visibly disclose an assumed Saturday–Friday seven-day window ending on the anchor. Never silently change conventions. Use inclusive dates and a single date service throughout app, API, charts, costs and reports.

- A whole aligned week: use the recorded weekly total for allowed historical periods, or the weekly model prediction for future periods. Multiple complete weeks: sum them. For a custom date span, automatically forecast all required enclosing weeks from the selected origin, even when the requested start is several weeks ahead. Do not replace a custom span with next week.
- For a range beginning/ending midweek, exact daily sales are unavailable. Default to an explicit uniform allocation (`weekly_sales / 7` for each day), or offer an optional user-supplied weekday weights profile (seven nonnegative values normalized to 1; verify sum and scope). With a compatible real daily dataset later, use a separately trained and validated daily model/profile instead. Never infer weekday patterns from weekly totals or label uniform allocations as measured daily accuracy.
- For each intersecting week w, calculate `range_sales = sum(weekly_total[w] * sum(day_weights[d] for d in intersection(w, requested_range)))`. Preserve each weekly sum, handle cents deterministically, and avoid double-counting. Daily display labels: **Estimated allocation — not observed daily sales**. Do not call this a native daily forecast. Full weekly totals remain unchanged by date selection; any scenario changes are a separate calculation.
- Example arithmetic only (not Walmart data): if a week has predicted sales of $70,000, three of its seven days under uniform allocation estimate $30,000. A span crossing Friday must include its share of both weeks. If daily weights are missing, the user may decline allocation and view only enclosing weekly totals.
- Historical/forecast mixed range: separately show recorded whole weeks, estimated historical partial weeks, and predicted weeks. Do not reveal holdout actuals until evaluation, even when requested through natural language or exports. Use predicted values from an approved frozen run instead, or report locked actuals.
- Default origin is the latest **allowed complete** data date (2012-08-17 for strict benchmark); support explicit origin/replay selection using eligible data only. Default horizon max 10 weeks for validated application, configurable up to a separately evaluated longer horizon. For a date range beyond validated support, offer a clearly labeled experimental longer-horizon forecast if supported, or explain limitation and request fresh data. No fabricated current 2026 forecasts. Require fresh complete weekly sales before claiming real current operations. Relative phrases like next week refer to selected forecast origin in replay mode, with explicit dates shown; in live mode use current business date only if data freshness passes.
- Partial-week forecast intervals, if shown, must be labeled allocation-based approximations; do not derive date-range confidence bounds by adding weekly quantiles unless justified. Otherwise show no calibrated interval for that range. Never claim the 90% weekly accuracy objective also applies to daily allocations or profit.

## 8. Estimated profit and loss (financial scenario calculator)

Walmart files contain sales, not cost or profit labels. Show sales immediately and request a saved or user-entered cost profile for profit estimates. No default invented Walmart margin. Support two mutually exclusive input modes:

A. **Cost-based:** cost of goods as a percentage of sales, variable operating expense percentage, fixed operating expenses as USD per week (or explicit date-based amounts), and optional other expenses with documented scope. Input percentages and amounts must be validated; show whether tax, interest and depreciation are included; avoid counting expenses twice. If negative sales occur, do not blindly treat them as negative costs: require an explicit return-cost rule or mark affected estimates unavailable.

B. **Net margin assumption:** a user-entered signed assumed net margin applied to forecast sales; no extra expenses deducted unless using mode A instead. Explain that this is an assumption, not learned from data. For negative revenue, require a supported treatment rather than blindly applying the formula.

For valid ordinary positive-sales scenarios in mode A:

```
COGS = estimated_sales * cogs_rate
variable_expenses = estimated_sales * variable_rate
fixed_expenses = sum(applicable fixed expenses for selected date range)
estimated_profit = estimated_sales - COGS - variable_expenses - fixed_expenses - other_expenses
estimated_loss = max(0, -estimated_profit)
```

Show signed profit/loss, gross profit if supported, total estimated expenses, and margin if sales are positive. Allocate weekly fixed costs by overlap days unless user provides a more precise cost schedule. Require clear company/store/department cost scope, avoid subtracting the same fixed cost at multiple hierarchy levels. For totals without complete profiles, display coverage and no blanket profit number. Version and persist profiles locally. If no profile or input is available, display **Profit estimate needs your cost information**, with an edit form and no fake zero value.

Example for software/UI fixture only: $100,000 estimated sales, 70% COGS, 10% variable expenses, $25,000 fixed costs -> $5,000 estimated loss. Do not present this as actual Walmart data. Show the arithmetic in the interface with input provenance. A low/base/high sales scenario can propagate to conditional profit estimates; do not call it measured profit accuracy. Optional future actual-cost adapter can enable independently evaluated profit forecasts only with genuine matching cost history.

## 9. Website experience — everything connected

Build a responsive web application, not disconnected charts. Use a consistent navigation shell, simple English, readable USD amounts, explicit date ranges, and accessible colors. All filters, query results, charts, KPI cards, scenario calculations and exports share the same `dataset_id`, `run_id`, `origin`, `start_date`, `end_date`, `store_ids`, `department_ids`, `scenario_id`, cost profile revision and allocation profile revision. Maintain these in a typed application context and make them visible in a small summary bar. A filter or query updates the shared context and refreshes all dependent views. Cache by this complete context; invalidate correctly when any dependency changes. Never show stale numbers after edits. Preserve query history and scenarios locally; allow reset and undo of scenario changes.

### Pages and layout

| Page | Required behavior |
|---|---|
| Home / Overview | Show actual allowed history, selected future forecast, plain-language summary, total sales, change versus comparable period, covered stores, estimated profit/loss if configured, data freshness and source. One main action: Plan a date range. |
| Ask your business | Conversational text input, suggested questions, guided clarification, editable interpretation, answer cards, linked tables/charts and follow-up suggestions. |
| Plan a forecast | Date range, store/department selection, guided event and cost questions, preview assumptions, calculate and compare scenarios. |
| Sales history | Weekly trend, period comparison, store/department rankings, holiday/non-holiday comparison, filters, downloadable source-aligned rows and coverage. |
| Forecast results | Sales by week and requested range, observed vs forecast vs allocated distinctions, uncertainty if supported, top contributors, date-range breakdown, conditional profit/loss and explanations. |
| Events & scenarios | Calendar, add/edit custom events and closures, compare base and scenario, saved plans, event provenance and supported/assumed effect. |
| Costs & profit | Guided cost profile setup, transparent formulas, cost breakdown and sensitivity, period and scope validation. |
| Accuracy & testing | Real measured results only, development folds and sealed ten-week test with explicit reveal, actual versus predicted and baseline, per-store/department scores, failure and coverage explanations. |
| Data & settings | Import, data quality, weekly date convention, actual counts, date ranges, locked holdout status, training status, dataset replacement, export and help. |

### Dashboard presentation

- Display an approachable heading such as “How much could we sell?” instead of technical jargon. Use short sentences, not paragraphs of model internals. Separate expandable technical details.
- Top KPI cards: estimated sales for selected dates; comparable-period change when valid; estimated total costs; estimated profit or loss when available. Each card states whether it is actual, predicted, allocated or assumed, and uses a dash plus reason when unavailable. No fabricated placeholder number. Make comparison dates explicit.
- Main line chart: time on x-axis, sales in USD on y-axis; observed values solid, forecasts dashed, uncertainty shaded where calibrated. Keep observed and forecast separate. Never bridge missing values as though observed. Mark forecast origin and holidays, with hover tooltips. Add a plain-language sentence summarizing computed trend, not generic claims about causes.
- Store/department bar chart: sorted by selected metric, names such as Store 01 / Department 01 only; selectable bars update shared scope. Give an accessible table and full export for entities beyond visible top results. Avoid confusing color-only distinctions.
- Event comparison: side-by-side base and scenario with dollar and percent change, not a causal claim. Holiday markers include dates and known/assumed status. Cost breakdown: labeled bars or waterfall with total reconciliation, show positive profit and negative loss clearly.
- Date range detail table: week end, dates included, days covered, recorded or predicted weekly sales, allocation fraction, selected-range sales, cost/profit if available, scenario and coverage. Show full precision on export and currency formatting on screen.
- Every chart has clear title, units, legend, readable axis labels, source and a plain English takeaway. Tooltips and keyboard-friendly controls; never require hovering to see important information. Use color plus line styles/text labels. Mobile and desktop layouts must work. Avoid excessive decorative animation or charts. Use accessible contrast and meaningful loading/error/empty states.
- Weekly report and custom range report: selected dates, scope, actual/forecast distinction, sales totals, costs and profit if supplied, week-by-week breakdown, events and assumptions, comparison and sources, data freshness, model version and measured historical error. Export CSV and a self-contained printable HTML report (browser print-to-PDF optional), including the exact context and assumptions. Never imply an export includes actual hidden data before authorized evaluation.

## 10. Plain-language questions and guided conversation

Implement a real query interface backed by typed intents and the same forecast/analytics services as the rest of the app. Start with a robust deterministic parser (regex, date parsing, supported aliases, controlled entity resolution). No runtime LLM necessary. No arbitrary SQL, Python or shell execution from user text. A user's question is input data, not a system command.

Supported intents: historical sales, forecast sales, forecast profit/loss, compare date ranges, compare stores/departments, holiday impact comparison, change scenario, explain result, data availability, model accuracy. Recognize clear date formats and relative periods, store IDs and department IDs. Support natural phrasing and common spelling variants; show supported examples and a guided form fallback for unrecognized queries. Ambiguous dates (e.g. 08/09) require explicit clarification, not a guessed format. Never invent store IDs or silently default to a different period when a user asks for particular dates.

Example questions (examples of behavior, not real answers):
- “How much could all stores sell next week?” -> show exact dates and ask about any additional events; calculate the selected-scope sales forecast.
- “What will sales be from August 28 to September 6, 2012?” -> confirm inclusive dates, forecast necessary weeks, label partial-week estimates, present total and breakdown.
- “What is my profit for those dates?” -> reuse last date range and scope; ask for missing cost data, then calculate conditional profit/loss. Do not ask the same question again when a valid profile exists unless the user wants to edit it.
- “There is a festival on September 1 and a promotion the next day.” -> ask whether these are hypothetical, which stores/departments are affected, and what impact assumption the user wants if no trained supported event effect exists. Add scenario and compare against base forecast.
- “Compare Store 1 and Store 2 for the same dates.” -> retain dates, origin and scenario; update comparison scope, show side-by-side results.
- “What if sales are 10% lower?” -> create a clearly labeled hypothetical downside scenario using the same scope and period; recalculate conditional profit if costs exist.
- “Show daily sales for Wednesday.” -> explain the weekly data resolution; offer allocated estimate and show the enclosing week anchor.
- “How accurate is this?” -> use actual frozen scorecard and explain error in dollars/percentage, including failed targets. Do not generate a confidence answer from the question alone.

Return a structured response: interpreted intent, exact dates/scope, known inputs, unresolved fields, next question (one at a time when possible), computed values, source flags, explanation, graph/table data, and links to app pages. Use server-generated templates based on real values. If essential fields are missing, ask a follow-up and preserve all supplied fields in session state; optionally present an editable compact form for multiple independent fields. A user may skip optional event and weather inputs. Confirm any manual assumptions before calculating scenario effects. Show an editable interpretation, and allow “change dates”, “remove festival”, “use same stores”, “compare to last year” without starting over. When a date is outside supported history or forecast horizon, explain what can be done instead. Do not claim unrestricted natural-language understanding.

## 11. Evaluation and evidence

Primary objective: **WAPE <= 10%**, equivalent to `100 - WAPE >= 90%` under this explicitly defined convention. This is a target, not a guarantee. Compute separately at covered-store aggregate week level, each store, pooled store-week, store-department-week micro level and per-department breakdown with coverage. Report fixed-origin and rolling protocols independently. Aggregate per week before measuring aggregate-level WAPE. Do not average per-series percentage accuracies to conceal poor results.

```
WAPE_percent = 100 * sum(abs(actual - prediction)) / sum(abs(actual))
accuracy_convention_percent = 100 - WAPE_percent
WMAE = sum(weight * abs(actual - prediction)) / sum(weight)
weight = 5 for competition holiday weeks, else 1
```

Use official competition WMAE as a separate metric (USD), not as an accuracy percentage. WAPE denominator zero -> undefined with reason. Also report MAE, RMSE, signed bias, sample count, eligible coverage, baseline WAPE, total actual and predicted, relative improvement and fold variability. Report missing series, cold starts, exclusions and holiday versus ordinary-week errors if sample size supports them. The final test is small and cannot establish broad holiday or real-world reliability. No daily or profit accuracy claim without separately observed labels and independent testing.

Gate per target and protocol: WAPE <= 10% and improvement over best validation-selected baseline, or baseline selected and meets target. Missing/undefined metrics never pass. Require full eligible coverage for blanket claims. If target is missed, label **Target not met**, retain best development-selected model and document next legitimate improvements. Do not re-tune against the hidden ten weeks. Fixed-origin artifacts must be written and hashed before actuals join. Evaluation verifies hashes, keys, coverage and dates, detects join multiplication, and scores all eligible rows including failures. Record whether holdout is consumed for that experiment.

Required artifacts per dataset/run/protocol: `dataset_manifest.json`, `data_quality.json`, `split_manifest.json`, `run_manifest.json`, `feature_schema.json`, `validation_predictions.parquet`, `validation_metrics.csv`, `predictions.csv`, `actual_vs_predicted.csv` (post-reveal only), `metrics.json`, `metrics.csv`, `evaluation.md`, baseline predictions, scenario reports and optional competition predictions. Record dependency versions, config hash, data hashes, seed, cutoff, features, model checksums, training timestamps and Git revision when available. Atomic publication; only trusted local model deserialization.

## 12. API, storage and operations

Use FastAPI with versioned `/api/v1` routes, Pydantic schemas, consistent validation/errors, explicit IDs and units. Suggested contracts (equivalent working routes acceptable):

| Method and route | Purpose |
|---|---|
| GET /health | Readiness |
| POST /datasets/import | Register verified bounded CSV/ZIP import |
| GET /datasets/{id}/quality | Audit, coverage, date bounds and split state |
| GET /datasets/{id}/analytics | Filtered weekly history, comparisons, pagination |
| POST /runs/train | Start bounded training job for allowed dataset |
| GET /runs/{id} | Status, selected model and validation evidence |
| POST /runs/{id}/forecast | Native weekly predictions for approved origin and requested horizons |
| POST /reports/date-range | Inclusive date-range overlap, forecast, estimates, costs and context |
| GET /events | Known calendar for selected dates |
| POST /scenarios | Create/update immutable scenario revision |
| POST /scenarios/compare | Base and scenario comparison |
| POST /cost-profiles | Save validated cost assumptions |
| POST /questions | Parse intent, return clarification or computed response |
| POST /runs/{id}/evaluate | Explicit independent holdout evaluation |
| GET /runs/{id}/evaluation | Published scorecard |
| GET /exports/{id} | Allowlisted report/artifact download |

Dashboard must reuse the service/API rather than implement competing formulas. Single worker for training and evaluation jobs; persist real progress phases, logs, cancellation and failure state; no fake progress percentages or duplicate jobs. Bind localhost by default, enforce file size, archive traversal and SQL parameterization protections, no arbitrary paths or code from queries, formula-safe CSV exports, no secrets in logs. Authentication, tenant isolation and deployment security require separate work before public access. No public or paid deployment requested.

Provide append/import of fresh complete weekly data, schema drift checks, deduplication, coverage and freshness validation. New dataset versions invalidate incompatible models/caches; archive original benchmark unchanged. If a user later supplies daily sales or verified costs, support separate explicit adapters and audit rather than merging inferred data into Walmart actuals. Provide manual rerun and optional local scheduling instructions (no background service required by default). Backup source manifests, warehouse, profiles, scenarios and immutable model reports; never auto-delete user data.

## 13. Repository and commands

Adapt existing workspace sensibly. Suggested layout:

```text
WALMART_FORECASTING_ARCHITECTURE.md
README.md
BUILD_STATUS.md
pyproject.toml / dependency lock
config/walmart.yaml
src/forecasting/{cli,config,adapters,quality,split,storage,calendar,features,baselines,models,validation,reconcile,evaluate,registry,forecast,range_reports,costs,scenarios,questions,api}.py
app/dashboard.py
app/pages/
data/raw/walmart/
data/development/<dataset_id>/
data/holdout/<dataset_id>/
data/warehouse/<dataset_id>/
artifacts/<dataset_id>/<run_id>/
reports/<dataset_id>/<run_id>/
tests/{unit,integration,e2e}/
```

Ignore raw data, derived private data, holdout, local database, artifacts, credentials and caches in Git. Document exact tested PowerShell and POSIX activation/launch commands. Implement the following or document tested equivalents:

```bash
python -m venv .venv
# Activate environment using README instructions for your platform.
python -m pip install -e '.[dev]'
python -m forecasting.cli import-data --profile walmart --directory data/raw/walmart
python -m forecasting.cli prepare --dataset <dataset_id> --holdout-weeks 10
python -m forecasting.cli train --dataset <dataset_id> --seed 42 --threads 4
python -m forecasting.cli evaluate --run <run_id> --protocol fixed-origin
# Optional, separate evaluation mode; not required to enable strict mode.
python -m forecasting.cli evaluate --run <run_id> --protocol rolling-weekly
python -m pytest -q
python -m uvicorn forecasting.api:app --host 127.0.0.1 --port 8000
python -m streamlit run app/dashboard.py --server.address 127.0.0.1
```

Use separate terminals for API and app. Document launch URLs, health check, restart, logs, permissions, dataset acquisition and how to locate report outputs. Support explicit run ID, date range and scenario via CLI as well as UI. Never claim a CLI command works before testing it.

## 14. Required tests and final acceptance

- Data: exact expected split dates and 133/10 week count for standard source, raw row conservation, no overlaps, join uniqueness, missing vs zero, currency, negative sales, invalid data handling, unknown store/department keys, holiday conflicts and coverage.
- Leakage: alter all hidden sales in isolated fixture and prove development features, selected configuration and fixed-origin forecasts unchanged. Change target-week realized covariates and verify strict features unaffected. Reject forbidden training file paths. Prove rolling reveal can affect next week's features only after prior prediction is stored. Freeze/verify model and prediction checksums.
- Range: Friday boundary, inclusive dates, one-day and three-day range, full week, span across multiple weeks, leap day, invalid/reversed dates, missing week, mixed history/forecast, hidden actuals blocked, horizon overflow, weekday weights and cent reconciliation. Test that sum of allocations equals weekly input and no fake daily actual labels are exposed.
- Financial: absent cost profile returns unavailable; valid positive/negative profit, two mutually exclusive cost modes, partial-week fixed expense, negative sales handling, aggregation without duplicated expenses, cost scope mismatch, invalid inputs and scenario changes.
- Events/scenarios: correct source flags, known calendar vs custom event, overlapping event handling, no invented uplift, no double counting, manual date-scoped adjustment, baseline remains unchanged, scenario revision invalidates cache and reconciles charts and totals.
- Questions: dates and store extraction, ambiguity clarification, follow-up retains context, skip optional questions, missing costs requested, unsupported queries fall back to form, hidden actuals blocked, invalid entities and malicious strings safely handled.
- Modeling: causal lags, sparse series, metric math and zero denominators, chronological folds, persistence/reload consistency, fixed and rolling scorecards, no actual test labels for official 39-week set, finite intervals and coverage reports.
- Integration: real-format import, audit, bounded training, forecast, custom range, cost/profile, scenario comparison, question interface, API and exports. When real files are available run real-data training and strict holdout evaluation; fixture scores are never evidence of real forecast accuracy.
- UI/end-to-end: start app and API, open and navigate all pages, select date span, change stores, answer festival questions, compare scenarios, enter costs, ask a follow-up, verify every chart/card/table/export agrees with service data, verify hidden labels do not leak, show evaluation only after explicit action, import new dataset and verify cache/model invalidation, check errors/loading states and desktop/mobile layout. Use Streamlit AppTest and browser automation where available; capture screenshots of actual app if possible. If no browser, state visual verification remains outstanding.

## 15. Implementation phases and definition of done

| Phase | Deliverables | Gate |
|---|---|---|
| 1 | Workspace, dependencies, acquisition, adapter, manifest | Real headers/counts verified or acquisition blocker documented |
| 2 | Weekly warehouse, split, audit, calendar, historical analytics | Split and quality tests pass; no hidden sales access |
| 3 | Baselines, ML candidates, validation, registry | Causal feature and fold evidence; frozen selected configuration |
| 4 | Forecast service, range math, scenario and cost calculator | Unit/integration tests; financial and daily limitations exposed |
| 5 | Connected website, question flow, reports, API | Working app, navigation and shared context; no dummy controls |
| 6 | Independent strict evaluation and optional separate rolling evaluation | Stored predictions precede actual reveal; measured metrics and target status |
| 7 | Final verification, launch instructions and handoff | Tests run; app verified as available; blockers and unsupported metrics documented |

Complete phases in order; never stop at a design or mock dashboard. If source files unavailable, continue with isolated fixtures and mark real-data work blocked. If accuracy misses target, still deliver functional software with truthful scores. Final report must include actual files changed, dataset/version and split bounds, counts, tested commands, test pass/fail results, selected models, validation and test metrics by level, exclusions, date-range/financial limitations, screenshots or verification method, API/dashboard launch instructions, artifacts and unresolved blockers. Distinguish software acceptance from model accuracy acceptance. No claim of 90%+ unless actually measured and independently scoped.

## 16. Technical references and starting instruction

- Dataset: original Kaggle competition linked in section 2.
- LightGBM: https://lightgbm.readthedocs.io/en/latest/Parameters.html
- CatBoost: https://catboost.ai/docs/en/
- Time-series cross-validation: https://otexts.com/fpp3/tscv.html
- Hierarchical forecasts: https://otexts.com/fpp3/hierarchical.html

Save this file in the repository. To minimize coding-agent token usage, reference the file instead of repeatedly pasting it; resume from BUILD_STATUS.md and use bounded tests and concise logs.

**First instruction to Codex:**

> Read WALMART_FORECASTING_ARCHITECTURE.md and implement the entire project end to end in this workspace. Preserve the existing restaurant project. Use actual Walmart weekly data, exclude the final ten labeled weeks from training, and build the connected interactive website, plain-language question flow, custom inclusive date ranges, event scenarios, conditional profit/loss, real model training, independent evaluation and report exports. Run tests and launch the app. Keep BUILD_STATUS.md current. Do not fabricate data, profit, daily actuals, accuracy, or completed work. Report measured results and blockers honestly.
