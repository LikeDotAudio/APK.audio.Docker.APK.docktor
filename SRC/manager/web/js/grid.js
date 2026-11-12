// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the card grid, the pod filter and the meters.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

function renderGrid(snapshot) {
  state.snapshot = snapshot;
  // EVERY CARD METERS, INTO THE ONE MAP THE OTHER VIEWS READ. The scan carries
  // a stats sample of its own, so the donut is live on the ⏱ cadence with the
  // five-second one disarmed — just slower.
  for (const group of snapshot.groups || []) {
    for (const container of group.containers) {
      if (container.resources) state.resources[container.name] = container.resources;
      else delete state.resources[container.name];
    }
  }
  // NEVER BACK TO ZERO. A scan that could not reach docker still returns a
  // document with host.cpus 0; letting that overwrite a count we have would
  // take the idle wedge off the ring for one tick and put the caption back,
  // which reads as the page changing its mind about the box.
  if (snapshot.host && snapshot.host.cpus) state.hostCpus = snapshot.host.cpus;
  if (snapshot.host && snapshot.host.memory_bytes) state.hostMemory = snapshot.host.memory_bytes;
  updateTelemetryBar(snapshot);
  renderBenchHealth(snapshot);
  renderDarkStacks(snapshot);
  renderStaleImages(snapshot);
  const host = $("#cards");
  const issues = podIssues(snapshot);
  renderPodIssues(issues);
  const known = new Set((snapshot.groups || []).map((g) => g.label));
  // A POD WITH NO CARDS BUT SOMETHING TO SAY — a dark stack, mostly. First, so
  // an absence is not scrolled past on the way to forty green cards.
  const groups = [
    ...[...issues.keys()].filter((label) => !known.has(label))
      .map((label) => ({ label, stack: label, hue: "#e5484d", ours: true, containers: [] })),
    ...(snapshot.groups || []),
  ];
  // IDLE PODS, LAST AND GREY: plugin stacks declared under a role this node
  // does not run. Drawn so "is it discovered?" has an answer on the page, and
  // not counted as a fault.
  const idle = (snapshot.idle_stacks || []).filter((row) => !known.has(row.stack) && !issues.has(row.stack));
  if (!snapshot.count && !groups.length) {
    // AND THE BAND IS ALREADY DRAWN, above this guard on purpose: an empty
    // bench is exactly when "which stacks are missing" is the only question,
    // and returning earlier would answer it with one grey sentence.
    host.innerHTML = `<p class="empty">No containers. Mount the stack to see them here.</p>`;
    renderPodFilter([], issues);
    return;
  }
  /* 🪢 THE LASSO — ONE ENCLOSURE PER POD, and it replaces the continuous
   * matrix that used to live here ("no forced carriage returns between
   * groups", cards flowing back-to-back to fill the width). That packed well
   * and read badly: five NETBOX cards came out four on one row and one on the
   * next, so the only thing saying which pod a card belonged to was a badge
   * the size of a word. The pod is the unit people act on — three of the
   * verbs on this page take one — so it is now the unit the grid DRAWS: a
   * tinted, hue-bordered enclosure with the pod's name on its edge and its
   * cards inside it.
   * THE ENCLOSURE IS A CONTROL, NOT A BOX. Clicking anywhere in it that is not
   * a card selects the pod, which opens its verbs — remount, rebuild, stop.
   * Nothing is hidden behind a hover: the header is always the name, the
   * count, and how many of them are running.
   * EACH POD IS A THIRD OF THE PANE — see .lasso in the stylesheet. */
  // THE ISSUE ROWS ARE DRAWN ON THE RIGHT (renderPodIssues), so a pod that has
  // nothing BUT issues has nothing to draw here. It stays in `groups` for the
  // pod filter, whose ⚠ pill is how it is still found from this side.
  const paneWidth = host.clientWidth || window.innerWidth;
  const numCols = paneWidth <= 760 ? 1 : (paneWidth <= 1200 ? 2 : (paneWidth <= 1700 ? 3 : 4));
  const colWidth = paneWidth / numCols;
  const cardW = state.density === "low" ? 220 : 215;
  const cardsPerRow = Math.max(1, Math.floor((colWidth - 20) / (cardW + 8)));

  // ALPHABETICAL, ALWAYS: pods by name, and the cards inside each pod by name.
  // Numeric-aware and case-blind, so AES67 sits before AES70 and `netbox`
  // beside `NETBOX-Sync`, and a pod is found where its name says it will be.
  const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  const allLassos = [];
  groups.filter((group) => group.containers.length).forEach((group) => {
    const hue = group.hue || "";
    const groupName = group.label;
    // By the name the card SHOWS (its leaf), not the full container name.
    const containers = [...group.containers].sort((a, b) => byName(a.leaf || a.name, b.leaf || b.name));
    const cards = containers.map((c) => {
      c.groupLabel = groupName;
      c.groupHue = hue;
      c.groupOurs = group.ours;
      return cardHTML(c);
    }).join("");

    const total = group.containers.length;
    const live = group.containers.filter(isRunning).length;
    const selected = state.selectedStack === groupName;
    const problems = issues.get(groupName) || [];
    const stack = group.stack || "";
    const muted = podMuted(groupName);
    const html = `
      <section class="lasso${group.ours ? " ours" : ""}${selected ? " selected" : ""}${problems.length ? " has-issues" : ""}"
               style="--group: ${escapeAttr(hue || "#6f7480")}"
               data-lasso="${escapeAttr(groupName)}" data-stack="${escapeAttr(stack)}"${muted ? " hidden" : ""}>
        <header class="lasso-head">
          <span class="group-pill">${escapeHTML(groupName)}</span>
          ${stack ? `<span class="lasso-stack" title="The directory under APK:PODS/ that the buttons on this pod act on">${escapeHTML(stack)}</span>` : ""}
          <span class="lasso-count">${total ? `${live} of ${total} running` : "no containers"}</span>
        </header>
        ${cards ? `<div class="group group-all">${cards}</div>` : ""}
      </section>`;
    const cardRows = Math.ceil(total / cardsPerRow);
    allLassos.push({ name: groupName, html, weight: muted ? 0 : (cardRows + 1.2) });
  });

  idle.forEach((row) => {
    const roles = [...new Set(row.idle.flatMap((c) => c.roles))].join(", ");
    const html = `
      <section class="lasso idle" style="--group: #6f7480" data-stack="${escapeAttr(row.stack)}">
        <header class="lasso-head">
          <span class="group-pill">${escapeHTML(row.stack.replace(/^APK:plugin:/, ""))}</span>
          <span class="lasso-stack">${escapeHTML(row.stack)}</span>
          <span class="lasso-count">not started — role: ${escapeHTML(roles || "none")}</span>
        </header>
        <p class="idle-names">${escapeHTML(row.idle.map((c) => c.container).join(" · "))}</p>
        <p class="dark-fix"><button class="btn small" data-saction="up-stack"
             data-stack="${escapeAttr(row.stack)}"></button></p>
      </section>`;
    allLassos.push({ name: row.stack.replace(/^APK:plugin:/, ""), html, weight: 2.0 });
  });

  // IN NAME ORDER, DOWN THEN ACROSS. The pods used to be bin-packed largest
  // first (LPT), which balanced the columns and scattered the names: Plugins,
  // then Discovered, then BareMetal. Now the columns are cut from one
  // alphabetical run, each taking its share of the weight still to place, so
  // the page reads top-to-bottom, left-to-right, A to Z, and still comes out
  // roughly even.
  const sortedLassos = [...allLassos].sort((a, b) => byName(a.name, b.name));
  const cols = Array.from({ length: numCols }, () => []);
  let remaining = sortedLassos.reduce((sum, item) => sum + item.weight, 0);
  let col = 0;
  let colWeight = 0;
  sortedLassos.forEach((item) => {
    const share = remaining / (numCols - col);
    // Move on when this pod would land further past the share than stopping
    // short leaves it — and never leave a column empty behind us.
    if (col < numCols - 1 && colWeight > 0 && colWeight + item.weight / 2 > share) {
      remaining -= colWeight;
      col += 1;
      colWeight = 0;
    }
    cols[col].push(item.html);
    colWeight += item.weight;
  });

  host.innerHTML = `<div class="lasso-columns">` +
    cols.map((c) => `<div class="lasso-col">${c.join("")}</div>`).join("") +
    `</div>`;
  renderPodFilter(groups, issues);
  state.pods = { groups, issues };

  // THE WHOLE ENCLOSURE IS THE CLICK TARGET, minus the things inside it that
  // are targets of their own. A second click on the selected pod lets it go,
  // so selecting is never a state you have to find the way out of.
  $$("[data-lasso]", host).forEach((lasso) => {
    lasso.onclick = (event) => {
      if (event.target.closest(".card, .dark-stack, button, a")) return;
      const name = lasso.dataset.lasso;
      state.selectedStack = state.selectedStack === name ? null : name;
      if (state.selectedStack) selectPod(name);
      else if (state.detailPod) clearDetail();
      $$("[data-lasso]", host).forEach((other) => {
        other.classList.toggle("selected", other.dataset.lasso === state.selectedStack);
      });
    };
    // THE VERBS ARE A RIGHT-CLICK, NOT AN OVERLAY. Four buttons fading in over
    // the header of whichever pod the pointer crossed covered the name and the
    // count on the way past; a context menu is there only when asked for, at
    // the pointer, and a link inside the pod keeps the browser's own menu.
    lasso.oncontextmenu = (event) => {
      if (event.target.closest("a, input, textarea")) return;
      event.preventDefault();
      const card = event.target.closest(".card");
      openPodMenu(lasso.dataset.lasso, lasso.dataset.stack, event.clientX, event.clientY,
                  card ? card.dataset.container : null);
    };
  });

  $$(".card", host).forEach((card) => {
    card.onclick = (event) => {
      // ANY BUTTON ON THE TILE, not just the ✕: a list of exempt attributes
      // is a list that goes stale the third time.
      if (event.target.closest("button")) return;
      select(card.dataset.container);
    };
  });
  $$("[data-cverb]", host).forEach((button) => {
    const row = state.actions && state.actions.container_actions[button.dataset.cverb];
    button.textContent = row ? row.label : button.dataset.cverb;
    button.onclick = (event) => {
      event.stopPropagation();
      runContainerAction(button.dataset.cverb, button.dataset.container, button);
    };
  });
  $$("[data-remove]", host).forEach((button) => {
    button.onclick = (event) => {
      event.stopPropagation();
      runContainerAction("remove", button.dataset.remove, button);
    };
  });
  // THE FIX WHERE THE FINDING IS. The band above is the COUNT — how a stale
  // container gets found among forty; this is how it gets acted on without
  // scrolling back up. Same server verb, same one-at-a-time lock.
  $$("[data-rebuild]", host).forEach((button) => {
    const row = state.actions && state.actions.container_actions.rebuild;
    button.textContent = row ? row.label : "rebuild";
    button.onclick = (event) => {
      event.stopPropagation();
      runContainerAction("rebuild", button.dataset.rebuild, button);
    };
  });
  // THE POD VERBS ON EVERY LASSO ARE WORDED BY THE SERVER, like every other
  // button here — and they are rebuilt with the grid, so this has to run after
  // the paint or three buttons per pod would read `up-stack rebuild-stack
  // down-stack` until the next repaint.
  if (state.actions) labelVerbs();
  renderViews();
  // AFTER THE PAINT, ONCE. The first scan to land after a verb is the answer to
  // that verb, and it is read from the top: a list still parked where the
  // reader left it looks like the list that was there before.
  if (state.rewind) rewindPane();
}

/* THE PER-POD ISSUE ROWS, ON THE RIGHT with the bench-wide bands. In the grid
 * they took the top of the pane and pushed every card a screen down; here they
 * sit beside the cards instead of over them, still grouped under their pod's
 * name. The ⚠ pod pill and the lasso border still say which pod has one. */
function renderPodIssues(issues) {
  const host = $("#pod-issues");
  host.innerHTML = [...issues.entries()].map(([label, rows]) => `
    <div class="pod-issue">
      <div class="lasso-head"><span class="group-pill">${escapeHTML(label)}</span></div>
      <div class="lasso-issues">${rows.join("")}</div>
    </div>`).join("");
  host.hidden = !issues.size;
  $$("[data-cverb]", host).forEach((button) => {
    const row = state.actions && state.actions.container_actions[button.dataset.cverb];
    button.textContent = row ? row.label : button.dataset.cverb;
    button.onclick = () => runContainerAction(button.dataset.cverb, button.dataset.container, button);
  });
}

/* ONE SOLO PER POD, redrawn with the grid so a new pod shows up on the next
 * scan. A click solos that pod alone and a second click on the only soloed
 * pod lets it go; Ctrl, Cmd or Shift adds or drops a pod from the solo set.
 * Soloing flips `hidden` on the lassos already drawn — no repaint. */
function podMuted(name) {
  return state.soloPods.size > 0 && !state.soloPods.has(name);
}

function renderPodFilter(groups, issues = new Map()) {
  const bar = $("#pod-filter");
  if (!bar) return;
  // Same order as the grid: by name.
  const byName = (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
  bar.innerHTML = `<span class="pod-filter-lead">🫛 Pods</span>` + [...groups].sort(byName).map((g) => `
      <label style="--group: ${escapeAttr(g.hue || "#6f7480")}"
             title="Solo ${escapeAttr(g.label)} — Ctrl/Shift-click to solo several">
        <input type="checkbox" value="${escapeAttr(g.label)}"${podMuted(g.label) ? "" : " checked"}>
        <span>${issues.has(g.label) ? "⚠ " : ""}${escapeHTML(g.label)} <small>${g.containers.length}</small></span>
      </label>`).join("") + `
    <button class="btn small plain" data-pods="all">Show all</button>`;
  // ON THE LABEL, AND ALWAYS preventDefault: a mouse click lands on the label
  // and would forward a second click to the box, and a keyboard Space lands on
  // the box and bubbles here. Cancelling both leaves exactly one handler run,
  // and applyPodFilter owns every box's `checked`.
  $$("label", bar).forEach((label) => {
    label.onclick = (event) => {
      event.preventDefault();
      const name = $("input", label).value;
      const solo = state.soloPods;
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        if (solo.has(name)) solo.delete(name);
        else solo.add(name);
      } else if (solo.size === 1 && solo.has(name)) {
        solo.clear();
      } else {
        solo.clear();
        solo.add(name);
      }
      applyPodFilter();
    };
  });
  $("[data-pods=all]", bar).onclick = () => {
    state.soloPods.clear();
    applyPodFilter();
  };
  bar.hidden = state.view !== "cards" || !groups.length;
}

function applyPodFilter() {
  $$("[data-lasso]", $("#cards")).forEach((lasso) => {
    lasso.hidden = podMuted(lasso.dataset.lasso);
  });
  $$("#pod-filter input[type=checkbox]").forEach((box) => {
    box.checked = !podMuted(box.value);
  });
  try {
    localStorage.setItem("apk.manager.solopods", JSON.stringify([...state.soloPods]));
  } catch { /* no store */ }
}

/* THE ONE PLACE THE READING IS SCROLLED BY THE PAGE rather than by the person.
 * Clears the flag whether or not the scrollport is there, so a paint before
 * boot cannot leave a rewind armed for whatever happens to repaint next. */
function rewindPane() {
  state.rewind = false;
  const body = $("#grid-body");
  if (body) body.scrollTop = 0;
}

/* METERS ONLY, into cards that already exist. Building a card from a stats
 * sample would make one with no status, ports or image. */
function applyMeters(resources) {
  state.resources = resources.containers;
  if (resources.host && resources.host.cpus) state.hostCpus = resources.host.cpus;
  if (resources.host && resources.host.memory_bytes) state.hostMemory = resources.host.memory_bytes;
  // The ring is the same sample, so it moves on the same tick. REBUILT rather
  // than written into: a donut geometry is its data.
  if (state.view === "donuts") renderDonuts();
  $$(".card").forEach((card) => {
    const row = resources.containers[card.dataset.container];
    const values = $$(".meter b", card);
    if (!values.length) return;
    values[0].textContent = row ? row.cpu_percent : "—";
    values[1].textContent = row ? row.memory_percent : "—";
    const nets = $$(".net", card);
    if (nets.length && row) {
      nets[0].innerHTML = `${escapeHTML(row.memory || "—")} <small>${escapeHTML(row.net_io || "")}</small>`;
    }
  });
}

