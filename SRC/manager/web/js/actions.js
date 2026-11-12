// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — running a verb and the pod menu.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* `origin` IS WHO PRESSED IT. A countdown firing and a person clicking land on
 * the same verb, and a container stopped halfway down the run prints this. */
async function runAction(key, button, skipConfirm = false, origin = null) {
  const row = state.actions.actions[key];
  if (!row) return;
  const said = skipConfirm ? true : await askAll(row);
  if (!said) return;
  // THE ONE VERB THAT CARRIES A VALUE sends it as `args`, which the server
  // accepts ONLY for a row that declared a prompt and only after re-checking
  // the pattern. Every other verb sends none, and a row that did not ask for
  // arguments cannot be given any.
  const args = said && said.value !== undefined ? [said.value] : undefined;
  markRunning(button, true);
  follow(true);
  try {
    await post(`/api/action/${encodeURIComponent(key)}`,
               { origin: origin || `the "${row.label}" button in the DockTor web UI`,
                 ...(args ? { args } : {}) });
  } finally {
    // A STOP AND THE RUN IT CANCELLED FINISH IN EITHER ORDER, and both land
    // here. follow() counts, so the bar comes back when the LAST of them ends.
    markRunning(button, false);
    // ARMED BEFORE follow(false), which is what triggers the scan that paints
    // the answer. A bench-wide verb changes rows anywhere in the list, so the
    // refreshed list is read from its first row.
    state.rewind = true;
    // THE HALF THE SCAN DOES NOT CARRY. The port table is a join: docker's
    // bound ports ride the scan, but what ANSWERS on each one is endpoints.sh,
    // off the cadence because it is a docker port plus an inspect per
    // container. A verb that just took every published port away leaves that
    // half saying `open ↗` until something asks again — so with the table on
    // screen, something does.
    if (state.view === "ports") loadWebPages();
    follow(false);
  }
}

async function runContainerAction(key, name, button) {
  const row = state.actions.container_actions[key];
  if (!row) return;
  // THE DOCTOR AND THE BROKER ASK TWICE. Which card is which comes from the
  // server (`protected`), the words from the verb's `protected_confirms`.
  const kind = Object.entries(state.actions.protected || {})
    .find(([, container]) => container === name)?.[0];
  const special = kind && row.protected_confirms?.[kind];
  const confirms = (special?.length ? special : (row.confirms?.length ? row.confirms
                   : (row.confirm ? [row.confirm] : [])))
    .map((text) => text.replace(/\{name\}/g, name));
  for (let step = 0; step < confirms.length; step += 1) {
    const title = confirms.length > 1
      ? `${row.label} — ${name} — ask ${step + 1} of ${confirms.length}`
      : `${row.label} — ${name}`;
    if (!(await ask(title, confirms[step]))) return;
  }
  markRunning(button, true);
  follow(true);
  try {
    await post(`/api/action/${encodeURIComponent(key)}`, { container: name });
  } finally {
    markRunning(button, false);
    follow(false);
  }
}

/* A REMOUNT FOR SOME CONTAINERS IS AN up-stack PER STACK, NEVER THE BENCH `up`.
 * `up` runs free-ports.sh across every driven file, and that STOPS each
 * container publishing a port — so one exited Portal-Broker cost a running
 * Storage-Broker, Broker-Mosquitto, NMOS-Dev and AES70-Dev their uptime, and
 * the local broker refused the status publish in between. up-stack scopes the
 * eviction to its own file. One at a time: each post returns when its script
 * has, or at once if the server put it in the command queue behind another. */
async function remountStacks(rows, button, origin) {
  const stacks = [...new Set((rows || []).map((row) => row.compose_file || row.stack).filter(Boolean))];
  const row = state.actions.stack_actions?.["up-stack"];
  if (!row || !stacks.length) return;
  markRunning(button, true);
  follow(true);
  try {
    for (const stack of stacks) {
      await post(`/api/action/up-stack`, { stack, origin });
    }
  } finally {
    markRunning(button, false);
    state.rewind = true;
    if (state.view === "ports") loadWebPages();
    follow(false);
  }
}

/* ONE STACK, AND THE NAME IS THE DIRECTORY UNDER APK:PODS/ OR A COMPOSE FILE. */
async function runStackAction(key, stack, button) {
  const row = state.actions.stack_actions?.[key];
  if (!row || !stack) return;
  const displayName = stack.includes("/") ? (stack.split("/").slice(-3, -2)[0] || stack) : stack;
  if (row.confirm && !(await ask(`${row.label} — ${displayName}`,
                                 row.confirm.replace(/\{name\}/g, displayName)))) return;
  markRunning(button, true);
  follow(true);
  try {
    await post(`/api/action/${encodeURIComponent(key)}`, { stack });
  } finally {
    markRunning(button, false);
    follow(false);
  }
}

/* THE POD MENU — ONE FLOATING .menu-items FOR THE WHOLE GRID, drawn at the
 * pointer on a right-click inside a lasso. Rebuilt on every open, so its words
 * come from the server table like every other verb, and a verb pressed while
 * one is running goes into the command queue like any other press.
 * OVER A CARD IT IS THE SAME MENU WITH THE CONTAINER ON TOP: that container's
 * launchers and verbs first, then the pod's. The launchers need
 * /api/container, so they arrive a beat after the menu does. */
function openPodMenu(name, stack, x, y, container = null) {
  const menu = podMenu();
  const token = (state.podMenuToken = (state.podMenuToken || 0) + 1);
  const off = "";
  // THE MANAGER CANNOT ACT ON ITS OWN POD FROM INSIDE ITS OWN CONTAINER — every
  // stack script refuses it with exit 2 (up-stack.sh, rebuild-stack.sh, …), so
  // offering the row only buys a red failure. Greyed with the host command
  // named, and only when this server IS containerised: a terminal manager may.
  const snapshot = state.snapshot || {};
  const self = Boolean(snapshot.manager?.containerised
    && (snapshot.stacks || []).some((row) => row.stack === stack && row.manager));
  const selfOff = self ? " disabled" : off;
  let html = "";
  if (container) {
    const cverbs = Object.entries(state.actions?.container_actions || {})
      .map(([key, row]) => `<button type="button" data-menu-cverb="${key}"${key === "logs" ? off : selfOff}>${escapeHTML(row.label)}</button>`)
      .join("");
    html += `<div class="note">🐳 ${escapeHTML(container)}</div>
      <div data-menu-launchers><div class="note">🚀 finding launchers…</div></div>
      ${cverbs}<div class="sep"></div>`;
  }
  html += `<div class="note">🪢 ${escapeHTML(name)}${stack && stack !== name ? ` · <code>${escapeHTML(stack)}</code>` : ""}</div>`;
  html += stack
    ? ["up-stack", "restart-stack", "rebuild-stack", "down-stack"].map((key) => {
        const row = state.actions?.stack_actions?.[key];
        return `<button type="button" data-pod-verb="${key}"${key === "down-stack" ? ' class="nuke"' : ""}${selfOff}>${escapeHTML(row ? row.label : key)}</button>`;
      }).join("") + (self
        ? `<div class="note">This is DockTor itself — it cannot remount, restart, rebuild or delete its own pod from inside. From a host terminal: <code>APK:Docktor/K8/rebuild-stack.sh 'APK:Docktor'</code></div>`
        : "")
    : `<div class="note">Not declared by any compose file — there is no pod to remount, rebuild or stop.</div>`;
  menu.innerHTML = html;

  const lassoEl = () => $(`[data-lasso="${CSS.escape(name)}"]`);
  const cardEl = () => container && $(`.card[data-container="${CSS.escape(container)}"]`);
  $$("[data-pod-verb]", menu).forEach((item) => {
    item.onclick = () => { closePodMenu(); runStackAction(item.dataset.podVerb, stack, lassoEl()); };
  });
  $$("[data-menu-cverb]", menu).forEach((item) => {
    item.onclick = () => { closePodMenu(); runContainerAction(item.dataset.menuCverb, container, cardEl()); };
  });

  $$(".menu-items").forEach((other) => { other.hidden = true; });
  menu.hidden = false;
  placePodMenu(menu, x, y);

  if (container) {
    get(`/api/container/${encodeURIComponent(container)}`).then((detail) => {
      if (state.podMenuToken !== token || menu.hidden) return;
      const host = $("[data-menu-launchers]", menu);
      const items = launcherItems(detail);
      host.innerHTML = items.length
        ? items.map((item) => item.open
            ? `<a href="${escapeAttr(item.uri)}" target="_blank" rel="noreferrer">${escapeHTML(item.text)}</a>`
            : `<button type="button" data-menu-copy="${escapeAttr(item.uri)}">${escapeHTML(item.text)}</button>`).join("")
        : `<div class="note">🚀 no launchers — nothing published</div>`;
      $$("a", host).forEach((link) => { link.addEventListener("click", closePodMenu); });
      $$("[data-menu-copy]", host).forEach((item) => {
        item.onclick = () => { navigator.clipboard.writeText(item.dataset.menuCopy); closePodMenu(); };
      });
      placePodMenu(menu, x, y);
    }).catch(() => {
      if (state.podMenuToken !== token) return;
      const host = $("[data-menu-launchers]", menu);
      if (host) host.innerHTML = `<div class="note">🚀 launchers unavailable</div>`;
    });
  }
}

/* KEPT ON SCREEN: a right-click near the bottom or right edge opens the menu
 * up or left of the pointer rather than under the fold. Re-run when the
 * launchers land, because they make the menu taller. */
function placePodMenu(menu, x, y) {
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - height - 4))}px`;
}

function podMenu() {
  let menu = $("#pod-menu");
  if (!menu) {
    menu = document.createElement("div");
    menu.id = "pod-menu";
    menu.className = "menu-items pod-menu";
    menu.hidden = true;
    menu.onclick = (event) => event.stopPropagation();
    document.body.appendChild(menu);
    document.addEventListener("click", closePodMenu);
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") closePodMenu(); });
    addEventListener("scroll", (event) => { if (!menu.contains(event.target)) closePodMenu(); }, true);
    addEventListener("resize", closePodMenu);
    addEventListener("blur", closePodMenu);
  }
  return menu;
}

function closePodMenu() {
  const menu = $("#pod-menu");
  if (menu) menu.hidden = true;
}

