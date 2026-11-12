// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the dark-stacks band and the per-pod issue rows.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* WHAT THE GRID CANNOT DRAW. Every card is a container that exists, so a stack
 * whose containers were all removed has no card — and on a page made of cards
 * an absence and a thing that was never here are the same picture.
 * THE TWO KINDS ARE NOT THE SAME NEWS, which is why `restorable` is on the
 * wire: a dark stack this tool DRIVES is a remount that did not take, so the
 * row carries the button; one it does not drive is down until a person runs the
 * command, so the row carries the command.
 * AND THE BUTTON IS SCOPED TO ITS ROW. It used to be `up` — the whole bench —
 * under a heading naming ONE stack, and on the row this band draws most often
 * it rebuilt every stack EXCEPT that one, because for_each_stack does not drive
 * the manager compose file. */
function renderDarkStacks(snapshot) {
  const host = $("#dark-stacks");
  const dark = snapshot.dark_stacks || [];
  const stranded = dark.filter((row) => !row.restorable);
  const driven = snapshot.action_running ? [] : dark.filter((row) => row.restorable);
  const servedBy = snapshot.manager || {};
  // BY THE COMPOSE FILE, NOT THE NAME: the stack was "DockTor", then
  // "APK:docktor" and "Docktor" once the pods moved, and a name test matched
  // neither — so a terminal manager's own stack counted down to an `up` forever.
  const selfHeld = servedBy.containerised === false &&
        driven.some((row) => row.manager);

  if (!dark.length) {
    if (state.autoRemountDarkTimer) {
      clearInterval(state.autoRemountDarkTimer);
      state.autoRemountDarkTimer = null;
    }
    state.autoRemountDarkKey = null;
    state.autoRemountDarkCancelled = !state.autoTimers;
    state.autoRemountDarkSeconds = 30;
    host.hidden = true;
    host.innerHTML = "";
    return;
  }

  host.hidden = false;

  if (driven.length && !selfHeld && !snapshot.watchdog) {
    const currentKey = driven.map((r) => r.stack).sort().join(",");
    if (state.autoRemountDarkKey !== currentKey) {
      state.autoRemountDarkKey = currentKey;
      state.autoRemountDarkSeconds = 30;
      state.autoRemountDarkCancelled = !state.autoTimers;
      if (state.autoRemountDarkTimer) {
        clearInterval(state.autoRemountDarkTimer);
        state.autoRemountDarkTimer = null;
      }
    }

    if (!state.autoRemountDarkTimer && !state.autoRemountDarkCancelled && !snapshot.action_running) {
      state.autoRemountDarkTimer = setInterval(() => {
        if (snapshot.action_running || state.autoRemountDarkCancelled) {
          clearInterval(state.autoRemountDarkTimer);
          state.autoRemountDarkTimer = null;
          return;
        }
        state.autoRemountDarkSeconds -= 1;
        const countEl = $("#dark-timer-count");
        if (countEl) {
          countEl.textContent = `${state.autoRemountDarkSeconds}`;
        }
        if (state.autoRemountDarkSeconds <= 0) {
          clearInterval(state.autoRemountDarkTimer);
          state.autoRemountDarkTimer = null;
          const btn = $("#dark-remount-now");
          remountStacks(driven, btn,
                        "the Vigilant Auto-Remount countdown (empty stacks) in the DockTor web UI");
        }
      }, 1000);
    }
  } else {
    if (state.autoRemountDarkTimer) {
      clearInterval(state.autoRemountDarkTimer);
      state.autoRemountDarkTimer = null;
    }
  }

  // THE ROWS THEMSELVES ARE DRAWN IN THEIR POD'S LASSO (darkRowHTML); this band
  // keeps only what is about the whole bench — the countdown and the self-held
  // warning. `stranded` rows have no countdown, so they draw nothing up here.
  host.innerHTML = [
    driven.length ? `
      ${snapshot.watchdog ? `
      <p class="dark-lead">🛡️ <b>The server watchdog remounts these.</b> It checks every 30s
         and brings up each empty stack alone, so this page does not count down to a
         whole-bench <code>up</code> of its own. <b>Remount Now</b> is still here if you want it sooner.</p>
      <p><button id="dark-remount-now" class="btn small accent" style="white-space: nowrap;">🚀 Remount Now</button></p>
      ` : !state.autoTimers ? "" : `
      <div class="dark-stack auto-remount-dark-banner" style="background: rgba(245, 158, 11, 0.15); border: 1px solid #f59e0b; margin-bottom: 15px; padding: 14px 18px; border-radius: 8px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 15px; flex-wrap: wrap;">
          <div>
            <h3 style="margin: 0; font-size: 1.15em; color: #fbbf24; display: flex; align-items: center; gap: 8px;">
              <span>🚀 Vigilant Auto-Remount Scheduled</span>
              ${!state.autoRemountDarkCancelled ? `
                <span style="background: #f59e0b; color: #000; padding: 2px 8px; border-radius: 12px; font-size: 0.85em; font-weight: bold;">
                  <span id="dark-timer-count">${state.autoRemountDarkSeconds}</span>s countdown
                </span>
              ` : `
                <span style="background: #6b7280; color: #fff; padding: 2px 8px; border-radius: 12px; font-size: 0.85em; font-weight: bold;">
                  PAUSED
                </span>
              `}
            </h3>
            <p style="margin: 4px 0 0 0; font-size: 0.9em; opacity: 0.95;">
              ${!state.autoRemountDarkCancelled ? 
                `DockTor detected <b>${driven.length} empty stack${driven.length > 1 ? "s" : ""}</b>. Automatic remount will execute when timer expires.` :
                `${state.autoTimers ? "Automatic remount has been paused by user." : "Auto countdowns are off (⚡ Rebuild &amp; Remount menu)."} Click <b>Remount Now</b> to execute remount.`
              }
            </p>
          </div>
          <div style="display: flex; gap: 8px;">
            <button id="dark-remount-now" class="btn small accent" style="white-space: nowrap;">🚀 Remount Now</button>
            ${!state.autoRemountDarkCancelled ? `
              <button id="dark-cancel-timer" class="btn small dark" style="white-space: nowrap;">⏸ Cancel Countdown</button>
            ` : `
              ${state.autoTimers ? `<button id="dark-resume-timer" class="btn small dark" style="white-space: nowrap;">▶ Resume Countdown</button>` : ""}
            `}
          </div>
        </div>
      </div>
      `}
      ${selfHeld ? `
        <p class="dark-lead self-held">🪞 <b>And this page is why.</b> You are reading it from a
           DockTor started at a terminal — pid ${escapeHTML(String(servedBy.pid))} on
           ${escapeHTML(String(servedBy.hostname))} — not from the container. It holds
           127.0.0.1:8765 on the host's network stack, so <b>DockTor cannot bind and no
           remount will ever win that port.</b> Remount anyway if the image is missing — the
           container waits for the port rather than exiting — then Ctrl+C that process, or run
           this, and it takes the socket within five seconds. <b>This tab goes dark when you
           do; reload it and the container is serving.</b></p>
        <code class="self-held-cmd">kill ${escapeHTML(String(servedBy.pid))}</code>` : ""}` : "",
  ].join("");
  host.hidden = !host.innerHTML.trim();

  const darkNowBtn = $("#dark-remount-now", host);
  if (darkNowBtn) {
    darkNowBtn.onclick = () => {
      if (state.autoRemountDarkTimer) {
        clearInterval(state.autoRemountDarkTimer);
        state.autoRemountDarkTimer = null;
      }
      state.autoRemountDarkCancelled = true;
      remountStacks(driven, darkNowBtn,
                    "the Remount Now button (empty stacks) in the DockTor web UI");
    };
  }

  const darkCancelBtn = $("#dark-cancel-timer", host);
  if (darkCancelBtn) {
    darkCancelBtn.onclick = () => {
      if (state.autoRemountDarkTimer) {
        clearInterval(state.autoRemountDarkTimer);
        state.autoRemountDarkTimer = null;
      }
      state.autoRemountDarkCancelled = true;
      renderDarkStacks(snapshot);
    };
  }

  const darkResumeBtn = $("#dark-resume-timer", host);
  if (darkResumeBtn) {
    darkResumeBtn.onclick = () => {
      state.autoRemountDarkCancelled = false;
      state.autoRemountDarkSeconds = 30;
      renderDarkStacks(snapshot);
    };
  }

  if (state.actions) labelVerbs();
}

/* THE PER-POD ROWS, drawn INSIDE the pod's lasso next to its cards rather than
 * in a band above the whole grid: the fix is a pod verb, and it belongs where
 * the pod is. The bands above keep only the bench-wide countdowns. */
function darkRowHTML(row) {
  const target = row.compose_file || row.stack;
  return `
    <div class="dark-stack${row.restorable ? " driven" : ""}">
      <h3>${row.restorable ? "⚠" : "🚧"} ${escapeHTML(row.stack)}
          <small>${row.declared} declared, none present</small></h3>
      <p class="absent">${escapeHTML(row.absent.join("  ·  "))}</p>
      <p class="dark-fix"><button class="btn small accent" data-saction="up-stack"
             data-stack="${escapeAttr(target)}"></button>
           <span>builds the image if it is missing and brings up
           <b>${escapeHTML(row.stack)}</b> — that stack alone, none of the others.</span></p>
    </div>`;
}

function stoppedRowHTML(row) {
  const target = row.compose_file || row.stack;
  return `
    <div class="dark-stack driven">
      <h3>🛑 ${escapeHTML(row.container)} <small>exited and was not restarted</small></h3>
      <p class="dark-fix"><button class="btn small accent" data-saction="up-stack"
           data-stack="${escapeAttr(target)}"></button>
         <span>brings <b>${escapeHTML(row.stack)}</b> back up and nothing else;
         the per-container Restart does just this one.</span></p>
    </div>`;
}

function staleRowHTML(row) {
  return `
    <div class="dark-stack stale">
      <h3>⚡ ${escapeHTML(row.container || row.service)}
          <small>image built before its code changed</small></h3>
      <p class="absent">image <code>${escapeHTML(row.image || row.service)}</code> —
         built <b>${behind(row.behind)}</b> before this file was last changed:</p>
      <p class="newest"><code>${escapeHTML(row.newest || "—")}</code></p>
      ${row.container ? `
        <p class="dark-fix"><button class="btn small violet" data-cverb="rebuild"
             data-container="${escapeAttr(row.container)}"></button></p>` : ""}
    </div>`;
}

/* WHICH POD A ROW BELONGS TO: the card of the same container first, then the
 * group whose compose directory is the row's stack. A row that matches neither
 * gets a lasso of its own, named by its stack — a pod with no cards. */
function podIssues(snapshot) {
  const groups = snapshot.groups || [];
  const byContainer = new Map();
  groups.forEach((g) => g.containers.forEach((c) => byContainer.set(c.name, g.label)));
  const byStack = new Map();
  groups.forEach((g) => { if (g.stack && !byStack.has(g.stack)) byStack.set(g.stack, g.label); });
  const issues = new Map();   // label -> [html]
  const add = (row, html) => {
    const label = byContainer.get(row.container) || byStack.get(row.stack) || row.stack;
    if (!issues.has(label)) issues.set(label, []);
    issues.get(label).push(html);
  };
  (snapshot.dark_stacks || []).forEach((row) => {
    if (row.restorable && snapshot.action_running) return;
    add(row, darkRowHTML(row));
  });
  if (!snapshot.action_running) {
    (snapshot.stopped_containers || []).forEach((row) => add(row, stoppedRowHTML(row)));
    (snapshot.stale_services || []).forEach((row) => add(row, staleRowHTML(row)));
  }
  return issues;
}

