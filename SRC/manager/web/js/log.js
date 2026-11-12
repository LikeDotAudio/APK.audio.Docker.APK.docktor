// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the execution log, its event stream and the pace dial.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

function logRecord(record) {
  const execCountEl = $("#exec-count");
  const recoveryCountEl = $("#recovery-count");
  const errorsCountEl = $("#errors-count");

  if (record.kind === "clear") {
    logBox.textContent = "";
    if (recoveryLogBox) recoveryLogBox.textContent = "";
    if (errorsLogBox) errorsLogBox.textContent = "";
    liveBar = null;
    execLineCount = 0;
    recoveryLineCount = 0;
    errorsLineCount = 0;
    if (execCountEl) execCountEl.textContent = "0 lines";
    if (recoveryCountEl) recoveryCountEl.textContent = "0 events";
    if (errorsCountEl) errorsCountEl.textContent = "0 errors";
    return;
  }

  const pinnedExec = logBox.scrollTop + logBox.clientHeight >= logBox.scrollHeight - 24;
  const pinnedRec = recoveryLogBox ? (recoveryLogBox.scrollTop + recoveryLogBox.clientHeight >= recoveryLogBox.scrollHeight - 24) : false;
  const pinnedErr = errorsLogBox ? (errorsLogBox.scrollTop + errorsLogBox.clientHeight >= errorsLogBox.scrollHeight - 24) : false;

  if (record.kind === "bar" || record.kind === "bardone") {
    if (!liveBar) {
      liveBar = document.createElement("span");
      liveBar.className = `l q${paceQuarter(record.at)}`;
      logBox.append(liveBar);
    }
    liveBar.textContent = record.text;
    if (record.kind === "bardone") liveBar = null;
  } else {
    liveBar = null;
    const line = document.createElement("span");
    line.className = `l q${paceQuarter(record.at)}${record.tone === "hot" ? " err" : ""}`;
    line.textContent = record.text;
    logBox.append(line);
    execLineCount++;
    if (execCountEl) execCountEl.textContent = `${execLineCount} lines`;

    // Duplicate recovery, crash, and watchdog events to Swimlane 2
    if (recoveryLogBox && isRecoveryLine(record.text, record.tone)) {
      const recLine = document.createElement("span");
      let category = "🚨 EVENT";
      if (/WATCHDOG/i.test(record.text)) category = "🛡️ WATCHDOG";
      else if (/REMOUNT|up-stack/i.test(record.text)) category = "🔄 REMOUNT";
      else if (/REBUILD|build/i.test(record.text)) category = "🧱 REBUILD";
      else if (/EVICT|PORT/i.test(record.text)) category = "💥 EVICTION";
      else if (/PANIC|SOS/i.test(record.text)) category = "🛑 PANIC/SOS";
      else if (/FAIL|ERROR|Errno/i.test(record.text) || record.tone === "hot") category = "⚠️ CRASH/ERR";

      recLine.className = `l q${paceQuarter(record.at)}${record.tone === "hot" ? " err" : ""}`;
      recLine.innerHTML = `<span class="rec-tag">${category}</span> ${escapeHtml(record.text)}`;
      recoveryLogBox.append(recLine);
      recoveryLineCount++;
      if (recoveryCountEl) recoveryCountEl.textContent = `${recoveryLineCount} events`;
    }

    // Duplicate errors, exceptions, and failures to Swimlane 3
    if (errorsLogBox && isErrorLine(record.text, record.tone)) {
      const errLine = document.createElement("span");
      let category = "⚠️ ERROR";
      if (/PANIC|SOS/i.test(record.text)) category = "🛑 PANIC/SOS";
      else if (/EVICT/i.test(record.text)) category = "💥 EVICTION";
      else if (/CRASH/i.test(record.text)) category = "💥 CRASH";
      else if (/FAIL|Errno/i.test(record.text)) category = "❌ FAILURE";

      errLine.className = `l q${paceQuarter(record.at)} err`;
      errLine.innerHTML = `<span class="rec-tag" style="background:rgba(239,83,80,0.25);color:#ff8a80;border-color:rgba(239,83,80,0.5);">${category}</span> ${escapeHtml(record.text)}`;
      errorsLogBox.append(errLine);
      errorsLineCount++;
      if (errorsCountEl) errorsCountEl.textContent = `${errorsLineCount} errors`;
    }
  }

  if (pinnedExec) logBox.scrollTop = logBox.scrollHeight;
  if (pinnedRec && recoveryLogBox) recoveryLogBox.scrollTop = recoveryLogBox.scrollHeight;
  if (pinnedErr && errorsLogBox) errorsLogBox.scrollTop = errorsLogBox.scrollHeight;
}

function openStream() {
  const source = new EventSource(at("/api/stream"));
  const note = $("#stream-state");
  source.onopen = () => { note.textContent = "live"; };
  source.onmessage = (event) => {
    const record = JSON.parse(event.data);
    // THE QUEUE IS STATE, NOT A LINE: pushed on every change and never kept in
    // the log ring, so it repaints the badge and never lands in a swimlane.
    if (record.kind === "queue") return renderQueue(record.payload);
    logRecord(record);
  };
  // EventSource reconnects on its own; saying so is the difference between a
  // quiet bench and a manager nobody noticed had gone deaf.
  source.onerror = () => { note.textContent = "reconnecting…"; };
}

/* --------------------------------------------------------------- pace clock
 * A SWIM PACE CLOCK, AND THE LOG READS OFF IT. Four hands fifteen seconds apart
 * on a 60-at-the-top dial; the one at the top is the colour every log line
 * takes as it arrives, so the ink says which quarter of the minute each block
 * of output landed in.
 * SYNCHRONISED TO THE WALL CLOCK, which a CSS animation is not: an
 * unsynchronised dial has red at the top at an arbitrary moment and the log
 * colour would mean nothing outside one tab. A negative animation-delay of each
 * offset PLUS the seconds already elapsed puts red on top at :00 in every tab,
 * and makes the log colour a pure function of the second of the minute.
 * NO TIMER: phase is set once here and once when the tab returns to the front
 * (a backgrounded tab may have had its animations throttled). */
const LANES = [
  // `top` is the second of the minute at which this hand is at 60, which makes
  // it both the hand phase and the quarter it owns. One table, both jobs.
  { colour: "orange", top:  0 },
  { colour: "yellow", top: 15 },
  { colour: "green",  top: 30 },
  { colour: "blue",   top: 45 },
];

/* THE QUARTER A LINE BELONGS TO IS THE SERVER `at`, NOT THE MOMENT THIS TAB
 * DREW IT. Every record carries the epoch second it was written and the ring
 * replays its backlog to every tab, so a browser-clock colour would paint four
 * hundred lines of history in one colour and two tabs would disagree about the
 * same line. Epoch is on a minute boundary, so the remainder is the seconds. */
const paceQuarter = (at = Date.now() / 1000) => Math.floor((at % 60) / 15);

/* 120 ticks and 12 numerals, drawn rather than typed: a mark per second and a
 * shorter one per half-second is the density that makes a hand between two
 * marks readable at a glance instead of countable. */
function buildPaceDial() {
  const svgNS = "http://www.w3.org/2000/svg";
  const ticks = $("#pace-ticks");
  const numbers = $("#pace-numbers");
  if (!ticks || !numbers) return;

  for (let i = 0; i < 120; i++) {
    const major = i % 10 === 0;   // every five seconds, where a numeral is
    const full  = i % 2 === 0;    // a whole second
    const tick = document.createElementNS(svgNS, "line");
    tick.setAttribute("class", major ? "tick major" : "tick");
    tick.setAttribute("y1", "-235");
    tick.setAttribute("y2", major ? "-205" : full ? "-220" : "-228");
    tick.setAttribute("stroke-width", major ? "5" : full ? "2" : "1");
    tick.setAttribute("transform", `rotate(${i * 3})`);
    ticks.append(tick);
  }

  for (let n = 5; n <= 60; n += 5) {
    // -90° so that 60 lands at the top rather than at three o clock.
    const angle = (n * 6 - 90) * (Math.PI / 180);
    const label = document.createElementNS(svgNS, "text");
    label.setAttribute("class", "num");
    label.setAttribute("x", String(250 + 165 * Math.cos(angle)));
    label.setAttribute("y", String(250 + 165 * Math.sin(angle)));
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("dominant-baseline", "central");
    label.textContent = String(n);
    numbers.append(label);
  }
}

function syncPaceClock() {
  const now = new Date();
  const intoMinute = now.getSeconds() + now.getMilliseconds() / 1000;
  for (const lane of LANES) {
    const hand = $(`.pace .sweep.${lane.colour}`);
    // (60 - top) % 60 is how far round the dial this hand already is when the
    // minute turns over — the offset it needs to reach 60 at `top`.
    if (hand) hand.style.animationDelay = `-${((60 - lane.top) % 60) + intoMinute}s`;
  }
  const minute = $("#pace-minute-hand");
  if (minute) minute.style.animationDelay = `-${now.getMinutes() * 60 + intoMinute}s`;
}

