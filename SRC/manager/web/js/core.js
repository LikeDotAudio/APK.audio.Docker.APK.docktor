// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
/* 🧠 The thin half. Ask /api, draw what came back, send a verb when clicked.
 * OWNS rendering, the three cadences and the dialogues. It spells no port, no
 * container name, no docker verb and no state colour: verbs arrive from
 * /api/actions with their own labels and confirm text, addresses from
 * /api/endpoints, colours from /api/palette. */

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* THREE CADENCES, DIFFERENT WORK (below the first line of code on purpose —
 * the old check.sh prologue lane, retired in 2240c51e5, measured the comment
 * run a file OPENS with):
 *   · METERS  /api/resources on 5s while "Live Resources" is armed. Numbers
 *             into cards that already exist; it never creates one.
 *   · SCAN    /api/containers on the ⏱ interval. The whole grid.
 *   · FOLLOW  /api/containers?apps=0 on 2s, only while an action runs, and it
 *             overrides both — a grid titled LIVE may not be suspended by the
 *             one event that invalidates every card on it.
 * NONE OF THEM ACTS: every cadence is a GET, and the server refuses a script
 * that changes the bench over GET. */

const state = {
  palette: null,
  actions: { actions: {}, container_actions: {} },
  selected: null,
  // WHICH POD IS LASSOED. A different question from `selected`, which is a
  // CONTAINER — the pane on the right is about one container, the enclosure
  // about all of a pod's — and they are deliberately not linked: picking a card
  // to read must not move the pod verbs out from under the pointer.
  selectedStack: null,
  detail: null,
  meters: false,
  density: "high",
  view: "cards",
  // THE PAGE'S OWN AUTO-REMOUNT AND AUTO-REBUILD COUNTDOWNS, OFF UNLESS ASKED
  // FOR. Armed by default they remounted a whole stack every 30s behind a
  // container that exits for a reason no remount fixes, evicting its healthy
  // neighbours each time. The bands still draw, with their Now buttons.
  autoTimers: false,
  // PODS SOLOED in the card grid, by name. Empty means every pod shows. Survives
  // a repaint and a reload; a pod that no longer exists just stops matching.
  soloPods: new Set(),
  // THE LAST SNAPSHOT AND STATS SAMPLE, HELD RATHER THAN RE-ASKED FOR. The
  // donut and the port table are second readings of what the cadences already
  // fetched; re-fetching per switch would be a third cadence on the box.
  snapshot: null,
  resources: {},
  // WHAT THE BOX IS — cores and RAM — held rather than re-read, because it
  // arrives on whichever cadence answered last and the rings need it on both.
  // 0 means the server has not said; renderDonuts() then draws a different CPU
  // ring rather than guessing a denominator.
  hostCpus: 0,
  hostMemory: 0,
  endpoints: [],
  // THE VOLUMES TAB, AND THE ONLY READING ON THIS PAGE THAT KEEPS STATE OF ITS
  // OWN. `hidden` and `isolated` are what the legend does; they survive a
  // repaint because a series you switched off must not come back every minute.
  volumes: null,
  volumesError: "",
  volumesLoading: false,
  volumeHours: 24,
  volumeHidden: new Set(),
  volumeIsolated: null,
  // LOG BY DEFAULT, AND THE DEFAULT IS THE POINT: this graph puts a 4 KiB
  // volume and a 446 GiB filesystem on one axis, and drawn linearly the disk
  // line is the only thing with a shape — everything else is a flat rule along
  // the bottom, which is a picture of nothing. Linear is one click away and is
  // the right reading when the series are of a size with each other.
  volumeScale: "log",
  volumeTimer: null,
  scanEvery: 0,
  scanTimer: null,
  scanPhase: null,  // the one-shot that walks the scan onto a pace-clock mark
  autoRebuildTimer: null,
  autoRebuildSeconds: 30,
  autoRebuildKey: null,
  autoRebuildCancelled: true,
  autoRemountStoppedTimer: null,
  autoRemountStoppedSeconds: 30,
  autoRemountStoppedKey: null,
  autoRemountStoppedCancelled: true,
  autoRemountDarkTimer: null,
  autoRemountDarkSeconds: 30,
  autoRemountDarkKey: null,
  autoRemountDarkCancelled: true,
  meterTimer: null,
  followTimer: null,
  busy: 0,          // a DEPTH of runs in flight, not a flag -- see follow()
  scanning: false,
  // SCROLL THE READING BACK TO ITS FIRST ROW ON THE NEXT PAINT. Set by a verb,
  // consumed once by renderGrid(). The scrollport is #grid-body and every view
  // draws INSIDE it (overflow: visible), so a repaint does not rewind it the
  // way replacing the contents of a scroller would: pressing 💥 Free Every
  // Published Port while scrolled to 3211 left the refreshed table sitting at
  // 3211, and the rows the verb actually changed were above the fold.
  rewind: false,
};

/* --------------------------------------------------------------- transport */
/* WHERE /api IS, WORKED OUT RATHER THAN SPELLED. Every route is written the way
 * the manager server answers it and resolved against the directory this page
 * was served from. At an origin root that changes nothing; under a prefix
 * (APK:OS relays the manager at /manager/) it is the difference between
 * working and asking the OS for a route it has never heard of.
 * THE PREFIX IS NOT CONFIGURED AND MUST NOT BECOME CONFIGURABLE: it is read off
 * document.baseURI, so the page is correct wherever it is mounted. */
const ROOT = new URL(".", document.baseURI);
const at = (path) => new URL(String(path).replace(/^\//, ""), ROOT).href;

async function get(path) {
  const response = await fetch(at(path), { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText);
  return response.json();
}

/* A VERB CAN END THE SERVER THAT IS ANSWERING IT, and several are MEANT to:
 * `down` stops DockTor last, `panic` and `nuke --include-manager` take it, and
 * 🔪 Kill a Process is pointed at a pid by hand. A POST that never comes back
 * is therefore an ordinary ending, not a fault — but fetch() rejects with
 * `TypeError: Failed to fetch`, and with nothing catching it that surfaced as
 * an UNHANDLED REJECTION in the devtools console: a report naming manager.js
 * and a line number, which is the one thing a person cannot act on, on a page
 * that has a log pane built for saying exactly this.
 * SO THIS NEVER REJECTS. A request that did not arrive comes back shaped like
 * every other answer — ok:false and a sentence — with `unreachable` set, and
 * says so on the log ITSELF.
 * THE SAYING IS HERE AND NOT AT THE FOUR CALL SITES because this is the only
 * place that knows a request never landed, and because the server cannot write
 * that line: the thing that writes the log is the thing that went away. */
async function post(path, body) {
  let response;
  try {
    response = await fetch(at(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
  } catch (err) {
    const error = `⚠️ ${at(path)} did not answer — ${err.message || err}. `
                + `The manager is not there any more; if that verb was meant to `
                + `stop it, this is what that looks like. The page reconnects by `
                + `itself when it comes back.`;
    sayLocally(error);
    const note = $("#stream-state");
    if (note) note.textContent = "the manager stopped answering";
    return { ok: false, unreachable: true, error };
  }
  try {
    return await response.json();
  } catch {
    // An answer that is not JSON is still an answer, and the status is what it
    // said. Throwing here would put the same console trace back.
    return { ok: false, error: `${response.status} ${response.statusText}` };
  }
}

/* One line onto this tab's own log, written by the CLIENT. Everything else in
 * these panes came off the server's stream — which is why this exists: the
 * cases worth writing locally are the ones where that stream is gone.
 * `hot` because every one of them is; the record shape is the stream's, so
 * logRecord() paints it in the quarter-minute colour like any other line. */
function sayLocally(text) {
  logRecord({ seq: 0, at: Date.now() / 1000, kind: "line", text, tone: "hot" });
}

/* ------------------------------------------------------------------- tones */
function applyPalette(palette) {
  state.palette = palette;
  const root = document.documentElement.style;
  for (const [name, hex] of Object.entries(palette.tones)) {
    root.setProperty(name === "accent" ? "--accent" : `--tone-${name}`, hex);
  }
}

const appTone = (word) =>
  (state.palette && state.palette.app_state_tones[word]) || "unknown";

const appPulses = (word) =>
  !!(state.palette && state.palette.app_states_pulsing.includes(word));

/* Same rule, second vocabulary: live / retained / departed are topics.sh words
 * and palette.py owns what each looks like. */
const busTone = (word) =>
  (state.palette && state.palette.bus_state_tones[word]) || "unknown";

/* ------------------------------------------------------------------ the log
 * A BAR IS ONE LINE REDRAWN, NOT A NEW ONE. brief.LogBrief on the server sends
 * `bar` where it means overwrite and `bardone` where it means overwrite once
 * more and freeze. Holding the element is the whole trick. */
const logBox = $("#log");
const recoveryLogBox = $("#recovery-log");
const errorsLogBox = $("#errors-log");
let liveBar = null;
let execLineCount = 0;
let recoveryLineCount = 0;
let errorsLineCount = 0;

/* A BUILD STEP IS PROGRESS, NOT NEWS. BuildKit echoes the whole RUN command in
 * its step header, and brief.py renders a cached or finished step as `⚡ <step>`
 * or `✅ <step>` — so a test gate whose command SAYS `FAILED ... exit 1` for the
 * case it guards landed in the Errors lane on every green build (EMBER 11/13 and
 * 13/13). A step that really fails arrives as `❌ ERROR`, or with tone "hot". */
function isBuildProgressLine(text) {
  return /^(#\d+\s+)?\[[^\]]*\b\d+\s*\/\s*\d+\]\s/.test(text)
      || /[█░]/.test(text)
      || (/^[⚡✅] /.test(text) && !/📡|🚀|WATCHDOG|REMOUNT|REBUILD|EVICT|PANIC|SOS/i.test(text));
}

function isRecoveryLine(text, tone) {
  if (tone === "hot") return true;
  if (isBuildProgressLine(text)) return false;
  return /WATCHDOG|REMOUNT|REBUILD|CRASH|FAILED|ERROR|EVICT|PANIC|SOS|STATUS_PUBLISH_FAILED|CHAT_PUBLISH_FAILED|STACK_NEEDS_REBUILD|PORT_EVICT_CONTAINER|Vigilant|Remount|Rebuild/i.test(text)
         || text.includes("🛑") || text.includes("💥") || text.includes("⚡") || text.includes("⚠️") || text.includes("⛔") || text.includes("🚨");
}

function isErrorLine(text, tone) {
  if (tone === "hot") return true;
  if (isBuildProgressLine(text)) return false;
  // AN EVICTION IS AN ORDER BEING OBEYED, NOT A FAULT. Its 💥 put every stop
  // free-ports.sh made into Errors as "⚠️ ERROR"; the Recovery lane carries it.
  // PORT_EVICT_FAILED is the one that is an error, and FAIL still catches it.
  if (/PORT_EVICT_(CONTAINER|PROCESS)|received command from/.test(text)) return false;
  return /FAIL|ERROR|Errno|Exception|Fatal|Crash|Refused|Panic|SOS/i.test(text)
         || text.includes("❌") || text.includes("⚠️") || text.includes("💥") || text.includes("🛑");
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

