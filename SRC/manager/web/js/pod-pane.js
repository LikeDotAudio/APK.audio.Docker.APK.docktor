// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the pod pane.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------------- the pod pane
 * WHAT A CLICK ON A LASSO OPENS: the same right-hand pane a card opens, about
 * the POD — its compose file, each container's image and build state, each
 * container's runtime — and the pod verbs. Drawn from the snapshot and stats
 * sample already held, so it costs no fetch and repaints with the grid. */
function isRunning(c) {
  return /^up\b/i.test(c.status || "");
}

function selectPod(name) {
  state.detailPod = name;
  state.selected = null;
  $$(".card").forEach((card) => card.classList.remove("selected"));
  renderPodDetail(name);
}

function clearDetail() {
  state.detailPod = null;
  state.detail = null;
  $("#detail-title").textContent = "🔍 Container Build & Runtime Details";
  $("#copy-inspect").disabled = true;
  $("#view-script").disabled = true;
  $("#launchers").hidden = true;
  $("#detail").innerHTML = `<p class="empty">Click any container on the left to inspect its build state,
         runtime detail and the file that built it.</p>`;
}

function renderPodDetail(name) {
  const pods = state.pods || { groups: [], issues: new Map() };
  const group = pods.groups.find((g) => g.label === name);
  if (!group) { clearDetail(); return; }
  const snapshot = state.snapshot || {};
  const stack = group.stack || "";
  const stackRow = (snapshot.stacks || []).find((r) => r.stack === stack);
  const containers = group.containers;
  const running = containers.filter(isRunning).length;
  const problems = pods.issues.get(name) || [];

  state.detail = null;
  $("#detail-title").textContent = `🪢 Pod: ${name}`;
  $("#copy-inspect").disabled = true;
  $("#view-script").disabled = true;

  const launchers = $("#launchers");
  launchers.hidden = false;
  launchers.innerHTML = stack
    ? `<span class="lab">🪢 This pod:</span>
       <button class="btn small" data-saction="restart-stack" data-stack="${escapeAttr(stack)}"></button>
       <button class="btn small violet" data-saction="rebuild-stack" data-stack="${escapeAttr(stack)}"></button>
       <button class="btn small danger" data-saction="down-stack" data-stack="${escapeAttr(stack)}"></button>
       <button class="btn small accent" data-saction="up-stack" data-stack="${escapeAttr(stack)}"></button>`
    : `<span class="lab">🪢 This pod:</span>
       <span class="lasso-nostack">not declared by any compose file — there is nothing to restart, rebuild or delete as a pod</span>`;

  let html = `<h3>🩺 POD STATUS</h3>`;
  html += row("Running", `${running} of ${containers.length} container${containers.length === 1 ? "" : "s"}`,
              running === containers.length && containers.length ? "" : "dim");
  if (stackRow) {
    html += row("Declared", `${stackRow.declared} declared · ${stackRow.present} present · ${stackRow.running} running`);
    if (stackRow.absent.length) html += row("Missing", escapeHTML(stackRow.absent.join(" · ")), "dim");
    if (stackRow.stopped.length) html += row("Stopped", escapeHTML(stackRow.stopped.join(" · ")), "dim");
  }
  if (problems.length) html += `<div class="lasso-issues">${problems.join("")}</div>`;

  html += `<h3>📄 WHAT BUILDS THIS POD</h3>`;
  html += row("Pod directory", stack ? escapeHTML(`APK:PODS/${stack}`) : "none — no compose file declares these containers",
              stack ? "path" : "dim");
  if (stackRow) {
    html += row("Compose file", escapeHTML(stackRow.compose_file), "path");
    html += row("Project", escapeHTML(stackRow.project || "—"));
    html += row("Driven here", stackRow.driven ? "yes — the verbs above act on it" : "no — run compose by hand", stackRow.driven ? "" : "dim");
  }

  html += `<h3>🧱 BUILD — ONE IMAGE PER CONTAINER</h3>`;
  html += containers.length ? containers.map((c) => {
    const st = c.staleness;
    const verdict = !st ? "not built from this tree"
      : st.stale === "yes" ? `⚡ STALE — built ${behind(st.behind)} before ${escapeHTML(st.newest || "its code")} changed`
      : `✅ current — built ${escapeHTML(st.built || "")}`;
    return row(c.name, `${escapeHTML(c.image || "—")} <small>· ${verdict}</small>`, st && st.stale === "yes" ? "" : "dim");
  }).join("") : row("Images", "no containers to read", "dim");

  html += `<h3>⚙ RUNTIME</h3>`;
  html += containers.length ? `<table class="pod-runtime">
      <thead><tr><th>Container</th><th>Status</th><th>CPU</th><th>MEM</th><th>Ports</th></tr></thead>
      <tbody>${containers.map((c) => {
        const r = (state.resources && state.resources[c.name]) || c.resources || {};
        return `<tr>
          <td><a href="#" data-pod-container="${escapeAttr(c.name)}">${escapeHTML(c.emoji || "")} ${escapeHTML(c.name)}</a></td>
          <td class="t-${escapeAttr(c.tone || "idle")}">${escapeHTML(c.status)}</td>
          <td>${escapeHTML(r.cpu_percent || "—")}</td>
          <td>${escapeHTML(r.memory || "—")}</td>
          <td>${escapeHTML((c.published || []).map((p) => p.port || p).join(", ") || (c.network_mode === "host" ? "host network" : "—"))}</td>
        </tr>`;
      }).join("")}</tbody></table>
      <p class="empty">Click a container for its full inspect.</p>`
    : row("Containers", "none present", "dim");

  $("#detail").innerHTML = html;
  $$("[data-pod-container]", $("#detail")).forEach((link) => {
    link.onclick = (event) => { event.preventDefault(); select(link.dataset.podContainer); };
  });
  $$("#detail [data-cverb]").forEach((button) => {
    const verb = state.actions && state.actions.container_actions[button.dataset.cverb];
    button.textContent = verb ? verb.label : button.dataset.cverb;
    button.onclick = () => runContainerAction(button.dataset.cverb, button.dataset.container, button);
  });
  if (state.actions) labelVerbs();
}

