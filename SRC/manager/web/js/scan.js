// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — selection, the scan and meter cadences, density, follow and the queue badge.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

async function select(name) {
  state.selected = name;
  state.detailPod = null;
  $$(".card").forEach((card) => card.classList.toggle("selected", card.dataset.container === name));
  $("#detail").innerHTML = `<p class="empty">Inspecting ${escapeHTML(name)}…</p>`;
  try {
    renderDetail(await get(`/api/container/${encodeURIComponent(name)}`));
  } catch (err) {
    $("#detail").innerHTML = `<p class="empty t-hot">${escapeHTML(String(err.message || err))}</p>`;
  }
}

/* ---------------------------------------------------------------- cadences */
async function scan({ apps = true, quiet = false } = {}) {
  if (state.scanning) return;
  state.scanning = true;
  if (!quiet) $("#scan-state").textContent = "scanning…";
  try {
    renderGrid(await get(`/api/containers${apps ? "" : "?apps=0"}`));
    $("#scan-state").textContent = new Date().toLocaleTimeString();
    // The pane already open on a container is repainted with the grid, because
    // the two disagreeing is what the follow cadence exists for.
    if (state.detailPod) renderPodDetail(state.detailPod);
    if (state.selected && !state.busy) {
      get(`/api/container/${encodeURIComponent(state.selected)}?live=1`)
        .then(renderDetail).catch(() => {});
    }
    const webPagesEl = $("#web-pages");
    if (state.view === "ports" || (webPagesEl && !webPagesEl.hidden)) {
      loadWebPages();
    }
  } catch (err) {
    $("#scan-state").textContent = String(err.message || err);
  } finally {
    state.scanning = false;
  }
}

/* ARMED ON THE WALL CLOCK, NOT ON THE MOMENT THE SELECT CHANGED. Same
 * frequency either way; the alignment buys that a 15s scan lands on :00, :15,
 * :30 and :45 — the four tops of the pace clock — so the block of log a scan
 * produces is one colour. A free-running cadence straddles the quarter and
 * every scan comes out two colours, which reads as two events.
 * ONLY WHEN THE INTERVAL DIVIDES THE MINUTE: 25s does not, so it runs free. */
function armScan(seconds) {
  state.scanEvery = seconds;
  clearTimeout(state.scanPhase);
  clearInterval(state.scanTimer);
  state.scanPhase = null;
  state.scanTimer = null;
  // A HIDDEN TAB KEEPS ITS CADENCE AND DROPS ITS TIMER: every beat is four
  // scripts against every container on the server, for a grid nobody can see.
  // The choice survives in scanEvery and restTimers() re-arms it on the way back.
  if (!seconds || document.hidden) return;

  const run = () => { state.scanTimer = setInterval(() => scan({ quiet: true }), seconds * 1000); };
  if (60 % seconds) { run(); return; }

  // Epoch is on a minute boundary and Unix time has no leap seconds, so the
  // remainder is the distance to the next mark in every time zone.
  const step = seconds * 1000;
  state.scanPhase = setTimeout(() => { scan({ quiet: true }); run(); }, step - (Date.now() % step));
}

/* A TAB NOBODY IS LOOKING AT DOES NOT POLL. Measured on 2026-09-17
 * (PLAN-3319.01): the dashboard left open behind another tab still ran a full
 * scan every 15 s, meters every 5 s and the volume walk every minute, and the
 * server spent them on docker for a page that paints nothing. Hidden, the scan,
 * meter and volume timers are dropped — the SSE log stream stays open, because
 * it costs nothing until the server has something to say. Visible again, one
 * scan runs at once so the grid is not a quarter-minute stale, and each
 * cadence is re-armed from the choice it kept. A run in flight (follow) is
 * left alone: its 2 s beat ends with the run. */
function restTimers() {
  armScan(state.scanEvery);
  armMeters(Boolean(state.meters));
  volumeCadence(state.view === "volumes" && !document.hidden);
  if (!document.hidden && state.scanEvery) scan({ quiet: true });
}

/* HOW MUCH OF THE CARD TO DRAW, as a CLASS ON THE GRID rather than a branch in
 * cardHTML(): three shapes of card would put the density in the markup, so a
 * level change would mean a re-render — and re-rendering a grid whose meters
 * are 5s old redraws them as "—" until the next tick. The card is always
 * whole; manager.css hides what this level does not want.
 * REMEMBERED, unlike the ⏱ cadence, which resets to 15s every load because
 * leaving a fast poll armed costs the box something. Wrapped because a browser
 * with site data blocked THROWS on the property access. */
const DENSITIES = ["low", "med", "high"];

function applyDensity(level) {
  state.density = DENSITIES.includes(level) ? level : "high";
  $("#cards").className = `cards density-${state.density}`;
  try { localStorage.setItem("apk.manager.density", state.density); } catch { /* no store */ }
}

function savedDensity() {
  try { return localStorage.getItem("apk.manager.density"); } catch { return null; }
}

function armMeters(on) {
  state.meters = on;
  $("#live-resources").classList.toggle("on", on);
  $("#live-resources").textContent = on ? "📈 Live Resources (5s active)" : "📈 Live Resources (CPU / RAM)";
  clearInterval(state.meterTimer);
  state.meterTimer = on && !document.hidden
    ? setInterval(() => get("/api/resources").then(applyMeters).catch(() => {}), 5000)
    : null;
}

/* A DEPTH, NOT A FLAG. A stop pressed during a rebuild puts two runs in flight
 * from one tab and they finish in either order; a boolean meant whichever
 * returned FIRST re-enabled the whole bar while the other was still going. */
function follow(on) {
  state.busy = Math.max(0, (state.busy || 0) + (on ? 1 : -1));
  on = state.busy > 0;
  clearInterval(state.followTimer);
  // apps=0: apps.sh curls a supervisor in the middle of being restarted, and
  // waiting on it is what would make this cadence miss its beat.
  state.followTimer = on
    ? setInterval(() => scan({ apps: false, quiet: true }), 2000)
    : null;
  // NO BUTTON GOES DARK. The server QUEUES a verb that cannot run yet, so a
  // press during a rebuild is an order for afterwards, not a refusal — and
  // 📋 Command Queue shows it waiting and can take it back out.
  if (!on) scan();
}

/* ----------------------------------------------------------- command queue */
/* WHAT THE BENCH HAS BEEN TOLD TO DO AND HAS NOT DONE YET. The badge counts the
 * waiting orders; the dialog names the running one, every waiting one with
 * who gave it and a 🗑️ to take it back out, and the last few that finished.
 * A RUNNING order has no 🗑️ — stopping it is 🛑, which cancels work under way
 * and says so in its own dialog. */
function renderQueue(snapshot) {
  if (!snapshot) return;
  state.queue = snapshot;
  const waiting = snapshot.waiting || [];
  const count = $("#queue-count");
  if (count) {
    count.textContent = String(waiting.length);
    count.hidden = waiting.length === 0;
  }
  const body = $("#queue-body");
  if (!body || !$("#queue-dialog").open) return;
  const ago = (t) => (t ? behind(Math.max(0, Math.round(Date.now() / 1000 - t))) + " ago" : "");
  const row = (entry, extra = "") => `
    <div class="queue-row ${entry.state}">
      <div class="what">
        <b>#${entry.id} ${escapeHTML(entry.label)}</b>${entry.name ? ` — <code>${escapeHTML(entry.name)}</code>` : ""}
        <div class="who">ordered by ${escapeHTML(entry.ordered_by || "?")} · queued ${ago(entry.queued_at)}${entry.state !== "waiting" && entry.state !== "running" ? ` · ${entry.state}` : ""}</div>
        ${entry.closing ? `<div class="closing">${escapeHTML(entry.closing)}</div>` : ""}
      </div>${extra}
    </div>`;
  const running = snapshot.running;
  body.innerHTML = `
    <h4>Running now</h4>
    ${running ? row(running) : `<p class="queue-empty">Nothing — the bench is free.</p>`}
    <h4>Waiting (${waiting.length})</h4>
    ${waiting.length ? waiting.map((entry) => row(entry,
        `<button class="btn plain small" data-queue-cancel="${entry.id}" title="Take this order out of the line">🗑️</button>`)).join("")
      : `<p class="queue-empty">Nothing waiting. A verb pressed while another runs lands here and runs by itself when the bench is free.</p>`}
    <h4>Recent</h4>
    ${(snapshot.recent || []).length ? snapshot.recent.map((entry) => row(entry)).join("")
      : `<p class="queue-empty">Nothing has run since this manager started.</p>`}`;
}

/* ------------------------------------------------------------------- verbs */
/* WHICH BUTTON IS THE ONE THAT IS RUNNING. The server takes ONE action at a
 * time and queues the rest, and a bar of forty identical buttons does not say
 * which press is the one holding the bench.
 * On a build that takes minutes, "the page is busy" is indistinguishable from a
 * click that never landed.
 * THE MARK IS ON THE ELEMENT THAT WAS PRESSED, not on the verb: two rows
 * offering up-stack for two stacks are two different presses. */
function markRunning(button, on) {
  if (!button) return;
  button.classList.toggle("running", on);
}

