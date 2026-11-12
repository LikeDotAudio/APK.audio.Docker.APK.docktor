// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the auto-timer toggle and the stale-images band.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* WHAT THE GRID DRAWS WRONG. The band above covers the container that is not
 * there; this covers the one that IS there and is lying. A stale image runs,
 * answers its health check, moves its meters and draws a green card while the
 * code inside it was replaced hours ago. The card carries the verdict too, and
 * this band stays anyway: a fact on one tile among forty has to be FOUND. The
 * band is the count and the newest file; the card is where the finding lands.
 * SUPPRESSED MID-ACTION for the reason the driven dark rows are: a rebuild in
 * flight makes this change under the reader, and a warning that fires on the
 * happy path is learnt as noise. */
/* ⏱ THE OPT-IN, a toggle in the ⚡ Rebuild & Remount menu. Remembered per
 * browser. Turning it off stops any countdown already running; turning it on
 * arms them on the next paint from the snapshot already in hand. */
function setAutoTimers(on) {
  state.autoTimers = !!on;
  try { localStorage.setItem("apk.manager.autoTimers", on ? "1" : "0"); } catch { /* no store */ }
  for (const k of ["autoRemountStopped", "autoRemountDark", "autoRebuild"]) {
    clearInterval(state[`${k}Timer`]);
    state[`${k}Timer`] = null;
    state[`${k}Cancelled`] = !on;
    state[`${k}Seconds`] = 30;
  }
  const toggle = $("#auto-timers");
  if (toggle) toggle.textContent = `⏱ Auto-Remount / Auto-Rebuild countdowns: ${on ? "ON" : "OFF"}`;
  if (state.snapshot) {
    renderBenchHealth(state.snapshot);
    renderDarkStacks(state.snapshot);
    renderStaleImages(state.snapshot);
  }
}

function renderStaleImages(snapshot) {
  const host = $("#stale-images");
  const stale = snapshot.action_running ? [] : (snapshot.stale_services || []);
  // Only rows a rebuild from this page may touch arm the countdown; a stale
  // manager alone is shown in the band below but schedules nothing.
  const rebuildable = stale.filter((row) => !row.self);
  if (stale.length && !rebuildable.length && state.autoRebuildTimer) {
    clearInterval(state.autoRebuildTimer);
    state.autoRebuildTimer = null;
  }

  // COUNTDOWNS OFF, NO BANNER. A "Scheduled … PAUSED" band for a schedule
  // nobody turned on is a red warning about a choice already made; the stale
  // verdict still lands on each card and in the detail pane.
  if (!stale.length || !state.autoTimers) {
    if (state.autoRebuildTimer) {
      clearInterval(state.autoRebuildTimer);
      state.autoRebuildTimer = null;
    }
    state.autoRebuildKey = null;
    state.autoRebuildCancelled = !state.autoTimers;
    state.autoRebuildSeconds = 30;
    host.hidden = true;
    host.innerHTML = "";
    return;
  }

  host.hidden = false;

  const currentKey = stale.map((r) => r.container || r.service || r.image).sort().join(",");
  if (state.autoRebuildKey !== currentKey) {
    state.autoRebuildKey = currentKey;
    state.autoRebuildSeconds = 30;
    state.autoRebuildCancelled = !state.autoTimers;
    if (state.autoRebuildTimer) {
      clearInterval(state.autoRebuildTimer);
      state.autoRebuildTimer = null;
    }
  }

  if (!state.autoRebuildTimer && !state.autoRebuildCancelled && !snapshot.action_running
      && rebuildable.length) {
    const staleNames = rebuildable.map((row) => row.container || row.service).filter(Boolean);
    const announceKey = staleNames.join(",");
    if (state.lastAnnouncedStale !== announceKey) {
      state.lastAnnouncedStale = announceKey;
      post("/api/chat", { message: `⚡ Vigilant Auto-Rebuild scheduled (${state.autoRebuildSeconds}s countdown). Detected ${stale.length} stale container${stale.length > 1 ? "s" : ""}: ${staleNames.join(", ")}` });
    }

    state.autoRebuildTimer = setInterval(async () => {
      if (snapshot.action_running || state.autoRebuildCancelled) {
        clearInterval(state.autoRebuildTimer);
        state.autoRebuildTimer = null;
        return;
      }
      state.autoRebuildSeconds -= 1;
      const countEl = $("#stale-timer-count");
      if (countEl) {
        countEl.textContent = `${state.autoRebuildSeconds}`;
      }
      if (state.autoRebuildSeconds <= 0) {
        clearInterval(state.autoRebuildTimer);
        state.autoRebuildTimer = null;

        // NEVER THE MANAGER ITSELF: rebuilding DockTor from inside DockTor kills
      // this server halfway. rebuild.sh refuses it too; this keeps the
      // countdown from asking every 30 seconds. Rebuild it from a host terminal.
      const targets = stale.filter((row) => !row.self)
                           .map((row) => row.container || row.service).filter(Boolean);
        const decisionMsg = `🤖 DockTor Decision: Auto-rebuild countdown expired. Executing TARGETED hot-swap rebuild for ${targets.length} stale container${targets.length > 1 ? "s" : ""}: ${targets.join(", ")} (preserving the rest of the bench).`;
        await post("/api/chat", { message: decisionMsg });

        for (const containerName of targets) {
          try {
            await post("/api/action/rebuild", { container: containerName,
              origin: "the Vigilant Auto-Rebuild countdown (stale containers) in the DockTor web UI" });
            await post("/api/chat", { message: `✅ Targeted rebuild completed for ${containerName}.` });
          } catch (err) {
            await post("/api/chat", { message: `❌ Targeted rebuild failed for ${containerName}: ${err.message || err}` });
          }
        }
      }
    }, 1000);
  }

  host.innerHTML = `
    <div class="dark-stack stale auto-rebuild-banner" style="background: rgba(239, 68, 68, 0.15); border: 1px solid #ef4444; margin: 0; padding: 14px 18px; border-radius: 8px;">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 15px; flex-wrap: wrap;">
        <div>
          <h3 style="margin: 0; font-size: 1.15em; color: #f87171; display: flex; align-items: center; gap: 8px;">
            <span>⚡ Vigilant Auto-Rebuild Scheduled</span>
            ${!state.autoRebuildCancelled ? `
              <span style="background: #ef4444; color: #fff; padding: 2px 8px; border-radius: 12px; font-size: 0.85em; font-weight: bold;">
                <span id="stale-timer-count">${state.autoRebuildSeconds}</span>s countdown
              </span>
            ` : `
              <span style="background: #6b7280; color: #fff; padding: 2px 8px; border-radius: 12px; font-size: 0.85em; font-weight: bold;">
                PAUSED
              </span>
            `}
          </h3>
          <p style="margin: 4px 0 0 0; font-size: 0.9em; opacity: 0.95;">
            ${!state.autoRebuildCancelled ? 
              `DockTor detected <b>${stale.length} stale container${stale.length > 1 ? "s" : ""}</b> running older code. Targeted rebuild &amp; hot-swap will execute when timer expires.` :
              `${state.autoTimers ? "Automatic rebuild has been paused by user." : "Auto countdowns are off (⚡ Rebuild &amp; Remount menu)."} Click <b>Rebuild Now</b> to execute rebuild.`
            }
          </p>
        </div>
        <div style="display: flex; gap: 8px;">
          <button id="stale-rebuild-now" class="btn small violet" style="white-space: nowrap;">⚡ Rebuild Now</button>
          ${!state.autoRebuildCancelled ? `
            <button id="stale-cancel-timer" class="btn small dark" style="white-space: nowrap;">⏸ Cancel Countdown</button>
          ` : `
            ${state.autoTimers ? `<button id="stale-resume-timer" class="btn small dark" style="white-space: nowrap;">▶ Resume Countdown</button>` : ""}
          `}
        </div>
      </div>
    </div>`;

  const nowBtn = $("#stale-rebuild-now", host);
  if (nowBtn) {
    nowBtn.onclick = async () => {
      if (state.autoRebuildTimer) {
        clearInterval(state.autoRebuildTimer);
        state.autoRebuildTimer = null;
      }
      state.autoRebuildCancelled = true;
      // NEVER THE MANAGER ITSELF: rebuilding DockTor from inside DockTor kills
      // this server halfway. rebuild.sh refuses it too; this keeps the
      // countdown from asking every 30 seconds. Rebuild it from a host terminal.
      const targets = stale.filter((row) => !row.self)
                           .map((row) => row.container || row.service).filter(Boolean);
      await post("/api/chat", { message: `⚡ Rebuild Now clicked by user. Executing TARGETED hot-swap rebuild for ${targets.length} stale container${targets.length > 1 ? "s" : ""}: ${targets.join(", ")}.` });

      for (const containerName of targets) {
        try {
          await post("/api/action/rebuild", { container: containerName,
            origin: "the Rebuild Now button (stale containers) in the DockTor web UI" });
          await post("/api/chat", { message: `✅ Targeted rebuild completed for ${containerName}.` });
        } catch (err) {
          await post("/api/chat", { message: `❌ Targeted rebuild failed for ${containerName}: ${err.message || err}` });
        }
      }
    };
  }

  const cancelBtn = $("#stale-cancel-timer", host);
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      if (state.autoRebuildTimer) {
        clearInterval(state.autoRebuildTimer);
        state.autoRebuildTimer = null;
      }
      state.autoRebuildCancelled = true;
      post("/api/chat", { message: "⏸ Auto-rebuild countdown paused by user." });
      renderStaleImages(snapshot);
    };
  }

  const resumeBtn = $("#stale-resume-timer", host);
  if (resumeBtn) {
    resumeBtn.onclick = () => {
      state.autoRebuildCancelled = false;
      state.autoRebuildSeconds = 30;
      post("/api/chat", { message: "▶ Auto-rebuild countdown resumed by user (30s)." });
      renderStaleImages(snapshot);
    };
  }

  if (state.actions) {
    $$("[data-cverb]", host).forEach((button) => {
      const row = state.actions.container_actions[button.dataset.cverb];
      button.textContent = row ? row.label : button.dataset.cverb;
      button.onclick = () => runContainerAction(button.dataset.cverb,
                                                button.dataset.container, button);
    });
  }
}

