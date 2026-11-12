// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the bench-health band.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* WHAT NO CARD IS ABOUT. The two bands below are about containers — one
 * missing, one lying. This one is about the BOX, and about the container that
 * is still here and stopped, because those had nowhere to go.
 * On 2026-09-09 the root filesystem filled and nothing here said so: every
 * writer failed in the same minute, MariaDB crash-looped, three NetBox
 * containers exited 1 and were down for hours. The stack was not dark, so the
 * band below drew nothing and the disk was never on this page at all.
 * IT IS HIDDEN ON A HEALTHY BENCH, AND THAT IS THE POINT: a meter always drawn
 * is a meter nobody reads; a band that appears is an event. The threshold is
 * the SERVER (readers.DISK_WARNING_PERCENT) and arrives as `level`. */
function renderBenchHealth(snapshot) {
  const host = $("#bench-health");
  const disk = (snapshot.host && snapshot.host.disk) || {};
  const stopped = snapshot.action_running ? [] : (snapshot.stopped_containers || []);
  const diskBad = disk.level === "warning" || disk.level === "critical";

  if (!diskBad && !stopped.length) {
    if (state.autoRemountStoppedTimer) {
      clearInterval(state.autoRemountStoppedTimer);
      state.autoRemountStoppedTimer = null;
    }
    state.autoRemountStoppedKey = null;
    state.autoRemountStoppedCancelled = !state.autoTimers;
    state.autoRemountStoppedSeconds = 30;
    host.hidden = true;
    host.innerHTML = "";
    return;
  }

  host.hidden = false;

  if (stopped.length) {
    const currentKey = stopped.map((r) => r.container || r.stack).sort().join(",");
    if (state.autoRemountStoppedKey !== currentKey) {
      state.autoRemountStoppedKey = currentKey;
      state.autoRemountStoppedSeconds = 30;
      state.autoRemountStoppedCancelled = !state.autoTimers;
      if (state.autoRemountStoppedTimer) {
        clearInterval(state.autoRemountStoppedTimer);
        state.autoRemountStoppedTimer = null;
      }
    }

    if (!state.autoRemountStoppedTimer && !state.autoRemountStoppedCancelled && !snapshot.action_running) {
      state.autoRemountStoppedTimer = setInterval(() => {
        if (snapshot.action_running || state.autoRemountStoppedCancelled) {
          clearInterval(state.autoRemountStoppedTimer);
          state.autoRemountStoppedTimer = null;
          return;
        }
        state.autoRemountStoppedSeconds -= 1;
        const countEl = $("#stopped-timer-count");
        if (countEl) {
          countEl.textContent = `${state.autoRemountStoppedSeconds}`;
        }
        if (state.autoRemountStoppedSeconds <= 0) {
          clearInterval(state.autoRemountStoppedTimer);
          state.autoRemountStoppedTimer = null;
          const btn = $("#stopped-remount-now");
          remountStacks(stopped, btn,
                        "the Vigilant Auto-Remount countdown (exited containers) in the DockTor web UI");
        }
      }, 1000);
    }
  } else {
    if (state.autoRemountStoppedTimer) {
      clearInterval(state.autoRemountStoppedTimer);
      state.autoRemountStoppedTimer = null;
    }
  }

  const gib = (kb) => `${((Number(kb) || 0) / (1024 * 1024)).toFixed(1)} GiB`;
  host.innerHTML = [
    diskBad ? `
      <p class="dark-lead ${disk.level === "critical" ? "stranded" : ""}">💾
         <b>${disk.level === "critical" ? "The disk is nearly full" : "The disk is filling"} —
         ${disk.used_percent}% of ${escapeHTML(disk.filesystem || "the volume")} is used,
         ${gib(disk.available_kb)} left.</b>
         Every container writing to <code>${escapeHTML(disk.root || "")}</code> shares it, and a
         database that cannot write does not warn — it exits. Reclaim layers with Prune, or find
         the consumer before this becomes an outage.</p>` : "",
    // Countdowns off: the disk warning above stays, the remount band does not.
    stopped.length && state.autoTimers ? `
      <div class="dark-stack auto-remount-stopped-banner" style="background: rgba(245, 158, 11, 0.15); border: 1px solid #f59e0b; margin-bottom: 15px; padding: 14px 18px; border-radius: 8px;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 15px; flex-wrap: wrap;">
          <div>
            <h3 style="margin: 0; font-size: 1.15em; color: #fbbf24; display: flex; align-items: center; gap: 8px;">
              <span>🚀 Vigilant Auto-Remount Scheduled</span>
              ${!state.autoRemountStoppedCancelled ? `
                <span style="background: #f59e0b; color: #000; padding: 2px 8px; border-radius: 12px; font-size: 0.85em; font-weight: bold;">
                  <span id="stopped-timer-count">${state.autoRemountStoppedSeconds}</span>s countdown
                </span>
              ` : `
                <span style="background: #6b7280; color: #fff; padding: 2px 8px; border-radius: 12px; font-size: 0.85em; font-weight: bold;">
                  PAUSED
                </span>
              `}
            </h3>
            <p style="margin: 4px 0 0 0; font-size: 0.9em; opacity: 0.95;">
              ${!state.autoRemountStoppedCancelled ? 
                `DockTor detected <b>${stopped.length} exited container${stopped.length > 1 ? "s" : ""}</b>. Automatic remount will execute when timer expires.` :
                `${state.autoTimers ? "Automatic remount has been paused by user." : "Auto countdowns are off (⚡ Rebuild &amp; Remount menu)."} Click <b>Remount Now</b> to execute remount.`
              }
            </p>
          </div>
          <div style="display: flex; gap: 8px;">
            <button id="stopped-remount-now" class="btn small accent" style="white-space: nowrap;">🚀 Remount Now</button>
            ${!state.autoRemountStoppedCancelled ? `
              <button id="stopped-cancel-timer" class="btn small dark" style="white-space: nowrap;">⏸ Cancel Countdown</button>
            ` : `
              ${state.autoTimers ? `<button id="stopped-resume-timer" class="btn small dark" style="white-space: nowrap;">▶ Resume Countdown</button>` : ""}
            `}
          </div>
        </div>
      </div>
      ` : "",
  ].join("");
  host.hidden = !host.innerHTML.trim();

  const stoppedNowBtn = $("#stopped-remount-now", host);
  if (stoppedNowBtn) {
    stoppedNowBtn.onclick = () => {
      if (state.autoRemountStoppedTimer) {
        clearInterval(state.autoRemountStoppedTimer);
        state.autoRemountStoppedTimer = null;
      }
      state.autoRemountStoppedCancelled = true;
      remountStacks(stopped, stoppedNowBtn,
                    "the Remount Now button (exited containers) in the DockTor web UI");
    };
  }

  const stoppedCancelBtn = $("#stopped-cancel-timer", host);
  if (stoppedCancelBtn) {
    stoppedCancelBtn.onclick = () => {
      if (state.autoRemountStoppedTimer) {
        clearInterval(state.autoRemountStoppedTimer);
        state.autoRemountStoppedTimer = null;
      }
      state.autoRemountStoppedCancelled = true;
      renderBenchHealth(snapshot);
    };
  }

  const stoppedResumeBtn = $("#stopped-resume-timer", host);
  if (stoppedResumeBtn) {
    stoppedResumeBtn.onclick = () => {
      state.autoRemountStoppedCancelled = false;
      state.autoRemountStoppedSeconds = 30;
      renderBenchHealth(snapshot);
    };
  }

  if (state.actions) labelVerbs();
}

