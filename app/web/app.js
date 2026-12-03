import { chart, money, pct, fmtDate, table, escape, download, shareHtml } from "./viewer.js";

const $ = (selector, root = document) => root.querySelector(selector);
const ORIGIN = "2012-08-17", FIRST = "2010-01-30", LAST = "2012-10-26";
const SOURCE = "https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data";
const pageNames = {overview:"Overview",history:"Sales history",forecast:"Plan a forecast",ask:"Ask your data",
  scenarios:"Events & scenarios",costs:"Costs & profit",accuracy:"Forecast accuracy",data:"Data & settings"};
const forms = {
  overview:["Sales overview","Explore weekly sales, test business plans, and share the results."],
  history:["Sales history","Explore recorded weekly sales across covered stores and departments."],
  forecast:["Plan a forecast","Choose a date range to see estimated sales in the historical replay."],
  ask:["Ask your data","Ask about sales, profit, comparisons, or forecast accuracy in plain language."],
  scenarios:["Events & scenarios","Compare a base forecast with an event, promotion, or closure you define."],
  costs:["Costs & profit","Use your own cost or margin assumptions to estimate a result."],
  accuracy:["Forecast accuracy","See how the model performed before and after the ten-week holdout."],
  data:["Data & settings","Import your historical files and review exactly what the workspace has."],
};
const icons = {
  logo:'<path d="M4 19V12M10 19V8M16 19V5M21 19H3"/><path d="m4 8 5-3 5 1 5-4"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  bars:'<path d="M4 4v16h16M9 16v-4m5 4V7m5 9v-7"/>',
  trend:'<path d="m3 17 6-6 4 3 7-8M15 6h5v5"/>',
  message:'<path d="M4 4h16v12H9l-5 4V4zM8 8h8m-8 4h5"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5zM3 12l9 5 9-5m-18 4 9 5 9-5"/>',
  wallet:'<path d="M5 5h13v3H5m-1 0h16v12H4zM20 12h-5v4h5"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  share:'<path d="M12 15V3m-4 4 4-4 4 4M5 13v7h14v-7"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  calendar:'<rect x="4" y="6" width="16" height="15" rx="2"/><path d="M4 11h16M8 3v5m8-5v5"/>',
  sliders:'<path d="M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="11" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  dollar:'<path d="M12 3v18m5-14H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H7"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  upload:'<path d="M12 15V4m-4 4 4-4 4 4M4 16v4h16v-4"/>',
  search:'<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  close:'<path d="m5 5 14 14M19 5 5 19"/>',
  file:'<path d="M6 3h8l4 4v14H6zM13 3v5h5M9 13h6m-6 4h6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ""}</svg>`;
const link = (page, name, pict, variant = "secondary") => `<a class="button ${variant}" href="#${page}">${pict ? icon(pict) : ""}${escape(name)}</a>`;
const button = (action, name, pict, variant = "secondary", extra = "") => `<button type="button" data-action="${action}" class="button ${variant}" ${extra}>${pict ? icon(pict) : ""}${escape(name)}</button>`;
const tile = (type, color = "") => `<span class="tile ${color}">${icon(type)}</span>`;
const integer = (value) => new Intl.NumberFormat("en-US").format(value);
const move = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString().slice(0,10);
const defaultRange = () => ({start:move(ORIGIN,-27),end:ORIGIN,store:null,department:null});
const forecastRange = (n = 4) => ({start:move(ORIGIN,1),end:move(ORIGIN,n * 7)});
const choices = () => state.manifest ? `${state.manifest.id}` : "empty";
const storageKey = () => `retail-forecast/${choices()}`;
const state = {manifest:null, run:null, evaluated:false, job:null, data:null, error:"", evaluation:null, question:"", answer:null, askError:""};
let context = defaultRange(), local = {}, currentPage = "", requestNumber = 0, questionNumber = 0, polling, noticeTimer;
let pendingRange = null, scenarioSuggestion = null, loadedKey, initialized = false;

function readLocal() {
  try {
    local = JSON.parse(localStorage.getItem(storageKey()) || "{}");
  } catch { local = {}; }
  context = {...defaultRange(), ...local.context};
  state.question = local.lastQuestion || "";
  state.answer = null;
}
function saveLocal() {
  local.context = context;
  try { localStorage.setItem(storageKey(), JSON.stringify(local)); } catch { /* Private browsing may disable storage. */ }
}
const scopeKey = (current = context) => `${current.store || "all"}-${current.department || "all"}`;
const cost = () => local.costs?.[scopeKey()] || null;
const event = () => local.activeEvent ? (local.events || []).find((item) => item.id === local.activeEvent) || null : null;
const payload = (ctx = context) => ({...ctx,dataset:state.manifest?.id,cost:local.costs?.[scopeKey(ctx)] || null,event:event()});
const page = () => Object.hasOwn(pageNames, location.hash.slice(1)) ? location.hash.slice(1) : "overview";
const scopeText = (ctx = context) => `${ctx.store ? "Store " + String(ctx.store).padStart(2,"0") : "All covered stores"} · ${ctx.department ? "Department " + String(ctx.department).padStart(2,"0") : "All departments"}`;
const rangeText = (start, end) => `${fmtDate(start)} – ${fmtDate(end)}`;
const getData = (row) => row.scenario ?? null;

async function api(route, value, file = false) {
  const options = value === undefined ? {} : {method:"POST",headers:{"Content-Type":file ? "application/octet-stream" : "application/json"},
    body:file ? value : JSON.stringify(value)};
  const response = await fetch("/api/v1/" + route, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}
function notification(message, failed = false) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.toggle("error", failed);
  element.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { element.hidden = true; }, 7200);
}
function absorb(result) {
  Object.assign(state, result);
  if (loadedKey !== choices()) {
    loadedKey = choices();
    state.data = null;
    state.evaluation = null;
    readLocal();
  }
}
async function refreshReport() {
  const number = ++requestNumber;
  state.error = "";
  state.data = null;
  if (!state.manifest) { render(); return; }
  render();
  try {
    const data = await api("report",payload());
    if (number === requestNumber) state.data = data;
  } catch (error) {
    if (number === requestNumber) state.error = error.message;
  }
  if (number === requestNumber && currentPage !== "ask") render(true);
}
async function navigate() {
  if (!initialized) return;
  const target = page();
  if (target !== currentPage) {
    const wasPage = currentPage;
    currentPage = target;
    if (pendingRange) {
      context = {...context,...pendingRange};
      pendingRange = null;
    } else if (target === "forecast" && context.end <= ORIGIN) {
      context = {...context,...forecastRange()};
    } else if (target === "history" && context.end > ORIGIN) {
      context = {...context,start:defaultRange().start,end:ORIGIN};
    }
    saveLocal();
    $("#sidebar").classList.remove("open");
    $("#nav-toggle").setAttribute("aria-expanded", "false");
    if (wasPage) {
      window.scrollTo(0, 0);
      $("#main").focus({preventScroll:true});
    }
  }
  if (target === "accuracy" && state.evaluated && !state.evaluation) {
    try { state.evaluation = await api("evaluation"); }
    catch (failure) { notification(failure.message, true); }
  }
  await refreshReport();
}
function applyContext(next) {
  context = {...context,...next};
  saveLocal();
  refreshReport();
}
function title(key) {
  const group = {history:"Workspace",forecast:"Workspace",ask:"Workspace",scenarios:"Business planning",
    costs:"Business planning",accuracy:"Data",data:"Data"};
  return `<div class="page-title"><div><span class="eyebrow">${group[key]}</span><h1>${forms[key][0]}</h1><p class="muted">${forms[key][1]}</p></div></div>`;
}
function options(type, value) {
  const values = type === "store" ? state.manifest?.stores : state.manifest?.departments;
  const label = type === "store" ? "Store" : "Department";
  return `<option value="">${type === "store" ? "All covered stores" : "All departments"}</option>${(values || []).map((id) => `<option value="${id}" ${value === id ? "selected" : ""}>${label} ${String(id).padStart(2,"0")}</option>`).join("")}`;
}
function filters(max = LAST) {
  return `<form class="filters card" id="filters"><div class="filters-label">${icon("sliders")} Report filters</div>
    <label>Start date<input type="date" name="start" value="${context.start}" min="${FIRST}" max="${max}" required></label>
    <label>End date<input type="date" name="end" value="${context.end}" min="${FIRST}" max="${max}" required></label>
    <label>Store<select name="store" aria-label="Store">${options("store",context.store)}</select></label>
    <label>Department<select name="department" aria-label="Department">${options("department",context.department)}</select></label>
    <button class="button secondary" type="submit">Apply filters</button></form>`;
}
function metric(label, value, description, pict, tint) {
  return `<article class="metric card"><div class="metric-head"><span>${label}</span>${tile(pict,tint)}</div><strong>${value}</strong><p>${description}</p></article>`;
}
function metrics() {
  const data = state.data;
  const unavailable = state.manifest ? "Waiting for a complete report" : "Waiting for weekly sales files";
  const comparison = data?.comparison;
  return `<div class="metrics">
    ${metric("Sales for this period",money(data?.scenario),data?.event ? "Scenario estimate · USD" : data ? `${data.kind} · USD` : unavailable,"dollar","")}
    ${metric("Period change",pct(comparison?.percent,true),comparison ? `vs. ${rangeText(comparison.start,comparison.end)}` : "Needs a comparable prior period","trend","green")}
    ${metric("Estimated costs",money(data?.costs?.total, true),escape(data?.costs?.reason || (data?.costs?.mode ?? "Add your cost assumptions")),"wallet","amber")}
    ${metric("Estimated profit / loss",money(data?.costs?.profit, true),data?.costs?.mode || "Based on your assumptions","layers","purple")}
  </div>`;
}
function panel(heading, subtitle, content) {
  return `<section class="card panel"><div class="panel-head"><div><h2>${heading}</h2>${subtitle ? `<p>${subtitle}</p>` : ""}</div></div>${content}</section>`;
}
function emptyPlot() {
  let title = "Connect your sales data";
  let message = "Import the Walmart weekly sales files to see real figures here.";
  let action = link("data","Import sales data","upload","primary");
  if (state.manifest) {
    title = state.error ? "Check the report filters" : state.data ? "No sales for this selection" : "Loading weekly sales";
    message = state.error || (state.data ? "Choose another store, department, or date range." : "The selected report will appear here.");
    action = "";
    if (state.data?.end > ORIGIN && !state.run) {
      title = "Prepare a forecast";
      message = "Freeze predictions from the development data before viewing projected sales.";
      action = button("train","Prepare forecast","trend","primary",state.job?.state === "running" ? "disabled" : "");
    }
  }
  return `<div class="plot empty"><div class="empty-inner">${tile("bars")}<h3>${title}</h3><p class="muted">${escape(message)}</p>${action}</div></div>`;
}
function trend(heading = "Sales trend", data = state.data) {
  const rows = data?.weekly || [];
  const visible = rows.filter((row) => Number.isFinite(row.base));
  const note = visible.length && Number.isFinite(data.scenario)
    ? `${money(data.scenario)} in sales across ${visible.length} ${visible.length === 1 ? "week" : "weeks"} for the selected dates.` : "";
  return panel(heading,"Weekly sales for the selected dates, in USD.",`<div class="legend">
    <span><i></i> Recorded sales</span><span><i class="forecast-line"></i> Forecast</span>
    ${data?.event?.percent != null ? '<span><i class="scenario-line"></i> Your scenario</span>' : ""}</div>
    ${visible.length ? '<div class="plot"><canvas id="sales-chart" tabindex="0" aria-label="Weekly sales chart. Use left and right keys to inspect the points."></canvas><div class="plot-tip" role="status" hidden></div></div>' : emptyPlot()}
    ${note ? `<p class="small muted">${note}</p>` : ""}`);
}
function starter() {
  const done = !!state.manifest;
  return panel("Your next steps", "From weekly sales to a shareable report.",`<ol class="steps">
    <li class="step">${tile("upload")}<div><a href="#data">${done ? "Review data coverage" : "Import weekly sales"}</a><p>${done ? "Check the import audit and sealed weeks." : "Add the original CSV files or Kaggle ZIP."}</p></div></li>
    <li class="step">${tile("calendar","amber")}<div><a href="#forecast">Plan a date range</a><p>Choose dates, a store, or a department.</p></div></li>
    <li class="step">${tile("layers","purple")}<div><a href="#scenarios">Test a business scenario</a><p>Compare an event or promotion with the base forecast.</p></div></li>
  </ol>`);
}
function hero() {
  return `<section class="hero"><div class="hero-copy"><div class="eyebrow">${icon("bars")} Walmart weekly sales</div><h1>Sales overview</h1>
    <p>See how covered stores performed, explore what could happen next, and share the results with your team.</p>
    <div class="hero-actions">${link("forecast","Plan a date range","calendar","gold")}${link("ask","Ask your data","message","ghost")}</div></div>
    <div class="hero-art" aria-hidden="true"><div class="art-grid"></div><div class="orbit"></div><div class="art-bars"><i></i><i></i><i></i></div><div class="art-shape"></div><div class="art-shape second"></div></div></section>`;
}
function note() {
  return `<div class="data-note">${icon("info")}<p><strong>Historical replay.</strong> Dates are from the 2010–2012 US competition data. Reports assume a Saturday–Friday week. Partial weeks are allocated evenly by day.</p></div>`;
}
function summary() {
  return `<div class="section-heading"><h2>Period at a glance</h2><p class="muted small">${rangeText(context.start,context.end)} · ${scopeText()}</p></div>${metrics()}`;
}
function overview() {
  return `${hero()}${filters()}${summary()}<div class="overview-grid">${trend()}${starter()}</div>${note()}`;
}
const weeklyHead = ["Week ending","Dates included","Days","Source","Covered series","Weekly total","Selected sales","Scenario sales"];
function weeklyRows(rows) {
  return rows.map((row) => [fmtDate(row.week),rangeText(row.start,row.end),row.days,row.base == null ? "Unavailable" : row.kind,
    row.coverage,money(row.weekly, true),money(row.base, true),money(row.scenario, true)]);
}
function breakdown() {
  return panel("Weekly breakdown","Partial weeks use an estimated daily allocation.",state.data
    ? `<div class="toolbar">${button("csv","Download CSV","file")}<span class="small muted">${state.data.available_weeks} of ${state.data.weekly.length} weeks available · ${state.data.covered} covered stores</span></div>
        ${table(weeklyHead,weeklyRows(state.data.weekly))}` : '<p class="muted">The breakdown will appear when a report is ready.</p>');
}
function ranking(data, level) {
  const items = data?.contributors[level] || [];
  if (!items.length) return '<p class="muted">Rankings will appear when sales are available.</p>';
  const field = level === "stores" ? "store" : "department";
  const display = field === "store" ? "Store" : "Department";
  const largest = Math.max(1,...items.map(([,sales]) => Math.abs(sales)));
  return `<ul class="ranking">${items.slice(0,5).map(([id,sales]) => `<li><button type="button" data-action="rank" data-field="${field}" data-value="${id}">
    <span class="rank-name"><span>${display} ${String(id).padStart(2,"0")}</span><strong>${money(sales,true)}</strong></span>
    <span class="rank-track" aria-hidden="true"><i style="width:${100 * Math.abs(sales) / largest}%"></i></span></button></li>`).join("")}</ul>
    <details><summary>View all ${level} in this scope</summary>${table([display,"Base sales"],items.map(([id,value]) => [String(id).padStart(2,"0"),money(value,true)]))}</details>`;
}
function holidaySummary(data) {
  if (!data) return '<p class="muted">Holiday comparisons appear when a report is ready.</p>';
  const rows = data.weekly.filter((row) => row.base != null && row.days === 7);
  const groups = [rows.filter((row) => row.holiday),rows.filter((row) => !row.holiday)];
  return table(["Week type","Weeks","Average weekly sales"],groups.map((group,index) => [
    index ? "Other weeks" : "Competition holiday",group.length,money(group.length ? group.reduce((a,b) => a + b.base,0) / group.length : null,true),
  ]));
}
function history() {
  return `${title("history")}${filters(ORIGIN)}<div class="stack">${trend("Recorded sales")}
    <div class="split">${panel("Store rankings","Select a store to update the report.",ranking(state.data,"stores"))}${panel("Department rankings","Select a department to update the report.",ranking(state.data,"departments"))}</div>
    ${panel("Holiday comparison","Average sales for complete recorded weeks in the selection.",holidaySummary(state.data))}
    ${breakdown()}</div>${note()}`;
}
function forecast() {
  const run = state.run;
  const detail = run ? `Frozen model: ${escape(run.model_name)} · August 17, 2012 origin.` : "The forecast starts from August 17, 2012. Prepare a frozen run when your data is ready.";
  const events = holidayList();
  return `${title("forecast")}<div class="card panel"><div class="panel-head"><div><h2>Choose your dates</h2><p>${detail}</p></div></div>
    <div class="presets">${button("preset","Next week","calendar","secondary",'data-weeks="1"')}${button("preset","Next 2 weeks",null,"secondary",'data-weeks="2"')}${button("preset","Next 4 weeks",null,"secondary",'data-weeks="4"')}${button("preset","All 10 weeks",null,"secondary",'data-weeks="10"')}</div>
    <p class="small muted">Use the filters for a custom date range. ${state.data?.event ? 'The saved scenario applies to the selected scope.' : 'Add an event or cost assumptions if you need them.'}</p>
    ${events.length ? `<p class="callout"><strong>Competition holidays in this range</strong> · ${events.map(([week,name]) => `${escape(name)} (week ending ${fmtDate(week)})`).join(", ")}</p>` : ""}
    <div class="actions">${link("scenarios","Review events","layers","text")}${link("costs","Add costs","wallet","text")}</div></div>
    ${filters()}${summary()}<div class="overview-grid">${trend("Forecast results")}${panel("Top contributors","Base sales for selected stores.",ranking(state.data,"stores"))}</div>
    <div class="stack" style="margin-top:16px">${breakdown()}</div>${note()}`;
}
function ask() {
  const examples = ["How much could all stores sell next week?","Compare Store 1 and Store 2 for the same dates.","What is the profit for those dates?","How accurate is the forecast?"];
  const answer = state.answer;
  return `${title("ask")}<div class="stack"><section class="card panel"><h2>Your question</h2><p class="callout">Questions use the selected report dates and scope unless you specify a change.</p>
    <form id="ask-form"><label>Ask a sales question<input name="question" maxlength="400" value="${escape(state.question)}" placeholder="How much could we sell next week?" required></label>
    <div class="actions" style="margin-top:10px"><button class="button primary" type="submit">${icon("search")} Ask question</button>${link("forecast","Use the guided planner","calendar","text")}</div></form>
    <div class="presets" aria-label="Suggested questions">${examples.map((value) => button("example",value)).join("")}</div>
    ${state.askError ? `<p class="form-status error" role="alert">${escape(state.askError)}</p>` : ""}
    ${answer ? renderAnswer(answer) : ""}</section>
    ${answer?.report ? `${filters()}${trend("Sales for this question",answer.report)}${breakdown()}` : ""}
    ${local.questions?.length ? panel("Recent questions","Saved on this browser.",local.questions.map((value) => button("example",value,null,"text")).join(" ")) : ""}
    </div>`;
}
function renderAnswer(answer) {
  const data = answer.report;
  const profit = answer.intent === "Estimate profit";
  const line = profit ? (data.costs.profit == null ? data.costs.reason : `Estimated profit or loss is ${money(data.costs.profit,true)} with your assumptions.`)
    : data ? (data.scenario == null ? "Sales are unavailable for part of this selection." : `${money(data.scenario,true)} in sales · ${data.kind}.`) : "";
  return `<div class="answer" role="status"><h3>${escape(answer.intent)}</h3>${answer.message ? `<p>${escape(answer.message)}</p>` : ""}
    ${data ? `<p>${rangeText(data.start,data.end)} · ${scopeText(data)}</p><p><strong>${escape(line)}</strong></p>` : ""}
    ${answer.comparison ? `<p>${scopeText(answer.comparison)} · ${money(answer.comparison.scenario,true)}</p>` : ""}
    ${answer.intent === "Compare holiday weeks" ? holidaySummary(data) : ""}
    ${answer.page ? link(answer.page,pageNames[answer.page],null,"text") : ""}</div>`;
}
function holidayList() {
  return Object.entries(state.calendar || {}).filter(([week]) => context.start <= week && context.end >= move(week,-6)).sort();
}
function scenarios() {
  const saved = local.events || [];
  const active = event();
  const visible = holidayList();
  const edit = local.editEvent || {};
  const dates = forecastRange();
  const data = state.data;
  const current = data?.event;
  const delta = data?.base != null ? data.scenario - data.base : null;
  const percent = data?.base > 0 ? 100 * delta / data.base : null;
  return `${title("scenarios")}${filters()}<div class="split"><section class="card panel"><h2>${edit.id ? "Edit scenario" : "Add a scenario"}</h2>
    <p class="callout">Affected scope · ${scopeText()}</p><form id="event-form">
    <div class="form-grid"><label class="wide">Event name<input name="name" maxlength="100" required value="${escape(edit.name || "")}" placeholder="e.g. Weekend promotion"></label>
      <label>Starts<input type="date" name="start" required min="${dates.start}" max="${LAST}" value="${edit.start || (context.start > ORIGIN ? context.start : dates.start)}"></label>
      <label>Ends<input type="date" name="end" required min="${dates.start}" max="${LAST}" value="${edit.end || (context.end > ORIGIN ? context.end : dates.start)}"></label>
      <label>Event type<select name="type"><option value="event">Event or business change</option><option value="promo" ${edit.type === "promo" ? "selected" : ""}>Promotion</option><option value="closure" ${edit.type === "closure" ? "selected" : ""}>Closure</option></select></label>
      <label>Assumed sales change (%)<input type="number" name="percent" min="-100" max="1000" step="any" value="${escape(edit.percent ?? scenarioSuggestion ?? "")}" placeholder="Optional" ${edit.type === "closure" ? "disabled" : ""}></label></div>
      <p class="callout">A closure sets the affected dates’ allocated sales to zero. Other events use the percentage you enter.</p>
      <div class="actions"><button class="button primary" type="submit">Save &amp; compare</button>${edit.id ? button("cancel-edit","Cancel edit") : ""}</div>
      <p class="form-status error" id="event-error" role="alert"></p></form></section>
    <div class="stack">${panel("Base vs. scenario",current ? escape(current.name) : "Choose a saved scenario to compare.",table(["Base sales","Scenario sales","Change"],[[money(data?.base,true),money(data?.scenario,true),delta == null ? "—" : `${money(delta,true)} (${pct(percent,true)})`]]) + (current?.percent == null && current ? '<p class="callout">Add an assumed effect to calculate a sales change.</p>' : ""))}
    ${panel("Saved scenarios","Only the active scenario affects the report.",`<ol class="steps">${saved.length ? saved.map((item) => `<li class="step">${tile("layers","purple")}<div><strong>${escape(item.name)}</strong><p>${rangeText(item.start,item.end)} · ${scopeText(item)} · ${item.percent == null ? "Effect unspecified" : pct(item.percent,true)}</p><div class="actions">${button("activate",active?.id === item.id ? "Active" : "Use",null,"text",`data-id="${item.id}" ${active?.id === item.id ? "disabled" : ""}`)}${button("edit-event","Edit",null,"text",`data-id="${item.id}"`)}</div></div></li>`).join("") : '<li class="muted">Your plans will appear here.</li>'}</ol>
      <div class="actions">${active ? button("clear-event","Use base forecast",null,"secondary") : ""}${Object.hasOwn(local,"previousEvent") ? button("undo-event","Undo last change",null,"secondary") : ""}</div>`)}</div></div>
    <div class="stack" style="margin-top:16px">${panel("Competition calendar","Known holiday weeks for the current selection.",visible.length ? table(["Holiday","Week ending"],visible.map(([week,name]) => [name,fmtDate(week)])) : '<p class="muted">There are no competition holiday weeks in this selection.</p>')}</div>`;
}
function costs() {
  const profile = cost() || {};
  const method = profile.mode || "margin";
  const data = state.data;
  const result = data?.costs;
  const rows = [["Scenario sales",money(data?.scenario,true)],["Cost of goods",money(result?.cogs,true)],["Gross profit",money(result?.gross,true)],
    ["Variable expenses",money(result?.variable,true)],["Fixed expenses in this range",money(result?.fixed,true)],
    ["Other expenses",money(result?.other,true)],["Total estimated costs",money(result?.total,true)],["Estimated profit / loss",money(result?.profit,true)],["Estimated margin",pct(result?.margin)]];
  return `${title("costs")}${filters()}<div class="split"><section class="card panel"><h2>Cost assumptions</h2><p class="callout">Saved for ${scopeText()}.</p>
    <form id="cost-form"><div class="form-grid"><label class="wide">Estimation method<select name="mode"><option value="margin" ${method === "margin" ? "selected" : ""}>Assumed net margin</option><option value="costs" ${method === "costs" ? "selected" : ""}>Enter expense amounts</option></select></label>
    ${costFields(method,profile)}</div><p class="callout">The source contains weekly sales. These figures use the assumptions you enter.</p>
    <div class="actions"><button class="button primary" type="submit">Save cost assumptions</button>${profile.mode ? button("clear-cost","Clear assumptions",null,"secondary") : ""}</div></form></section>
    ${panel("Estimated profit and loss",escape(result?.reason || result?.mode || "Profit estimate needs your cost information"),
      table(["Line item","Amount"],rows) + '<p class="callout">Estimated profit equals selected sales minus estimated costs. Weekly fixed expenses are prorated for partial weeks.</p>')}</div>`;
}
function costFields(mode, values) {
  const field = (name, label, min, max, needed = true) => `<label>${label}<input type="number" name="${name}" value="${escape(values[name] ?? "")}" min="${min}" max="${max}" step="any" ${needed ? "required" : ""}></label>`;
  return `<div class="form-grid wide" id="cost-fields">${mode === "margin" ? field("margin","Assumed margin (%)",-100,100)
    : field("cogs","Cost of goods (%)",0,100) + field("variable","Variable expenses (%)",0,100) +
      field("fixed","Fixed expenses per week (USD)",0,1e10) + field("other","Other expenses for report (USD)",0,1e10,false)}</div>`;
}
function jobStatus() {
  return state.job ? `<p class="form-status ${state.job.state === "error" ? "error" : ""}" role="status">${escape(state.job.message)}</p>` : "";
}
function accuracy() {
  const run = state.run;
  const results = state.evaluation;
  const isBusy = state.job?.state === "running" ? "disabled" : "";
  const overview = results?.metrics?.covered_stores;
  const names = {covered_stores:"Covered stores, by week",store_week:"All store-weeks",store_department:"All store-department-weeks"};
  const scored = results ? Object.entries(results.metrics).filter(([key]) => Object.hasOwn(names,key)) : [];
  const scoreRows = (values) => values.map(([key,item]) => [names[key] || key,integer(item.n),pct(item.wape),
    pct(item.wape == null ? null : 100 - item.wape),money(item.mae == null ? null : item.mae * 100,true),
    money(item.rmse == null ? null : item.rmse * 100,true),pct(results.baseline.metrics[key].wape),
    money(item.wmae == null ? null : item.wmae * 100,true),results.target_met[key] ? "Target met" : "Target not met"]);
  const scoreHeadings = ["Evaluation level","Samples","WAPE","100 − WAPE","MAE","RMSE","Baseline WAPE","Holiday-weighted error","Target"];
  const models = {"recent":"Last recorded week","average":"Recent 4-week average","seasonal":"Same week last year",
    "holiday":"Prior year, holiday aligned","scaled":"Seasonal with recent trend"};
  return `${title("accuracy")}<div class="stack">
    ${panel("Fixed-origin evaluation","The ten labeled weeks from August 24 to October 26, 2012 are sealed during model selection.",
      `<div class="actions">${state.manifest ? (run ? button("evaluate",state.evaluated ? "View evaluation" : "Evaluate sealed weeks","target","primary",isBusy)
        : button("train","Prepare forecast","trend","primary",isBusy)) : link("data","Import sales data","upload","primary")}</div>${jobStatus()}
      <p class="callout">Smaller weighted absolute percentage error (WAPE) is better. Accuracy here is defined as 100 minus WAPE. MAE and RMSE are in USD. Scores cover observed sales rows. Predictions without a matching observed row are excluded and prevent the target from passing.</p>
      ${results ? `<div class="metrics">${metric("Weekly WAPE",pct(overview.wape),"Covered-store aggregate","target","")}${metric("Eligible row coverage",pct(results.coverage * 100),`${integer(results.missing)} rows lacked predictions`,"database","green")}
        ${metric("Accuracy target",results.target_met.covered_stores ? "Met" : "Not met","Fixed-origin ten-week result","trend","amber")}${metric("Unmatched predictions",integer(results.unmatched_predictions),"Predictions without observed sales rows","bars","purple")}</div>
        <div class="stack" style="margin-top:15px">${table(scoreHeadings,scoreRows(scored))}
        <details><summary>Store and department scores</summary>${table(scoreHeadings,scoreRows(Object.entries(results.metrics).filter(([key]) => !Object.hasOwn(names,key))))}</details>
        <details><summary>Weekly evaluation actuals and predictions</summary>${table(["Week ending","Measured sales","Predicted sales","Difference"],results.weeks.map(([week,actual,prediction]) => [fmtDate(week),money(actual,true),money(prediction,true),money(prediction - actual,true)]))}</details></div>` : ""}
      `)}
    ${panel("Development validation","Four chronological ten-week folds selected the frozen model.",
      run ? `<p class="callout"><strong>Selected model</strong> · ${escape(run.model_name)}</p>${table(["Candidate","Average covered-store WAPE"],Object.entries(run.validation_wape).map(([name,value]) => [models[name],pct(value)]))}
        <details><summary>See each validation fold</summary>${table(["Origin",...Object.values(models)],run.folds.map((fold) => [fmtDate(fold.origin),...Object.keys(models).map((key) => pct(fold.candidates[key].covered_stores.wape))]))}</details>`
        : '<p class="muted">Validation scores will appear after a model is prepared.</p>')}
    </div>`;
}
function dataPage() {
  const manifest = state.manifest;
  const running = state.job?.state === "running";
  return `${title("data")}<div class="split"><section class="card panel"><div class="panel-head"><div><h2>Import weekly sales</h2><p>Upload the original Kaggle ZIP or its train.csv file.</p></div>${tile("upload")}</div>
    <form id="import-form"><label class="filebox">Sales CSV or ZIP<input type="file" name="source" accept=".csv,.zip" required ${running ? "disabled" : ""}><span class="small muted">Local import · 48 MB limit</span></label>
    <div class="actions"><button class="button primary" type="submit" ${running ? "disabled" : ""}>${icon("upload")} ${manifest ? "Import another version" : "Import sales data"}</button>
    <a class="button text" href="${SOURCE}" target="_blank" rel="noreferrer">Open Kaggle dataset</a></div></form>${jobStatus()}
    <p class="callout">For a full audit, use the ZIP containing train.csv, stores.csv, features.csv, and test.csv. Kaggle asks you to sign in and accept the competition rules.</p></section>
    ${panel("Dataset details","Walmart Recruiting · Store Sales Forecasting",`<dl class="key-value">
      <dt>Data status</dt><dd>${manifest ? "Imported" : "Waiting for files"}</dd><dt>Observed history</dt><dd>${manifest ? rangeText(manifest.first,manifest.origin) : "—"}</dd>
      <dt>Covered stores</dt><dd>${manifest ? integer(manifest.stores.length) : "—"}</dd><dt>Departments</dt><dd>${manifest ? integer(manifest.departments.length) : "—"}</dd>
      <dt>Development rows</dt><dd>${manifest ? integer(manifest.development_rows) : "—"}</dd><dt>Sealed rows</dt><dd>${manifest ? integer(manifest.holdout_rows) : "—"}</dd>
      <dt>Imported</dt><dd>${manifest ? escape(new Date(manifest.imported).toLocaleString()) : "—"}</dd>
      <dt>Forecast origin</dt><dd>${fmtDate(ORIGIN)}</dd><dt>Holdout</dt><dd>${state.evaluated ? "Evaluation published" : "Sealed until evaluation"}</dd>
      <dt>Forecast run</dt><dd>${state.run ? escape(state.run.model_name) : "Not prepared"}</dd></dl>`)}</div>
    <div class="stack" style="margin-top:16px">${panel("Import audit","The source files and current split are recorded locally.",
      manifest ? `${table(["File","Rows","First Friday","Last Friday"],Object.entries(manifest.files).map(([name,file]) => [name,integer(file.rows),file.first || "—",file.last || "—"]))}
        ${manifest.files["features.csv"] ? `<details><summary>External feature missing values</summary>${table(["Field","Missing rows"],Object.entries(manifest.files["features.csv"].missing).map(([name,count]) => [name,integer(count)]))}</details>` : ""}
        ${manifest.warnings.length ? `<ul class="compact-list">${manifest.warnings.map((message) => `<li>${escape(message)}</li>`).join("")}</ul>` : ""}
        <p class="callout">${integer(manifest.negative_development_rows)} negative sales rows kept in development.</p>
        ${button("manifest","Download audit manifest","file")}`
      : '<p class="muted">File counts, missing features, date coverage, and checksums appear after import.</p>')}</div>${note()}`;
}

const renderers = {overview,history,forecast,ask,scenarios,costs,accuracy,data:dataPage};
let cleanupChart = null;
function render(preserveActiveForm = false) {
  const key = currentPage || page();
  const active = document.activeElement;
  const draft = preserveActiveForm ? active?.closest("#filters,#event-form,#cost-form") : null;
  $("#breadcrumb").textContent = pageNames[key];
  for (const item of document.querySelectorAll("[data-page]")) {
    if (item.dataset.page === key) item.setAttribute("aria-current","page");
    else item.removeAttribute("aria-current");
  }
  const status = $("#dataset-status");
  status.classList.toggle("ready",!!state.manifest && state.job?.state !== "running");
  status.innerHTML = `<i></i>${state.job?.state === "running" ? "Data job running" : state.manifest ? "Data connected" : "No dataset connected"}`;
  if (cleanupChart) cleanupChart();
  $("#page").innerHTML = renderers[key]();
  if (draft) {
    const updated = document.getElementById(draft.id);
    if (updated) {
      updated.replaceWith(draft);
      active.focus({preventScroll:true});
    }
  }
  const canvas = $("#sales-chart");
  cleanupChart = canvas ? chart(canvas, (key === "ask" ? state.answer.report : state.data).weekly) : null;
}
function showDialog(heading, description, actions) {
  const dialog = $("#dialog");
  $("#dialog-content").innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${heading}</h2><form method="dialog"><button class="icon-button" aria-label="Close dialog" type="submit">${icon("close")}</button></form></div><p class="muted">${description}</p><div class="dialog-options">${actions}</div>`;
  if (!dialog.open) dialog.showModal();
}
function shareDialog() {
  const report = state.data;
  showDialog("Share this report",report?.available_weeks
    ? "Send the HTML snapshot to viewers. It opens in a browser and includes the selected dates, scope, assumptions, and weekly totals."
    : "Import sales and choose a report with available weeks before sharing.",
    report?.available_weeks ? button("html","Download viewer report","share","primary") + button("csv","Download weekly CSV","file")
      : link("data","Open Data & settings","database","primary"));
}
async function watchJob() {
  if (polling) return;
  polling = true;
  try {
    while (state.job?.state === "running") {
      const element = $(".form-status[role='status']");
      if (element) element.textContent = state.job.message;
      await new Promise((resolve) => setTimeout(resolve,550));
      absorb(await api("status"));
    }
    if (state.job?.state === "error") notification(state.job.message,true);
    else if (state.job?.state === "done") notification(state.job.message);
    await navigate();
  } catch (error) { notification(error.message,true); }
  finally { polling = false; }
}
async function runJob(operation, data, isFile = false) {
  try {
    absorb(await api(operation,data,isFile));
    render();
    await watchJob();
  } catch (failure) { notification(failure.message,true); }
}
function scopeFrom(form) {
  return {start:form.get("start"),end:form.get("end"),store:Number(form.get("store")) || null,department:Number(form.get("department")) || null};
}
function ensureForecastDates(value) {
  if (currentPage !== "forecast") pendingRange = value.start > ORIGIN ? value : forecastRange();
}
function activateEvent(id, updated = null) {
  local.previousEvent = {active:local.activeEvent || null,events:[...(local.events || [])]};
  if (updated) local.events = (local.events || []).filter((item) => item.id !== updated.id).concat(updated);
  local.activeEvent = id;
  local.editEvent = null;
  scenarioSuggestion = null;
  const item = event();
  if (item) {
    const same = scopeKey(item) === scopeKey();
    const overlaps = context.start <= item.end && context.end >= item.start;
    applyContext({store:item.store,department:item.department,...(same && overlaps ? {} : {start:item.start,end:item.end})});
  } else applyContext({});
}
function submitEvent(form) {
  const details = Object.fromEntries(form);
  if (details.start > details.end) {
    $("#event-error").textContent = "Choose an end date on or after the start.";
    return;
  }
  const id = local.editEvent?.id || crypto.randomUUID();
  const percent = details.type === "closure" ? -100 : details.percent === "" ? null : Number(details.percent);
  activateEvent(id,{id,...details,name:details.name.trim(),percent,store:context.store,department:context.department,
    revision:new Date().toISOString()});
}
async function submitQuestion(text) {
  const number = ++questionNumber;
  state.question = text;
  state.askError = "";
  const submit = $("#ask-form button[type=submit]");
  if (submit) submit.disabled = true;
  try {
    const proposed = await api("ask",{text, context:payload()});
    if (number !== questionNumber || currentPage !== "ask") return;
    state.answer = proposed;
    local.lastQuestion = text;
    local.questions = [text,...(local.questions || []).filter((question) => question !== text)].slice(0,6);
    if (proposed.context) {
      requestNumber++;
      const {start,end,store,department} = proposed.context;
      context = {start,end,store,department};
      state.data = proposed.report;
    }
    scenarioSuggestion = proposed.suggestion ?? null;
    saveLocal();
  } catch (error) {
    if (number !== questionNumber || currentPage !== "ask") return;
    state.askError = error.message;
    state.answer = null;
  }
  if (currentPage === "ask") render();
}
function csvReport(data) {
  const cell = (value) => {
    if (value == null) return '""';
    const safe = typeof value === "number" ? String(value) : String(value).replace(/^[=+@\-\t\r]/,"'$&");
    return '"' + safe.replaceAll('"','""') + '"';
  };
  const n = (cents) => cents == null ? null : cents / 100;
  const headings = ["dataset","run","origin","report_start","report_end","store","department","model","name","scenario_from",
    "scenario_to","assumed_change_pct","cost_method","report_estimated_cost_usd","report_estimated_profit_usd","week_end",
    "included_from","included_to","days","source","covered_series","weekly_usd","selected_base_usd","selected_scenario_usd","holiday"];
  const header = [data.dataset_id,data.run_id,data.origin,data.start,data.end,data.store,data.department,data.model,data.event?.name,
    data.event?.start,data.event?.end,data.event?.percent,data.costs.mode,n(data.costs.total),n(data.costs.profit)];
  const rows = data.weekly.map((row) => [...header,row.week,row.start,row.end,row.days,row.kind,row.coverage,n(row.weekly),n(row.base),n(row.scenario),row.holiday]);
  return [headings,...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
document.addEventListener("submit",(e) => {
  if (e.target.method === "dialog") return;
  const form = new FormData(e.target);
  e.preventDefault();
  if (e.target.id === "filters") {
    const next = scopeFrom(form);
    if (next.start > next.end) notification("Choose an end date on or after the start date.",true);
    else {
      if (currentPage === "ask") state.answer = null;
      applyContext(next);
    }
  }
  if (e.target.id === "import-form") {
    const file = form.get("source");
    if (file.size > 48 * 1024 * 1024) notification("Choose a ZIP or CSV smaller than 48 MB.",true);
    else if (file.size) {
      e.target.querySelector("button[type=submit]").disabled = true;
      runJob("import",file,true);
    }
  }
  if (e.target.id === "ask-form") submitQuestion(form.get("question").trim());
  if (e.target.id === "event-form") {
    if (!form.get("name").trim()) $("#event-error").textContent = "Enter an event name.";
    else submitEvent(form);
  }
  if (e.target.id === "cost-form") {
    local.costs ||= {};
    local.costs[scopeKey()] = {...Object.fromEntries(form),other:form.get("other") || 0,
      store:context.store,department:context.department,revision:new Date().toISOString()};
    notification("Cost assumptions saved for the selected scope.");
    applyContext({});
  }
});
document.addEventListener("change",(e) => {
  if (e.target.matches('#cost-form select[name="mode"]')) $("#cost-fields").outerHTML = costFields(e.target.value,cost() || {});
  if (e.target.matches('#event-form select[name="type"]')) {
    const percentage = $('#event-form input[name="percent"]');
    percentage.disabled = e.target.value === "closure";
  }
});
document.addEventListener("input",(e) => {
  if (e.target.matches('#ask-form input[name="question"]')) state.question = e.target.value;
});
document.addEventListener("click",async (e) => {
  const clicked = e.target.closest("[data-action],#export,#nav-toggle,a[href^='#']");
  if (!clicked) return;
  if (clicked.closest("#dialog") && clicked.matches("a[href^='#']")) $("#dialog").close();
  if (clicked.id === "export") shareDialog();
  if (clicked.id === "nav-toggle") clicked.setAttribute("aria-expanded",String($("#sidebar").classList.toggle("open")));
  const {action,id,field,value,weeks} = clicked.dataset;
  if (action === "preset") applyContext(forecastRange(Number(weeks)));
  if (action === "rank") applyContext({[field]:Number(value)});
  if (action === "example") submitQuestion(clicked.textContent.trim());
  if (action === "activate") activateEvent(id);
  if (action === "clear-event") activateEvent(null);
  if (action === "undo-event") {
    const previous = local.previousEvent;
    local.activeEvent = previous.active;
    local.events = previous.events;
    delete local.previousEvent;
    applyContext({});
  }
  if (action === "edit-event") {
    local.editEvent = local.events.find((item) => item.id === id);
    const item = local.editEvent;
    applyContext({store:item.store,department:item.department});
  }
  if (action === "cancel-edit") { local.editEvent = null; render(); }
  if (action === "clear-cost") { delete local.costs[scopeKey()]; applyContext({}); }
  if (action === "train") runJob("train",{});
  if (action === "evaluate") {
    if (state.evaluated) {
      state.evaluation = await api("evaluation");
      render();
    } else showDialog("Evaluate the sealed weeks?","This opens the ten weeks only for scoring the already-frozen forecast. The published scorecard can then be viewed in Forecast accuracy.",
      button("confirm-evaluate","Evaluate frozen predictions","target","primary"));
  }
  if (action === "confirm-evaluate") { $("#dialog").close(); runJob("evaluate",{}); }
  if (action === "manifest") download("dataset-manifest.json","application/json",JSON.stringify(state.manifest,null,2));
  if (action === "csv" && state.data) download(`sales-${state.data.start}-${state.data.end}.csv`,"text/csv",csvReport(state.data));
  if (action === "html" && state.data) download(`retail-report-${state.data.end}.html`,"text/html",shareHtml(state.data));
  if (clicked.matches('a[href="#forecast"]') && state.answer?.page === "forecast" && currentPage === "ask") ensureForecastDates(context);
});
window.addEventListener("hashchange",navigate);
document.querySelectorAll("[data-icon]").forEach((node) => { node.innerHTML = icon(node.dataset.icon); });
try {
  absorb(await api("status"));
  initialized = true;
  await navigate();
  if (state.job?.state === "running") watchJob();
} catch (error) {
  initialized = true;
  currentPage = page();
  render();
  notification(error.message,true);
}
