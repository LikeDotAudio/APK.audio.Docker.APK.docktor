// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the dialogues (ask, askAll, sheet) and the container card.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------------------ dialogs */
/* ONE DIALOG ELEMENT, REUSED, WHICH IS WHY EVERY FIELD IS RESET ON THE WAY IN.
 * `verify` is a word that must be TYPED before the go button arms — the third
 * ask of ☢️ NUKE EVERYTHING, where the risk is not a misread sentence but a
 * hand already in the rhythm of clicking "Do it".
 * returnValue IS SET TO "no" BEFORE EVERY OPEN. Escape closes a <dialog>
 * without touching returnValue, so the string left behind by the last press is
 * still there — a person who pressed "Do it" once and then dismissed a later
 * dialog with Escape would have been answering yes. */
function ask(title, body, { verify = null, prompt = null } = {}) {
  return new Promise((resolve) => {
    const dialog = $("#ask");
    const input = $("#ask-verify");
    const yes = $("#ask-yes");
    const box = $("#ask-prompt-input");
    $("#ask-title").textContent = title;
    $("#ask-body").textContent = body;
    $("#ask-verify-word").textContent = verify || "";
    $("#ask-verify-wrap").hidden = !verify;
    // THE VALUE BOX, RESET ON THE WAY IN like every other field in this one
    // reused dialog — a pid left over from the last kill is the worst possible
    // default for the next one.
    $("#ask-prompt-wrap").hidden = !prompt;
    $("#ask-prompt-label").textContent = prompt ? (prompt.label || "Value") : "";
    $("#ask-prompt-hint").textContent = prompt ? (prompt.hint || "") : "";
    box.value = "";
    box.placeholder = prompt ? (prompt.placeholder || "") : "";
    input.value = "";
    // The button SAYS the word it is waiting for, so the dimmed state reads as
    // "not yet" rather than as a broken dialog.
    yes.textContent = verify ? `☢️ ${verify}` : "Do it";
    // ARMED BY WHICHEVER GUARD THE ROW CARRIES: the typed word, the value
    // matching its pattern, or neither. A prompt whose box is empty is not a
    // question that has been answered, so the button waits.
    const armed = () => {
      if (verify && input.value.trim().toUpperCase() !== verify) return false;
      if (prompt) {
        const value = box.value.trim();
        if (!value) return false;
        if (prompt.pattern && !new RegExp(prompt.pattern).test(value)) return false;
      }
      return true;
    };
    yes.disabled = !armed();
    input.oninput = verify ? () => { yes.disabled = !armed(); } : null;
    box.oninput = prompt ? () => { yes.disabled = !armed(); } : null;
    // ENTER DOES NOTHING HERE, AND THAT IS THE POINT. The form is
    // method="dialog", so a bare Enter submits its FIRST button — Cancel —
    // and somebody who typed the word and pressed Enter would be told nothing
    // and see the dialog vanish. Neither answer is right for a keystroke that
    // was aimed at a text field: the armed button is the only way through.
    input.onkeydown = (event) => { if (event.key === "Enter") event.preventDefault(); };
    box.onkeydown = input.onkeydown;
    dialog.returnValue = "no";
    dialog.onclose = () => {
      input.oninput = null;
      input.onkeydown = null;
      box.oninput = null;
      box.onkeydown = null;
      // THE ANSWER IS THE VALUE WHEN THERE IS ONE, and `false` either way on a
      // refusal — every caller tests it for truthiness, and an empty string
      // from a dismissed dialog must not read as a yes.
      const said = dialog.returnValue === "yes";
      resolve(prompt ? (said ? { value: box.value.trim() } : false) : said);
    };
    dialog.showModal();
    if (prompt) box.focus();
    else if (verify) input.focus();
  });
}

/* ASK EVERY QUESTION THE SERVER ATTACHED TO THIS VERB, IN ORDER. A `no` or an
 * Escape at any of them is the end of it — nothing is sent.
 * WHY MORE THAN ONE ASK IS NOT JUST A LOUDER ONE: the three nuke dialogs are
 * three different facts (the containers, then the DATA, then the minutes it
 * costs to come back), and a person who would stop at the second is not
 * protected by a longer first. The count is drawn in the title so the dialogs
 * are not mistaken for one that failed to close. */
async function askAll(row) {
  const confirms = row.confirms?.length ? row.confirms
                 : (row.confirm ? [row.confirm] : []);
  // A ROW THAT ASKS FOR A VALUE AND HAS NOTHING TO CONFIRM STILL HAS TO ASK:
  // without this the dialog would never open and the verb would run with no
  // value at all.
  if (!confirms.length && row.prompt) confirms.push(row.label);
  let answer = true;
  for (let step = 0; step < confirms.length; step += 1) {
    const last = step === confirms.length - 1;
    const title = confirms.length > 1
      ? `${row.label} — ask ${step + 1} of ${confirms.length}`
      : row.label;
    // The typed word and the value box guard the LAST ask only: asking for
    // either three times teaches the hand to fill it in, which is the opposite
    // of the point.
    const said = await ask(title, confirms[step], {
      verify: last ? row.verify : null,
      prompt: last ? row.prompt : null,
    });
    if (!said) return false;
    if (said && said.value !== undefined) answer = said;
  }
  return answer;
}

function sheet(title, text, { filter = false } = {}) {
  const dialog = $("#sheet");
  $("#sheet-title").textContent = title;
  $("#sheet-body").value = text;
  $("#sheet-filter-wrap").hidden = !filter;
  $("#sheet-errors-only").checked = false;
  dialog.showModal();
}

/* ------------------------------------------------------------------- cards */
function meter(value, tone, label) {
  return `<div class="meter"><b class="t-${tone}">${value ?? "—"}</b><span>${label}</span></div>`;
}

/* HOW FAR BEHIND, IN WORDS, AND ONE COPY OF IT. The payload carries seconds
 * because that is what a subscriber can compare; a person wants "3.2h". Two
 * surfaces render this, on the same thresholds staleness.sh human() uses. */
function behind(s) {
  return s < 90 ? `${s}s`
    : s < 5400 ? `${Math.round(s / 60)}m`
    : s < 172800 ? `${(s / 3600).toFixed(1)}h`
    : `${(s / 86400).toFixed(1)} days`;
}

function cardHTML(container) {
  const r = container.resources || {};
  const dot = `<span class="dot t-${container.tone}${container.pulse ? " pulse" : ""}">●</span>`;

  // ON THE CARD, because that is where a person is looking when they decide
  // whether to trust what they see: every other field about a stale container
  // is green and correct, so the one fact that contradicts them rides here.
  // ONLY "yes" DRAWS: a missing `staleness` means NOT ASKED (the fast cadence
  // skips the reader), `unbuilt` is the dark band news one step earlier, and
  // `unknown` is the reader declining — violet for either would put a colour
  // meaning "we do not know" on the grid, which is what grey already means.
  const verdict = container.staleness;
  const isStale = !!verdict && verdict.stale === "yes";
  // NOT A TONE SWAP: container.tone still answers "how is this container
  // doing" and a stale one is usually fine. Violet is a second, separate line,
  // and the border says which card to look at from across the room.
  const staleRow = isStale ? `
      <div class="stale-row t-stale" title="${escapeAttr(verdict.newest || "")}">⚡ stale ·
        ${behind(verdict.behind || 0)} behind${verdict.newest
          ? ` · <span class="stale-newest">${escapeHTML(verdict.newest)}</span>` : ""}</div>
      <div class="stale-fix"><button class="btn small violet"
             data-rebuild="${escapeAttr(container.name)}"
             title="Rebuild this image from the tree and swap this container. The old one keeps running until the build succeeds, and nothing else on the bench is touched."></button></div>` : "";
  const kill = container.dead
    ? `<button class="kill" data-remove="${escapeAttr(container.name)}" title="Remove this stopped container">✕</button>`
    : "";

  const lines = [];
  if (container.published.length) {
    lines.push(...container.published.slice(0, 4).map((p) => `🔌 ${p}`));
    if (container.published.length > 4) lines.push(`   +${container.published.length - 4} more mapping(s)`);
  } else if (container.network_mode !== "host") {
    lines.push("🔌 no published ports");
  }
  if (container.image) lines.push(`📦 ${container.image}`);

  const repo = container.repo;
  if (repo && repo.name && repo.path) {
    lines.push(`🐙 repo: ${repo.name} (${repo.path})`);
  }

  // NOT an idle container: a host-networked container has no veth, so docker
  // stats has nothing to count and prints 0B / 0B forever. Said on the meter,
  // or that zero reads as a node that stopped talking.
  // THE STATE EMOJI AND ITS SENTENCE ARE TWO SPANS, which is what lets the
  // folded card keep the first and drop the second: at `low` density the
  // stylesheet keeps the emoji at twice the type size and hides the words, so
  // nothing here changes per density.
  const netCaption = container.network_mode === "host"
    ? "🏠 host networking, no veth to count"
    : "🔀 RX / TX";

  const apps = container.apps.length ? `
    <div class="apps">
      <div class="apps-head">APPS · ${container.apps.filter((a) => a.state === "running").length}/${container.apps.length} running</div>
      ${container.apps.slice(0, 8).map((app) => {
        const tone = appTone(app.state);
        return `<div class="app">
          <span class="t-${tone}${appPulses(app.state) ? " pulse" : ""}">●</span>
          <span class="app-name">${escapeHTML(app.app)}</span>
          <span class="app-state t-${tone}">${escapeHTML(app.state)}</span>
        </div>`;
      }).join("")}
      ${container.apps.length > 8 ? `<div class="app"><span class="app-name">…and ${container.apps.length - 8} more</span></div>` : ""}
    </div>` : "";

  const hueStyle = container.groupHue ? ` style="--group: ${escapeAttr(container.groupHue)}"` : "";
  const groupTag = container.groupLabel ? `<span class="group-pill"${hueStyle}>${escapeHTML(container.groupLabel)}</span>` : "";

  return `
    <article class="card${container.ours ? " ours" : ""}${isStale ? " stale" : ""}${container.tone === "ok" || container.tone === "live" ? " up" : ""}${state.selected === container.name ? " selected" : ""}"${hueStyle}
             data-container="${escapeAttr(container.name)}">
      ${kill}
      <div class="head">${dot}<span class="name" title="${escapeAttr(container.name)}"
        >${container.role} ${escapeHTML(container.leaf || container.name)}</span></div>
      <div class="status t-${container.tone}"><span class="status-emoji">${container.emoji}</span> <span
        class="status-text">${escapeHTML(container.status || "unknown")}</span></div>
      <div class="card-num-badges">
        <span class="num-badge cpu-badge">💻 ${escapeHTML(r.cpu_percent || "0%")}</span>
        <span class="num-badge ram-badge">🧠 ${escapeHTML(r.memory ? r.memory.split("/")[0].trim() : "—")}</span>
        ${r.block_io ? `<span class="num-badge disk-badge">💾 ${escapeHTML(r.block_io)}</span>` : ""}
      </div>
      ${staleRow}
      <div class="meters">
        ${meter(r.cpu_percent, container.tone, "CPU")}
        ${meter(r.memory_percent, container.tone, "MEM")}
      </div>
      <div class="net">${escapeHTML(r.memory || "—")} <small>${escapeHTML(r.net_io || "")}</small></div>
      <div class="net"><small>${netCaption}</small></div>
      <div class="detail-lines${container.published.length ? "" : " unreachable"}">${escapeHTML(lines.join("\n"))}</div>
      ${apps}
    </article>`;
}

