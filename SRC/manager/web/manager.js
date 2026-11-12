// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — boot() and the log text, loaded LAST because it calls boot().
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

async function boot() {
  wireMenus();
  wireTableSorting();
  // Before the stream, so the first line to arrive already has a dial to be
  // the colour of.
  buildPaceDial();
  syncPaceClock();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncPaceClock();
    restTimers();
  });
  openStream();

  applyPalette(await get("/api/palette"));
  state.actions = await get("/api/actions");
  labelVerbs();
  loadWebPages();

  // NOT `select`: that name is the module-level function the card grid calls to
  // open a container, and shadowing it here is how a click stops working.
  const cadence = $("#auto-refresh");
  // The floor is the server, asked for rather than typed: a full scan is four
  // scripts against every container and takes a second or two of any gap.
  [5, 10, 15, 20, 25, 30].forEach((seconds) => {
    const option = document.createElement("option");
    option.value = String(seconds);
    option.textContent = `Auto Refresh: ${seconds}s`;
    cadence.append(option);
  });
  cadence.value = "15";
  cadence.onchange = () => armScan(Number(cadence.value));
  armScan(15);

  try {
    const pods = JSON.parse(localStorage.getItem("apk.manager.solopods") || "[]");
    if (Array.isArray(pods)) state.soloPods = new Set(pods.filter((p) => typeof p === "string"));
  } catch { /* no store, or not ours */ }

  const density = $("#density");
  density.value = DENSITIES.includes(savedDensity()) ? savedDensity() : "high";
  density.onchange = () => applyDensity(density.value);
  applyDensity(density.value);

  // REMEMBERED for the reason the detail level is: which reading of the bench
  // you want is a way of working, not a setting.
  // A RADIO GROUP AND NOT A <select>, so #view is the group and the value lives
  // on whichever input is checked. `change` fires on the input that just BECAME
  // checked, so there is no need to ask which. The `checked` in the markup is
  // the cards default and is overwritten here before the first paint.
  // The axis a person chose is a way of reading, and survives a reload with the
  // view that needs it. Anything but the two words is ignored rather than
  // trusted: this comes back from a store the page does not control.
  try {
    const scale = localStorage.getItem("apk.manager.volscale");
    if (scale === "log" || scale === "linear") state.volumeScale = scale;
  } catch { /* no store */ }

  const wanted = VIEWS.includes(savedView()) ? savedView() : "cards";
  $$("#view input[name=view]").forEach((radio) => {
    radio.checked = radio.value === wanted;
    radio.onchange = () => applyView(radio.value);
  });
  applyView(wanted);

  // Swimlane mode handler: split view, execution stream, recovery stream, or errors stream
  $$("#log-lane-mode input[name=lanemode]").forEach((radio) => {
    radio.onchange = () => {
      const mode = radio.value;
      const laneExec = $("#lane-execution");
      const laneRec = $("#lane-recovery");
      const laneErr = $("#lane-errors");
      if (mode === "split") {
        if (laneExec) laneExec.style.display = "flex";
        if (laneRec) laneRec.style.display = "flex";
        if (laneErr) laneErr.style.display = "flex";
      } else if (mode === "execution") {
        if (laneExec) laneExec.style.display = "flex";
        if (laneRec) laneRec.style.display = "none";
        if (laneErr) laneErr.style.display = "none";
      } else if (mode === "recovery") {
        if (laneExec) laneExec.style.display = "none";
        if (laneRec) laneRec.style.display = "flex";
        if (laneErr) laneErr.style.display = "none";
      } else if (mode === "errors") {
        if (laneExec) laneExec.style.display = "none";
        if (laneRec) laneRec.style.display = "none";
        if (laneErr) laneErr.style.display = "flex";
      }
    };
  });

  // Both halves of the port table: the scan re-reads what docker has bound,
  // and endpoints.sh re-reads what answers on it.
  $("#refresh").onclick = () => {
    scan();
    loadWebPages();
    // 🔄 MEANS THIS READING, WHICHEVER IT IS. The volume tab is the one view a
    // scan does not touch — it has a script of its own — so a refresh pressed
    // over it used to repaint the cards behind it and nothing else.
    if (state.view === "volumes") loadVolumes();
  };
  $("#live-resources").onclick = () => armMeters(!state.meters);
  $("#queue-open").onclick = () => {
    $("#queue-dialog").showModal();
    get("/api/queue").then(renderQueue).catch(() => {});
  };
  $("#queue-close").onclick = () => $("#queue-dialog").close();
  $("#queue-body").onclick = async (event) => {
    const button = event.target.closest("[data-queue-cancel]");
    if (!button) return;
    button.disabled = true;
    const result = await post("/api/queue/cancel", { id: Number(button.dataset.queueCancel) });
    if (!result.ok && result.error) sayLocally(`⚠️ ${result.error}`);
  };
  get("/api/queue").then(renderQueue).catch(() => {});
  $("#clear-log").onclick = () => post("/api/log/clear");

  $("#chat").onclick = async () => {
    const message = prompt("💬 Say something on APK.audio/System/Chat");
    if (!message) return;
    const result = await post("/api/chat", { message });
    // REPORTED, NOT ACTED ON. Typing `stop` into a chat box used to force-kill
    // the bench with no dialog at all.
    if (result.sounds_like_panic) runAction("panic", $(`.btn[data-action="panic"]`));
  };

  $("#copy-inspect").onclick = () => {
    if (state.detail) sheet(`📋 docker inspect ${state.detail.name}`,
                            JSON.stringify(state.detail.inspect, null, 2));
  };
  $("#view-script").onclick = async () => {
    if (!state.detail) return;
    const file = await get(`/api/config-script/${encodeURIComponent(state.detail.name)}`);
    sheet(`📄 ${file.path || state.detail.name}`, file.text || file.error || "");
  };

  let activeSheetBox = logBox;

  function openLogSheet(title, box) {
    activeSheetBox = box || logBox;
    const isErrCheck = $("#sheet-errors-only") ? $("#sheet-errors-only").checked : false;
    sheet(title, logText(isErrCheck, activeSheetBox), { filter: true });
  }

  $("#copy-log").onclick = () => openLogSheet("📋 Execution log", logBox);

  if ($("#copy-exec-log")) {
    $("#copy-exec-log").onclick = () => openLogSheet("📜 Execution Stream log", logBox);
  }
  if ($("#clear-exec-log")) {
    $("#clear-exec-log").onclick = () => {
      logBox.innerHTML = "";
      execLineCount = 0;
      const execCountEl = $("#exec-count");
      if (execCountEl) execCountEl.textContent = "0 lines";
    };
  }

  if ($("#copy-recovery-log")) {
    $("#copy-recovery-log").onclick = () => openLogSheet("🚨 Recovery & Watchdog log", recoveryLogBox);
  }
  if ($("#clear-recovery-log")) {
    $("#clear-recovery-log").onclick = () => {
      if (recoveryLogBox) recoveryLogBox.innerHTML = "";
      recoveryLineCount = 0;
      const recoveryCountEl = $("#recovery-count");
      if (recoveryCountEl) recoveryCountEl.textContent = "0 events";
    };
  }

  if ($("#copy-errors-log")) {
    $("#copy-errors-log").onclick = () => openLogSheet("⚠️ Errors & Failures log", errorsLogBox);
  }
  if ($("#clear-errors-log")) {
    $("#clear-errors-log").onclick = () => {
      if (errorsLogBox) errorsLogBox.innerHTML = "";
      errorsLineCount = 0;
      const errorsCountEl = $("#errors-count");
      if (errorsCountEl) errorsCountEl.textContent = "0 errors";
    };
  }

  $("#sheet-errors-only").onchange = (event) => {
    $("#sheet-body").value = logText(event.target.checked, activeSheetBox);
  };
  $("#sheet-copy").onclick = () => navigator.clipboard.writeText($("#sheet-body").value);
  if ($("#sheet-close")) {
    $("#sheet-close").onclick = () => $("#sheet").close();
  }
  const sheetDialog = $("#sheet");
  if (sheetDialog) {
    sheetDialog.addEventListener("click", (event) => {
      const rect = sheetDialog.getBoundingClientRect();
      const inDialog = (
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width
      );
      if (!inDialog) sheetDialog.close();
    });
  }
  let resizeTimer;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.snapshot && state.view === "cards") renderGrid(state.snapshot);
    }, 150);
  });

  scan();
}

function logText(errorsOnly, targetBox) {
  const box = targetBox || logBox;
  return $$(".l", box)
    .filter((line) => !errorsOnly || line.classList.contains("err"))
    .map((line) => line.textContent)
    .join("\n");
}

boot();
