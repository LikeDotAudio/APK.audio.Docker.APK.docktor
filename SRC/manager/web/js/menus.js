// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the cost meter, the menus, the verb labels and the web-page wall.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------------------- boot */
function escapeHTML(text) {
  return String(text ?? "").replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]));
}
function escapeAttr(text) {
  return escapeHTML(text).replace(/"/g, "&quot;");
}

/* 💲 THE COST METER. The server keeps the ledger (readers.sample_cost, every
 * 30s, in /storage), so this only reads it and sets the price. CPU-minutes are
 * the charge; container up-minutes are shown beside them so an idle-but-running
 * bench is visible too. */
function money(value, currency) {
  const v = Number(value) || 0;
  const digits = v !== 0 && Math.abs(v) < 1 ? 4 : 2;
  return `${currency || "$"}${v.toFixed(digits)}`;
}

function minutesText(minutes) {
  const m = Number(minutes) || 0;
  return m >= 120 ? `${(m / 60).toFixed(1)} h` : `${m.toFixed(1)} min`;
}

function renderCost(meter) {
  state.cost = meter;
  const el = $("#sys-cost-num");
  if (!el || !meter) return;
  const since = meter.since ? new Date(meter.since * 1000).toLocaleString([], {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  el.textContent = meter.price_per_cpu_minute > 0
    ? `${money(meter.cost, meter.currency)} · ${minutesText(meter.cpu_minutes)} CPU`
    : `${minutesText(meter.cpu_minutes)} CPU · set a price`;
  $("#pill-cost").title = `CPU cost since ${since}: ${minutesText(meter.cpu_minutes)} of CPU, `
    + `${minutesText(meter.up_minutes)} of container up-time, at `
    + `${money(meter.price_per_cpu_minute, meter.currency)}/CPU-minute. Click to change.`;
  const lines = $("#cost-lines");
  if (lines) {
    const top = Object.entries(meter.containers || {})
      .sort((a, b) => b[1].cpu_minutes - a[1].cpu_minutes).slice(0, 5)
      .map(([name, row]) => `${escapeHTML(name)} — ${minutesText(row.cpu_minutes)} · ${money(row.cost, meter.currency)}`);
    lines.innerHTML = `<b>${money(meter.cost, meter.currency)}</b> since ${escapeHTML(since)} ·
      ${minutesText(meter.cpu_minutes)} CPU · ${minutesText(meter.up_minutes)} up<br>
      ${top.length ? `Top: ${top.join("<br>")}` : "No CPU counted yet — the first reading is a baseline."}`;
  }
}

function wireCost() {
  const panel = $("#cost-panel");
  const open = () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden && state.cost) {
      $("#cost-price").value = state.cost.price_per_cpu_minute || "";
      $("#cost-currency").textContent = state.cost.currency || "$";
      $("#cost-price").focus();
    }
  };
  $("#pill-cost").onclick = open;
  $("#pill-cost").onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } };
  $("#cost-close").onclick = () => { panel.hidden = true; };
  $("#cost-save").onclick = async () => {
    const value = $("#cost-price").value;
    if (value === "" || Number(value) < 0) return;
    renderCost(await post("/api/cost", { price_per_cpu_minute: Number(value) }));
  };
  $("#cost-price").onkeydown = (event) => { if (event.key === "Enter") $("#cost-save").click(); };
  $("#cost-reset").onclick = async () => {
    if (!confirm("Zero the cost meter and start counting from now? The price is kept.")) return;
    renderCost(await post("/api/cost", { reset: true }));
  };
  const refresh = () => get("/api/cost").then(renderCost).catch(() => {});
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 30000);
}

function wireMenus() {
  wireCost();
  let savedAuto = null;
  try { savedAuto = localStorage.getItem("apk.manager.autoTimers"); } catch { /* no store */ }
  setAutoTimers(savedAuto === "1");
  $("#auto-timers").onclick = () => setAutoTimers(!state.autoTimers);
  $$("[data-menu]").forEach((menu) => {
    const opener = $("[data-menu-open]", menu);
    const items = $(".menu-items", menu);
    opener.onclick = (event) => {
      event.stopPropagation();
      const wasOpen = !items.hidden;
      $$(".menu-items").forEach((other) => { other.hidden = true; });
      items.hidden = wasOpen;
      if (!wasOpen && items.id === "web-pages") {
        loadWebPages();
      }
    };
    items.onclick = () => { items.hidden = true; };
  });
  document.addEventListener("click", () => $$(".menu-items").forEach((m) => { m.hidden = true; }));
}

function labelVerbs() {
  // EVERY BUTTON WORDS COME FROM THE SERVER. A label typed here would be a
  // second name for a verb whose first name is in api.ACTIONS.
  $$("[data-action]").forEach((button) => {
    const row = state.actions.actions[button.dataset.action];
    button.textContent = row ? row.label : button.dataset.action;
    button.onclick = () => runAction(button.dataset.action, button);
  });
  // THE SAME NAMING, ONE RUNG DOWN. A stack verb is drawn only by the bands and
  // carries the stack it is about on the element, so the label is still the
  // server and the argument is the row.
  $$("[data-saction]").forEach((button) => {
    const row = state.actions.stack_actions?.[button.dataset.saction];
    button.textContent = row ? row.label : button.dataset.saction;
    button.onclick = () => runStackAction(button.dataset.saction,
                                          button.dataset.stack, button);
  });
}

/* ONE CLICK IS GRANTED ONE WINDOW, AND THIS MENU HAS SEVEN PAGES IN IT.
 * `open all` was live.forEach((e) => window.open(e.uri)), so a browser opened
 * the first live page and filed the rest under "Pop-ups blocked": a launcher
 * that looks broken while it is being obeyed. Two changes, neither of which
 * asks anybody to allow pop-ups:
 *   · ONE PAGE IS A LINK, NOT A SCRIPT. <a target="_blank"> is a navigation the
 *     person made, so it is never blocked — and with no feature string, a TAB.
 *   · EVERY PAGE IS ONE WINDOW. `open all` opens a single wall and draws one
 *     iframe per live endpoint into it, spending the one window a click gets.
 * A tile that stays blank is a page refusing to be framed (X-Frame-Options, or
 * frame-ancestors), which is the server ruling — so every tile carries its own
 * address as a link out and the wall says so in its header. */
function openWebPageWall(live) {
  const wall = window.open("", "_blank");
  if (!wall) return; /* even the one window was refused; there is nothing to draw into */

  /* The wall is written into about:blank and inherits no stylesheet, so the
   * furniture greys are handed over by value. The tones stay behind: nothing
   * here reports a state, and palette.py rule is that a colour meaning a
   * condition has one home. */
  const css = getComputedStyle(document.documentElement);
  const tone = (name, fallback) => (css.getPropertyValue(name) || "").trim() || fallback;

  const tiles = live.map((e) => {
    const name = e.title ? `${e.title} — ${e.label}` : e.label;
    return `
      <section class="tile">
        <header>
          <span class="who">🌐 ${escapeHTML(name)}</span>
          <a href="${escapeAttr(e.uri)}" target="_blank" rel="noreferrer">${escapeHTML(e.uri)} ↗</a>
        </header>
        <iframe src="${escapeAttr(e.uri)}" title="${escapeAttr(name)}" loading="lazy"></iframe>
      </section>`;
  }).join("");

  wall.document.write(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>🚀 ${live.length} live page(s) — APK.audio</title>
<style>
  :root {
    --ground: ${tone("--ground", "#101014")}; --panel: ${tone("--panel", "#16161c")};
    --edge: ${tone("--edge", "#2a2a33")}; --ink: ${tone("--ink", "#e0e0e0")};
    --dim: ${tone("--dim", "#8b93a1")};
    --sans: system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--ground); color: var(--ink); font: 500 12px/1.4 var(--sans); }
  .bar { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap;
         padding: 10px 14px; border-bottom: 1px solid var(--edge); background: var(--panel); }
  .bar strong { font-size: 13px; }
  .bar span { color: var(--dim); font-size: 11px; }
  .wall { display: grid; gap: 10px; padding: 10px;
          grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); }
  .tile { display: flex; flex-direction: column; min-height: 46vh;
          border: 1px solid var(--edge); border-radius: 6px; overflow: hidden; background: var(--panel); }
  .tile header { display: flex; gap: 10px; justify-content: space-between; align-items: baseline;
                 padding: 6px 9px; border-bottom: 1px solid var(--edge); }
  .tile .who { font-weight: 600; }
  .tile a { color: var(--dim); text-decoration: none; font-size: 11px; white-space: nowrap; }
  .tile a:hover { color: var(--ink); text-decoration: underline; }
  .tile iframe { flex: 1; width: 100%; border: 0; background: #fff; }
</style></head>
<body>
  <div class="bar">
    <strong>🚀 ${live.length} live page(s)</strong>
    <span>one window, one frame each · a blank tile is a page that refuses to be framed — its address beside it opens in a tab</span>
  </div>
  <div class="wall">${tiles}</div>
</body></html>`);
  wall.document.close();
  wall.focus();
}

// endpoints.sh is docker port plus an inspect PER CONTAINER, and both surfaces
// that want it can ask at once. One in flight at a time; the second caller gets
// the first answer, which is the same answer a second run would take seconds
// to produce.
async function loadWebPages() {
  if (state.endpointsLoading) return state.endpointsLoading;
  const run = loadWebPagesOnce();
  state.endpointsLoading = run;
  try { return await run; } finally { state.endpointsLoading = null; }
}

async function loadWebPagesOnce() {
  const host = $("#web-pages");
  try {
    const { endpoints } = await get("/api/endpoints");
    // ONE FETCH, TWO SURFACES: this menu wants the browsable rows, the port
    // table wants every row including the `copy` ones a broker answers on.
    state.endpoints = endpoints;
    if (state.view === "ports") renderPorts();
    const browsable = endpoints.filter((e) => e.kind === "open");
    const live = browsable.filter((e) => e.state === "up");
    host.innerHTML =
      `<button data-open-all>🚀 Open all ${live.length} live page(s) in one window</button><div class="sep"></div>` +
      browsable.map((e) => {
        const name = e.title ? `${e.title} — ${e.label}` : e.label;
        // A `down` endpoint is listed, not opened: opening it produces a
        // browser error page that reads as a broken site rather than as a
        // stopped container.
        return e.state === "up"
          ? `<a href="${escapeAttr(e.uri)}" target="_blank" rel="noreferrer">🌐 ${escapeHTML(name)} — ${escapeHTML(e.uri)}</a>`
          : `<div class="note">⏸️ ${escapeHTML(name)} is ${escapeHTML(e.state)} — ${escapeHTML(e.uri)}</div>`;
      }).join("");
    const all = $("[data-open-all]", host);
    if (all) all.onclick = () => openWebPageWall(live);
  } catch (err) {
    host.innerHTML = `<div class="note">endpoints.sh returned nothing — is docker running?</div>`;
  }
}

