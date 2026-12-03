export const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => (
  {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[character]
));
const dollars = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2});
const compact = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:2});
const dateLong = new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const dateShort = new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
export const money = (value, exact = false) => Number.isFinite(value) ? (exact ? dollars : compact).format(value / 100) : "—";
export const fmtDate = (value, short = false) => value ? (short ? dateShort : dateLong).format(new Date(value + "T00:00:00Z")) : "—";
export const pct = (value, signed = false) => Number.isFinite(value) ? (signed && value > 0 ? "+" : "") + value.toFixed(1) + "%" : "—";

export function table(headings, rows) {
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="${escape(headings[0])} table"><table><thead><tr>${headings.map((heading) => `<th scope="col">${escape(heading)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

export function download(name, mime, contents) {
  const address = URL.createObjectURL(new Blob([contents],{type:mime + ";charset=utf-8"}));
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address),5000);
}

export function chart(canvas, rows) {
  const paint = canvas.getContext("2d");
  const tip = canvas.parentElement.querySelector(".plot-tip");
  const xPad = 68, endPad = 16, yPad = 18, foot = 32;
  let width = 0, height = 0, cursor = null;
  const visible = rows.filter((row) => Number.isFinite(row.base));
  if (!visible.length) return () => {};
  const values = visible.flatMap((row) => [row.base,row.scenario]);
  let low = Math.min(0,...values), high = Math.max(0,...values);
  if (high === low) high = low + 100;
  const pad = (high - low) * .075;
  high += pad;
  if (low < 0) low -= pad;
  const x = (i) => rows.length === 1 ? (xPad + width - endPad) / 2 : xPad + i / (rows.length - 1) * (width - xPad - endPad);
  const y = (value) => yPad + (high - value) / (high - low) * (height - yPad - foot);

  function plotLine(selector, color, dash) {
    paint.lineWidth = 2.2;
    paint.strokeStyle = color;
    paint.fillStyle = color;
    paint.setLineDash(dash);
    let prior = null;
    const points = [];
    rows.forEach((row,i) => {
      const value = selector(row);
      if (!Number.isFinite(value)) { prior = null; return; }
      const point = [x(i),y(value)];
      if (prior) {
        paint.beginPath();
        paint.moveTo(...prior);
        paint.lineTo(...point);
        paint.stroke();
      }
      points.push(point);
      prior = point;
    });
    paint.setLineDash([]);
    for (const point of points) {
      paint.beginPath();
      paint.arc(...point, rows.length > 60 ? 1.6 : 2.9,0,Math.PI * 2);
      paint.fill();
    }
  }

  function draw() {
    const dpi = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (width < 100 || !height) return;
    canvas.width = Math.round(width * dpi);
    canvas.height = Math.round(height * dpi);
    paint.scale(dpi,dpi);
    paint.clearRect(0,0,width,height);
    paint.font = '11px "Segoe UI", sans-serif';
    paint.textAlign = "right";
    paint.fillStyle = "#51617a";
    for (let i = 0; i <= 4; i += 1) {
      const value = low + i * (high - low) / 4;
      const pos = y(value);
      paint.strokeStyle = "#e2e9f5";
      paint.lineWidth = 1;
      paint.beginPath();
      paint.moveTo(xPad,pos);
      paint.lineTo(width-endPad,pos);
      paint.stroke();
      paint.fillText(money(value),xPad-9,pos+4);
    }
    const ticks = Math.max(1,Math.min(width < 410 ? 3 : 5,rows.length - 1));
    for (let i = 0; i <= ticks; i += 1) {
      const index = Math.round(i / ticks * (rows.length - 1));
      if (rows.length === 1 && i) break;
      paint.textAlign = i === 0 ? "left" : i === ticks ? "right" : "center";
      paint.fillText(fmtDate(rows[index].week,true),x(index),height-9);
    }
    const firstForecast = rows.findIndex((row) => row.kind.startsWith("Forecast"));
    if (firstForecast > 0) {
      const lineX = (x(firstForecast) + x(firstForecast - 1)) / 2;
      paint.beginPath();
      paint.strokeStyle = "#aebad5";
      paint.setLineDash([3,4]);
      paint.moveTo(lineX,yPad);
      paint.lineTo(lineX,height-foot);
      paint.stroke();
      paint.setLineDash([]);
    }
    plotLine((row) => row.kind.startsWith("Recorded") ? row.base : null,"#2753d4",[]);
    plotLine((row) => row.kind.startsWith("Forecast") ? row.base : null,"#a45d17",[5,4]);
    if (rows.some((row) => row.scenario !== row.base)) {
      plotLine((row) => row.kind.startsWith("Forecast") ? row.scenario : null,"#6747b7",[2,3]);
    }
    for (const [i,row] of rows.entries()) {
      if (row.holiday && Number.isFinite(row.base)) {
        paint.strokeStyle = "#70541d";
        paint.lineWidth = 1.2;
        paint.strokeRect(x(i)-4,y(row.base)-4,8,8);
      }
    }
    if (cursor != null) {
      paint.beginPath();
      paint.strokeStyle = "#6a7897";
      paint.lineWidth = 1;
      paint.moveTo(x(cursor),yPad);
      paint.lineTo(x(cursor),height-foot);
      paint.stroke();
    }
  }
  function display(index) {
    cursor = index;
    const row = rows[index];
    tip.hidden = false;
    tip.textContent = `${fmtDate(row.week)} · ${row.base == null ? "Unavailable" : row.kind + " " + money(row.base,true)}${row.holiday ? " · " + row.holiday : ""}${row.scenario !== row.base ? " · Scenario " + money(row.scenario,true) : ""}`;
    draw();
  }
  function hover(e) {
    const position = Math.round((e.offsetX-xPad) / Math.max(1,width-xPad-endPad) * (rows.length-1));
    display(Math.max(0,Math.min(rows.length-1,position)));
  }
  function hide() { cursor = null; tip.hidden = true; draw(); }
  function keys(e) {
    if (!["ArrowRight","ArrowLeft"].includes(e.key)) return;
    e.preventDefault();
    const next = (cursor ?? (e.key === "ArrowRight" ? -1 : rows.length)) + (e.key === "ArrowRight" ? 1 : -1);
    display(Math.max(0,Math.min(rows.length-1,next)));
  }
  canvas.addEventListener("pointermove",hover);
  canvas.addEventListener("pointerleave",hide);
  canvas.addEventListener("keydown",keys);
  canvas.addEventListener("blur",hide);
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  draw();
  return () => observer.disconnect();
}

export function shareHtml(data) {
  const scope = [data.store ? "Store " + data.store : "All covered stores",
    data.department ? "Department " + data.department : "All departments"].join(" · ");
  const dateRange = fmtDate(data.start) + " – " + fmtDate(data.end);
  const assumption = data.event
    ? data.event.name + " (" + data.event.start + " to " + data.event.end + ", " + (data.event.percent == null ? "effect unspecified" : pct(data.event.percent,true)) + ")"
    : "Base forecast";
  const inputs = data.cost_inputs;
  const costs = !inputs ? data.costs.reason : inputs.mode === "margin" ? "Assumed net margin " + pct(Number(inputs.margin))
    : `COGS ${pct(Number(inputs.cogs))}, variable expenses ${pct(Number(inputs.variable))}, fixed per week ${money(Number(inputs.fixed) * 100,true)}, other expenses ${money(Number(inputs.other) * 100,true)}`;
  const value = (text) => escape(text);
  const rows = data.weekly.map((row) => `<tr data-kind="${row.base == null ? "unavailable" : row.kind.split(" ")[0].toLowerCase()}">
      ${[fmtDate(row.week),row.start + " to " + row.end,row.days,row.base == null ? "Unavailable" : row.kind,row.coverage,
        money(row.base,true),money(row.scenario,true),row.holiday || ""].map((cell) => `<td>${value(cell)}</td>`).join("")}</tr>`).join("");
  const chartData = JSON.stringify(data.weekly).replaceAll("<","\\u003c");
  const rankings = Object.entries(data.contributors).map(([level,items]) => `<details><summary>Base sales by ${level === "stores" ? "store" : "department"}</summary>
    ${table(["ID","Base sales"],items.map(([id,sales]) => [id,money(sales,true)]))}</details>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Retail Forecast · Shared report</title>
    <style>body{font:16px/1.55 system-ui,sans-serif;margin:0;background:#f3f6fa;color:#16233d}header{background:#182c55;color:white;padding:28px;line-height:1.3}
    header div,main{max-width:1100px;margin:auto}h1,h2,p{margin:0 0 9px}main{padding:18px}.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px}
    section,article,details{padding:14px;background:white;border:1px solid #dee5f0;border-radius:10px;margin-bottom:12px}
    strong{font-size:1.26rem;display:block}small{font-size:.85rem}fieldset{border:0;padding:0;margin:0 0 9px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    button,select,input{font:inherit;padding:5px 8px;border:1px solid #9dabc4;border-radius:5px;color:#16233d;background:white}button,summary{cursor:pointer}
    .table-wrap{overflow:auto}table{border-collapse:collapse;width:100%;font-size:.88rem}td,th{padding:8px;border-bottom:1px solid #e5ebf4;text-align:left;white-space:nowrap}
    th{background:#ecf1fb}a{color:#1d4ec3}footer{font-size:.85rem;color:#405171}summary{font-weight:650}
    .plot{position:relative}.plot canvas{display:block;width:100%;height:245px}.plot-tip{position:absolute;right:5px;top:4px;padding:4px 8px;background:#edf2ff;font-size:.82rem}
    .legend{font-size:.86rem;color:#405171}.legend i{display:inline-block;width:18px;border-top:2px solid #2753d4;vertical-align:middle;margin:0 5px}.legend .forecast{border-top:2px dashed #a45d17}.legend .scenario{border-top:2px dotted #6747b7}
    @media print{body{background:white}header{background:white;color:#16233d;padding:0 20px}fieldset{display:none}.table-wrap{overflow:visible}td,th{white-space:normal}}
    </style></head><body><header><div><small>RETAIL FORECAST · VIEWER REPORT</small><h1>Weekly retail sales</h1><p>${value(dateRange)} · ${value(scope)}</p></div></header>
    <main><div class="summary"><article>Base sales<strong>${money(data.base,true)}</strong></article><article>Scenario sales<strong>${money(data.scenario,true)}</strong></article>
    <article>Estimated costs<strong>${money(data.costs.total,true)}</strong></article><article>Estimated profit / loss<strong>${money(data.costs.profit,true)}</strong></article></div>
    <section><h2>Report assumptions</h2><p>${value(assumption)} · ${value(costs)}</p><p>Forecast origin ${value(data.origin)} · Model ${value(data.model || "unavailable")} · ${data.available_weeks} of ${data.weekly.length} weeks available</p>
    ${data.comparison ? `<p>Base sales change ${pct(data.comparison.percent,true)} vs. ${value(fmtDate(data.comparison.start) + " – " + fmtDate(data.comparison.end))}.</p>` : ""}
    <p>Amounts in USD. The week is assumed to run Saturday through Friday. Partial weeks use an even allocation across days.</p></section>
    <section><h2>Sales trend</h2><div class="legend"><i></i> Recorded <i class="forecast"></i> Forecast ${data.event?.percent != null ? '<i class="scenario"></i> Scenario' : ""}</div>
    <div class="plot"><canvas id="trend" tabindex="0" aria-label="Weekly sales trend. Use the left and right keys to inspect points."></canvas><div class="plot-tip" role="status" hidden></div></div></section>
    <section><h2>Weekly breakdown</h2><fieldset><label>Show <select id="kind"><option value="">All weeks</option><option value="recorded">Recorded</option><option value="forecast">Forecast</option><option value="unavailable">Unavailable</option></select></label>
    <label>Search weeks <input type="search" id="search" placeholder="Date or holiday"></label><button type="button" id="print">Print report</button></fieldset><p aria-live="polite" id="count"></p>
    <div class="table-wrap" tabindex="0"><table><thead><tr>${["Week ending","Dates included","Days","Source","Covered series","Base sales","Scenario sales","Holiday"].map((label) => `<th scope="col">${label}</th>`).join("")}</tr></thead>
    <tbody id="rows">${rows}</tbody></table></div></section>${rankings}<footer>Dataset ${value(data.dataset_id)} · Run ${value(data.run_id || "unavailable")} · <a href="https://www.kaggle.com/competitions/walmart-recruiting-store-sales-forecasting/data">Kaggle source</a></footer></main>
    <script>const kind=document.getElementById("kind"),query=document.getElementById("search"),count=document.getElementById("count");function filter(){let visible=0;for(const row of document.querySelectorAll("#rows tr")){row.hidden=Boolean((kind.value&&row.dataset.kind!==kind.value)||!row.textContent.toLowerCase().includes(query.value.trim().toLowerCase()));if(!row.hidden)visible++}count.textContent=visible+" weeks shown"}kind.addEventListener("change",filter);query.addEventListener("input",filter);document.getElementById("print").addEventListener("click",()=>window.print());filter();
    const dollars = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}), compact = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact"});
    const dateLong = new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}), dateShort = new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
    const money = ${money.toString()}, fmtDate = ${fmtDate.toString()};
    ${chart.toString()}
    chart(document.getElementById("trend"),${chartData});</script>
    </body></html>`;
}
