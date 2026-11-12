// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the view switch, the sortable tables and the byte helpers.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------- the other two views
 * THREE READINGS OF ONE SNAPSHOT, AND ONLY THE CARDS ARE A GRID. Everything
 * below is drawn from state.snapshot and state.resources — no view fetches
 * anything of its own except the endpoint table, which is a join the docker
 * half cannot supply. Switching view HIDES #cards rather than emptying it, so
 * the meter cadence keeps writing into them and coming back is a toggle.
 * WHY EITHER EXISTS: a card grid answers "how is this container" forty times
 * and cannot be read for the two questions asked at a broken bench — WHO IS
 * EATING THE BOX (a comparison ACROSS cards, so it exists on none of them) and
 * WHAT IS ON 8080. */
const VIEWS = ["cards", "donuts", "ports", "volumes"];

function applyView(name) {
  state.view = VIEWS.includes(name) ? name : "cards";
  $("#cards").hidden  = state.view !== "cards";
  $("#donuts").hidden = state.view !== "donuts";
  $("#ports").hidden  = state.view !== "ports";
  $("#volumes").hidden = state.view !== "volumes";
  // The detail level is a property of a CARD. Left on screen over a donut it
  // is a control with nothing to control, and the first thing tried when the
  // ring looks wrong.
  $("#density").closest("label").hidden = state.view !== "cards";
  const podFilter = $("#pod-filter");
  if (podFilter) podFilter.hidden = state.view !== "cards" || !podFilter.children.length;
  try { localStorage.setItem("apk.manager.view", state.view); } catch { /* no store */ }
  renderViews();
  // THE SCROLL OFFSET BELONGS TO THE READING YOU LEFT. One scrollport holds all
  // three, so card forty and port row forty are the same number of pixels down
  // and nothing else would put the new reading at its own first row.
  rewindPane();
  // The docker half of the port table rides the scan cadence; the endpoint
  // half is endpoints.sh — docker port plus an inspect per container — and is
  // far too expensive to put on a cadence. Re-read on arrival instead.
  if (state.view === "ports") loadWebPages();
  // THE VOLUME READING IS NOT ON ANY CADENCE THIS PAGE ALREADY RUNS, and must
  // not be: volumes.sh walks the volume tree. It is fetched on arrival and
  // once a minute WHILE THE TAB IS OPEN — the series itself is sampled on the
  // server every five minutes whether anybody is looking or not, so leaving
  // this tab costs no history.
  volumeCadence(state.view === "volumes");
}

function savedView() {
  try { return localStorage.getItem("apk.manager.view"); } catch { return null; }
}

function renderViews() {
  if (state.view === "donuts") renderDonuts();
  if (state.view === "ports") renderPorts();
  if (state.view === "volumes") renderVolumes();
}

/* ------------------------------------------------------ reading the numbers
 * DOCKER PRINTS TWO UNIT TABLES IN ONE ROW AND THEY ARE NOT THE SAME TABLE:
 * MemUsage is binary (`12.5MiB / 7.66GiB`) and NetIO is decimal (`1.2MB`).
 * Both are read here, so both are in the map — a parser that knew only powers
 * of 1024 would report the network 5% low, which nobody catches by looking. */
const BYTE_UNITS = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12,
                     kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 };

function bytes(text) {
  const found = /([\d.]+)\s*([kmgt]?i?b)/i.exec(String(text ?? ""));
  const scale = found && BYTE_UNITS[found[2].toLowerCase()];
  return scale ? parseFloat(found[1]) * scale : 0;
}

/* ------------------------------------------------------------ sorting tables
 * EVERY TABLE ON THE PAGE SORTS, and no renderer has to ask for it: a click on
 * any <th> sorts that column, a second click reverses it, a third puts the
 * server's order back. THE ORDER OUTLIVES THE REDRAW — every table here is
 * rebuilt with innerHTML on the next scan, and a sort that snapped back every
 * few seconds would be a sort nobody could read. So the choice is kept by
 * table (its id, else its class) and re-applied whenever a table arrives.
 * A CELL MAY SAY WHAT IT SORTS BY with data-sort; otherwise its text is read —
 * a byte count as bytes (so 758 KiB sits below 7.40 MiB), a leading number as
 * a number, anything else as words, and numbers ahead of words ("nothing
 * attached" is not a count of zero). */
const tableSorts = new Map();

const tableKey = (table) => table.id || table.className || "table";

function cellValue(cell) {
  const text = cell ? (cell.dataset.sort ?? cell.textContent).trim() : "";
  if (/^-?[\d.]+\s*[kmgt]?i?b\b/i.test(text)) return bytes(text);
  const n = parseFloat(text);
  return Number.isFinite(n) && /^-?[\d.]/.test(text) ? n : text.toLowerCase();
}

function applyTableSort(table) {
  const sort = tableSorts.get(tableKey(table));
  const heads = table.tHead ? [...table.tHead.rows[0].cells] : [];
  heads.forEach((th, index) => {
    th.classList.add("sortable");
    th.dataset.dir = sort && sort.column === index ? sort.dir : "";
  });
  const body = table.tBodies[0];
  if (!body) return;
  if (!body.dataset.serverOrder) {
    [...body.rows].forEach((row, index) => { row.dataset.serverIndex = index; });
    body.dataset.serverOrder = "1";
  }
  const rows = [...body.rows];
  rows.sort(sort
    ? (first, second) => {
        const a = cellValue(first.cells[sort.column]);
        const b = cellValue(second.cells[sort.column]);
        const order = typeof a === typeof b
          ? (typeof a === "number" ? a - b : a.localeCompare(b, undefined, { numeric: true }))
          : (typeof a === "number" ? -1 : 1);
        return (sort.dir === "desc" ? -order : order)
          || first.dataset.serverIndex - second.dataset.serverIndex;
      }
    : (first, second) => first.dataset.serverIndex - second.dataset.serverIndex);
  rows.forEach((row) => body.appendChild(row));
}

function wireTableSorting() {
  document.addEventListener("click", (event) => {
    const th = event.target.closest("thead th");
    if (!th || event.target.closest("a, button, input, select")) return;
    const table = th.closest("table");
    const key = tableKey(table);
    const column = th.cellIndex;
    const was = tableSorts.get(key);
    // A NUMBER COLUMN OPENS LARGEST FIRST — the question asked of a size or a
    // CPU column is "what is the biggest" — and a word column opens A to Z.
    const firstRow = table.tBodies[0] && table.tBodies[0].rows[0];
    const opens = firstRow && typeof cellValue(firstRow.cells[column]) === "number" ? "desc" : "asc";
    const next = !was || was.column !== column ? opens
      : was.dir === opens ? (opens === "asc" ? "desc" : "asc") : null;
    if (next) tableSorts.set(key, { column, dir: next });
    else tableSorts.delete(key);
    applyTableSort(table);
  });
  // A redraw hands back a fresh <table> in the server's order; sort it before
  // it is painted. Only added tables are touched, so reordering rows (which is
  // itself a mutation) does not call back into a sort.
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        (node.tagName === "TABLE" ? [node] : node.querySelectorAll("table")).forEach(applyTableSort);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  $$("table").forEach(applyTableSort);
}

function humanBytes(value) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let n = Number(value) || 0, unit = 0;
  while (n >= 1024 && unit < units.length - 1) { n /= 1024; unit += 1; }
  return `${n < 10 ? n.toFixed(2) : n.toFixed(n < 100 ? 1 : 0)} ${units[unit]}`;
}

// "12.34%" -> 12.34, and "—" -> 0. A missing meter is a container docker stats
// did not report, which is a container using nothing, not a hole in the total.
const percent = (text) => {
  const n = parseFloat(String(text ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

