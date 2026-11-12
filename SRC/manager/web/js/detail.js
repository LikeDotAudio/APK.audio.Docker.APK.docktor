// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the container detail pane, its launchers and ping.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------------- detail pane */
function row(key, value, cls = "") {
  return `<div class="row"><span class="k">${escapeHTML(key)}</span><span class="v ${cls}">${value}</span></div>`;
}

function planeHTML(plane) {
  // A container with no app plane gets NO HEADING. Most of the bench has none,
  // and an empty "APP PLANE: none" on each is furniture teaching the reader to
  // scroll past the place the answer appears on the ones that do.
  if (!plane) return "";
  let body = "";
  if (plane.source) body += row("Read from", `<a href="${escapeAttr(plane.source)}" target="_blank" rel="noreferrer">${escapeHTML(plane.source)}</a>`, "url");
  if (plane.error)  body += row("Error", escapeHTML(plane.error), "t-hot");

  if (plane.plane === "supervisor" && plane.status) {
    const status = plane.status;
    body += row("Node", escapeHTML(status.node || ""));
    body += row("Status", escapeHTML(status.status || ""));
    body += row("Started", escapeHTML(status.startedAt || ""));
    if (status.broker) body += row("Broker", escapeHTML(`${status.broker.host}:${status.broker.port}`));
    body += `<ul>${(status.agents || []).map((agent) => {
      const word = !agent.enabled ? "disabled" : agent.running ? "running"
                 : agent.everySeconds ? "idle" : "stopped";
      const tone = appTone(word);
      const facts = [
        agent.pid ? `pid ${agent.pid}` : null,
        agent.everySeconds ? `every ${agent.everySeconds}s` : null,
        agent.restarts ? `${agent.restarts} restart(s)` : null,
        agent.lastExitCode !== null && agent.lastExitCode !== undefined ? `last exit ${agent.lastExitCode}` : null,
        agent.restartPolicy ? agent.restartPolicy : null,
      ].filter(Boolean).join(" · ");
      return `<li><span class="t-${tone}${appPulses(word) ? " pulse" : ""}">●</span>
        <b>${escapeHTML(agent.id)}</b> <span class="t-${tone}">${word}</span>
        — ${escapeHTML(agent.title || "")}<br><span class="v dim">&nbsp;&nbsp;&nbsp;${escapeHTML(facts)}</span></li>`;
    }).join("")}</ul>`;
  } else if (plane.plane === "broker") {
    if (plane.uptime) body += row("Uptime", escapeHTML(plane.uptime.human || ""));
    body += `<ul>${(plane.listeners || []).map((l) => {
      const tone = appTone(l.state === "up" ? "running" : "stopped");
      return `<li><span class="t-${tone}">●</span> ${escapeHTML(l.uri)} <span class="t-${tone}">${escapeHTML(l.state)}</span></li>`;
    }).join("")}</ul>`;
    const counters = Object.entries(plane.sys || {});
    if (counters.length) {
      body += counters.map(([k, v]) => row(k, escapeHTML(String(v)), "dim")).join("");
    }
  } else if (plane.plane === "static") {
    if (plane.builtAt) body += row("Image built", escapeHTML(plane.builtAt));
    body += `<ul>${(plane.trees || []).map((tree) => {
      const ok = String(tree.httpCode).startsWith("2");
      const tone = appTone(ok ? "running" : "stopped");
      return `<li><span class="t-${tone}">●</span> <b>${escapeHTML(tree.tree)}</b>
        <span class="t-${tone}">HTTP ${escapeHTML(String(tree.httpCode))}</span><br>
        <a class="v url" href="${escapeAttr(tree.url)}" target="_blank" rel="noreferrer">${escapeHTML(tree.url)}</a></li>`;
    }).join("")}</ul>`;
  }
  return `<h3>🧩 APP PLANE — WHAT IS RUNNING INSIDE</h3>${body}`;
}

/* THE HANDLES — how you talk to this container, in the two ways there are.
 * FETCHED AFTER THE PANE IS PAINTED: the bus half holds a subscription open for
 * a settle window, and folding it into /api/container would put four seconds
 * between clicking a card and reading its diagnosis.
 * A SECTION THAT SAYS WHY IT IS EMPTY. Every other block is drawn only when it
 * has content; this one is always drawn, because the whole reason it exists is
 * somebody opening a container and finding no sign of an API — "no routes" and
 * "nobody asked" look identical as a blank space. */
function surfaceHTML(surface) {
  const api = surface && surface.api;
  const bus = surface && surface.bus;
  let html = `<h3>🔧 API — HOOKS &amp; HANDLES</h3>`;

  if (!api) {
    html += row("HTTP", "no answer from api.sh for this container.", "dim");
  } else if (!api.routes || !api.routes.length) {
    html += row("HTTP", escapeHTML(api.reason || api.error || "no route table"), "dim");
  } else {
    /* WHERE THEY CAME FROM: `declared` is the service own table, `404` its
     * refusal read for the paths it names, `self-describing` an NMOS base path
     * answering with its children. A reader who knows which knows how much to
     * trust a missing row. */
    if (api.source) html += row("Read from", `${escapeHTML(api.source)} <span class="dim">(${escapeHTML(api.how || "")})</span>`, "url");
    if (api.note)   html += row("Note", escapeHTML(api.note), "dim");
    html += `<ul class="routes">${api.routes.map((route) => {
      /* A VERB IS NEVER A LINK. `POST /agents/<id>/stop` silences a node
       * telemetry, and the GET/POST split this package is built on would mean
       * nothing if the pane offered the POSTs as things to click. */
      const handle = route.state === "open" && !route.path.includes("<")
        ? `<a class="v url" href="${escapeAttr(route.uri)}" target="_blank" rel="noreferrer">${escapeHTML(route.path)}</a>`
        : `<span class="v">${escapeHTML(route.path)}</span>`;
      return `<li><b class="verb verb-${escapeAttr(route.method.toLowerCase())}">${escapeHTML(route.method)}</b>
        ${handle}${route.what ? `<br><span class="v dim">&nbsp;&nbsp;&nbsp;${escapeHTML(route.what)}</span>` : ""}</li>`;
    }).join("")}</ul>`;
  }

  html += `<h3>📡 BUS — TOPICS THIS CONTAINER PUBLISHES</h3>`;
  if (!bus) {
    html += row("Bus", "no answer from topics.sh for this container.", "dim");
    return html;
  }
  if (bus.error) {
    html += row("Bus", escapeHTML(bus.error), "t-hot");
    return html;
  }
  html += row("Census", `${escapeHTML(bus.broker || "")} · listened ${escapeHTML(String(bus.observedSeconds))}s · ${(bus.topics || []).length} topic(s)`, "dim");
  if (!(bus.topics || []).length) {
    /* MQTT cannot tell a subscriber who published, so this is a real answer
     * and not a failure: nothing in the window named this container. */
    html += row("Topics", "nothing on the bus named this container as its publisher.", "dim");
    return html;
  }
  html += `<ul class="topics">${bus.topics.map((topic) => {
    const tone = busTone(topic.state);
    return `<li><span class="t-${tone}">●</span> <span class="v">${escapeHTML(topic.topic)}</span>
      <span class="t-${tone}">${escapeHTML(topic.state)}</span><br>
      <span class="v dim">&nbsp;&nbsp;&nbsp;${escapeHTML(topic.messages + " message(s) · " + topic.bytes + " B")}${
        topic.identity ? escapeHTML(` · ${topic.identityField}=${topic.identity}`) : " · nothing in the payload named a publisher"}</span></li>`;
  }).join("")}</ul>`;
  return html;
}

/* WHAT THIS CONTAINER IS, AND WHY THE BENCH NEEDS IT.
 * THE ONLY BLOCK ON THIS PANE THAT IS NOT A MEASUREMENT, and drawn FIRST for
 * that reason: everything under it says how the container is, which is not
 * readable to somebody who does not yet know what it is for.
 * A SECTION THAT SAYS WHY IT IS EMPTY, the rule surfaceHTML() follows: a
 * container with no purpose.sh entry is printed as exactly that, naming the
 * file, because that is fixed by writing four lines in one table. */
function purposeHTML(purpose, name) {
  let html = `<h3>📘 WHAT THIS CONTAINER IS &amp; WHY IT IS NEEDED</h3>`;
  if (!purpose) {
    return html + row("Purpose",
      `no entry in 'docker scripts/purpose.sh' for ${escapeHTML(name)} — add one there, beside its stack.`,
      "dim");
  }
  html += `<div class="role">${escapeHTML(purpose.role)}</div>`;
  html += `<p class="purpose">${escapeHTML(purpose.what)}</p>`;
  html += `<p class="purpose why"><b>Why it is needed.</b> ${escapeHTML(purpose.why)}</p>`;
  return html;
}

/* WHERE IT COMES FROM, AS LINKS. The Config row says where this box built it;
 * these rows are the GitHub homes of everything that went in. Each file links
 * into the repository that OWNS it, because one image COPYs out of several —
 * see provenance.py. A row with no URL is a path GitHub has no page for. */
function provenanceHTML(p) {
  if (!p) return "";
  const link = (url, text) => url
    ? `<a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${escapeHTML(text)} ↗</a>`
    : escapeHTML(text);
  const owner = (name) => name ? ` <small>· ${escapeHTML(name)}</small>` : "";

  let html = "";
  if (p.repository) {
    const branch = p.repository.branch ? ` <small>@ ${escapeHTML(p.repository.branch)}</small>` : "";
    html += row("GitHub", link(p.repository.url, p.repository.url || p.repository.name) + branch,
                p.repository.url ? "url" : "dim");
  }

  html += `<h3>🧬 WHAT MAKES &amp; INFLUENCES IT</h3>`;
  if (!p.made_by.length && !p.images.length) {
    return html + row("Sources", "nothing in this checkout declares it", "dim");
  }
  html += p.made_by.map((f) =>
    row(f.role, link(f.url, f.path) + owner(f.repository), f.url ? "url" : "dim")).join("");
  html += p.images.map((i) =>
    row(p.built_here ? "Base image" : "Image", link(i.url, i.path), i.url ? "url" : "dim")).join("");
  if (p.repositories.length > 1) {
    html += row("Repositories", p.repositories.map((r) => link(r.url, r.name)).join(" · "));
  }
  return html;
}

function renderDetail(detail) {
  state.detail = detail;
  $("#detail-title").textContent = `🔍 ${detail.name}`;
  $("#copy-inspect").disabled = false;
  $("#view-script").disabled = !detail.config_path;

  const s = detail.state;
  let html = purposeHTML(detail.purpose, detail.name);
  html += `<h3>🩺 DIAGNOSIS &amp; STATUS</h3>`;
  html += `<div class="diagnosis">${escapeHTML(detail.diagnosis)}</div>`;
  html += row("State", `${escapeHTML(s.status)} | Running: ${s.running} | Exit Code: ${s.exit_code}`);
  html += row("Health", escapeHTML(detail.health) + ` | Restarts: ${s.restarts} | OOM Killed: ${s.oom_killed}`);
  html += row("Created", escapeHTML(detail.created));
  const spent = state.cost && state.cost.containers && state.cost.containers[detail.name];
  if (spent) {
    html += row("Cost", `${money(spent.cost, state.cost.currency)} · ${minutesText(spent.cpu_minutes)} CPU · `
                + `${minutesText(spent.up_minutes)} up <span class="dim">(since the meter started)</span>`);
  }
  html += row("Image", escapeHTML(detail.image));

  html += planeHTML(detail.plane);

  html += `<h3>🌐 IP ADDRESSES &amp; NETWORKS USED</h3>`;
  if (!detail.networks.length) {
    html += row("Networks", "none", "dim");
  } else {
    // A host-networked container has a Networks entry with an empty IPAddress,
    // and that is correct rather than missing: it has the host addresses.
    html += detail.networks.map((net) =>
      row(net.name, net.ip ? escapeHTML(net.ip) : "host networking — the host's own addresses",
          net.ip ? "" : "dim")).join("");
  }
  if (detail.mac) html += row("MAC", escapeHTML(detail.mac), "dim");

  html += `<h3>🔌 PORTS IN USE</h3>`;
  html += detail.ports.length
    ? `<ul>${detail.ports.map((p) => `<li>${escapeHTML(p)}</li>`).join("")}</ul>`
    : row("Ports", "none published", "dim");

  html += `<h3>⚙ SERVICES RUNNING &amp; EXECUTABLE COMMANDS</h3>`;
  if (detail.entrypoint.length) html += row("Entrypoint", escapeHTML(detail.entrypoint.join(" ")), "dim");
  if (detail.command.length)    html += row("Command", escapeHTML(detail.command.join(" ")), "dim");

  html += `<h3>📄 WHAT BUILT THIS CONTAINER</h3>`;
  html += row("Config", detail.config_path ? escapeHTML(detail.config_path)
                                           : "config-path.sh could not say.",
              detail.config_path ? "path" : "dim");

  html += `<div id="surface"><h3>🔧 API — HOOKS &amp; HANDLES</h3>
             <p class="empty">Asking ${escapeHTML(detail.name)} what it answers, and listening to the bus…</p></div>`;

  $("#detail").innerHTML = html;
  renderLaunchers(detail);
  loadSurface(detail.name);
}

/* THE SECOND FETCH. Guarded on the selection because the census takes seconds,
 * and clicking across five cards would leave five answers in flight each
 * overwriting the pane of a container nobody is looking at. */
async function loadSurface(name) {
  let surface = null;
  try {
    surface = await get(`/api/surface/${encodeURIComponent(name)}`);
  } catch (err) {
    surface = { container: name, api: null, bus: { error: String(err.message || err) } };
  }
  if (state.selected !== name) return;
  const host = $("#surface");
  if (host) host.innerHTML = surfaceHTML(surface);
}

/* WHAT A CONTAINER CAN BE REACHED AT, as rows and not markup: the pane draws
 * them as buttons and the right-click menu draws them as menu rows, and two
 * copies of "which scheme is opened and which is copied" would drift. */
function launcherItems(detail) {
  const items = [];
  for (const endpoint of detail.endpoints || []) {
    const scheme = endpoint.uri.split("://")[0];
    // A mqtt:// or mysql:// handed to a browser is at best a dialog asking
    // what application to use, so these are copied and never opened.
    items.push(endpoint.kind === "open"
      ? { open: true, uri: endpoint.uri, http: scheme === "http", text: `🌐 Open ${endpoint.label} (${endpoint.uri})` }
      : { open: false, uri: endpoint.uri, text: `📋 Copy ${endpoint.label} (${endpoint.uri})` });
  }
  // A published port the endpoint table does not know about. Its own page
  // states its name; page-titles.sh fetched and remembered it, so the launcher
  // reads as a place and not as a number.
  for (const port of detail.undeclared || []) {
    const label = port.title ? `${port.title} (${port.port})` : `Open Port ${port.port}`;
    items.push({ open: true, uri: port.uri, text: `🌐 ${label}` });
  }
  return items;
}

function renderLaunchers(detail) {
  const host = $("#launchers");
  const buttons = launcherItems(detail).map((item) => item.open
    ? `<a class="btn ${item.http ? "accent" : "plain"} small" href="${escapeAttr(item.uri)}" target="_blank" rel="noreferrer">${escapeHTML(item.text)}</a>`
    : `<button class="btn teal small" data-copy="${escapeAttr(item.uri)}">${escapeHTML(item.text)}</button>`);

  const verbs = Object.entries(state.actions.container_actions)
    .filter(([key]) => key !== "logs")
    .map(([key, row]) => `<button class="btn plain small" data-cverb="${key}">${escapeHTML(row.label)}</button>`);
  verbs.push(`<button class="btn plain small" data-cverb="logs">📜 Logs</button>`);
  verbs.push(`<button class="btn plain small ping" id="ping-device" title="Find the device behind this card and knock on the wire">📡 Ping</button>`);

  if (detail.name === "Netbox-App") {
    buttons.unshift(`<span class="btn plain small" style="border-color: #ffb74d; color: #ffb74d; font-weight: bold;">🔑 Dev Login: APKaudio / APKaudio1234!</span>`);
  }

  host.hidden = false;
  host.innerHTML = `<span class="lab">🚀 Launchers:</span>${buttons.join("")}
                    <span class="lab">· This container:</span>${verbs.join("")}`;

  $$("[data-copy]", host).forEach((button) => {
    button.onclick = () => navigator.clipboard.writeText(button.dataset.copy);
  });
  $$("[data-cverb]", host).forEach((button) => {
    button.onclick = () => runContainerAction(button.dataset.cverb, detail.name, button);
  });
  const pingButton = $("#ping-device", host);
  pingButton.onclick = () => pingDevice(detail.name, pingButton);
  // The detail pane repaints on a clock; the last answer outlives the repaint.
  const last = (state.pings ||= {})[detail.name];
  if (last) paintPing(pingButton, last);
}

/* 📡 PING THE DEVICE, NOT THE CONTAINER. The server works out where the device
 * lives — labels, a MAC through the neighbour table, mDNS — and knocks there, so
 * this answers the same for a running card, an exited one, or a bare address.
 * Green: it answered. Red: it has an address and did not. Grey: no address. */
async function pingDevice(name, button) {
  button.classList.remove("alive", "dead", "unknown");
  button.classList.add("running");
  button.disabled = true;
  button.textContent = "📡 Pinging…";
  let answer;
  try {
    answer = await get(`/api/ping/${encodeURIComponent(name)}`);
  } catch (err) {
    answer = { verdict: "unknown", target: null, tried: [String(err.message || err)] };
  }
  (state.pings ||= {})[name] = answer;
  // A repaint during the knock replaced the button; paint the one on screen.
  if (state.selected === name) paintPing($("#ping-device") || button, answer);
}

function paintPing(button, answer) {
  button.classList.remove("running", "alive", "dead", "unknown");
  button.disabled = false;
  button.classList.add(answer.verdict);
  const rtt = answer.rtt_ms != null ? ` ${Number(answer.rtt_ms).toFixed(1)} ms` : "";
  button.textContent = {
    alive: `🟢 ${answer.target}${rtt}`,
    dead: `🔴 ${answer.target} dead`,
  }[answer.verdict] || "⚪ No address";
  button.title = [
    answer.target ? `${answer.target} — found by ${answer.source}` : "No address could be found for this device.",
    answer.method ? `Probe: ${answer.method}` : "",
    ...(answer.tried || []).map((line) => `· ${line}`),
    answer.checked_at ? `Checked ${answer.checked_at} — click to ping again` : "",
  ].filter(Boolean).join("\n");
}

