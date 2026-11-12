// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the ports view.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------------------- ports */
/* WHAT IS ON 8080, AS A JOIN OF THE TWO HALVES THAT EACH KNOW HALF OF IT:
 *   · docker knows every port it has BOUND, and nothing about what answers.
 *   · endpoints.sh knows what answers and under which scheme, and it is the
 *     one copy of that table.
 * NEITHER IS SUFFICIENT ALONE, and the shortfalls are not symmetric: a bound
 * port with no endpoint row is a number with no name, while an endpoint row
 * with no bound port cannot exist at all in a table built from docker ps — the
 * BareMetal supervisor on 8100 runs network_mode: host and publishes nothing.
 * So rows are keyed on the PORT and both sides may create one.
 * A RANGE IS N PORTS, AND THE JOIN ONLY LANDS IF IT IS DRAWN AS N ROWS: docker
 * ps folds a consecutive publication into `3209-3211 → 3209-3211/tcp` while
 * endpoints.sh correctly names three different NMOS APIs. Kept folded, the
 * table drew an unnamed range row beside three named rows each saying "not
 * bound" — wrong on both halves at once.
 * SIXTY-FOUR IS THE CEILING and not a tuning knob: a container publishing
 * 1-65535 would otherwise fill this pane with sixty-five thousand rows. */
function spreadRange(text) {
  const [first, last] = String(text).split("-");
  if (last === undefined) return [first];
  const low = parseInt(first, 10), high = parseInt(last, 10);
  if (!Number.isFinite(low) || !Number.isFinite(high) || high < low || high - low > 63) {
    return [String(text)];
  }
  return Array.from({ length: high - low + 1 }, (_, step) => String(low + step));
}

/* 🌳 A TREE, NOT A TABLE: POD → CONTAINER → PORT → WHAT ANSWERS.
 * The table was keyed on the PORT, and two ports broke it: 1883 carried every
 * plugin's "public config API" endpoint under one Mosquitto row, forty lines
 * deep, and 15000 carried every discovered device's instrument socket under
 * one row forty containers wide. Keyed on the CONTAINER each of those lands
 * where it belongs — one line under its own owner — and the port becomes a
 * leaf you open to, not a row you scroll past. Same join as before: docker's
 * bindings and endpoints.sh's names, either side may create the port node.
 * A port docker binds for more than one container says so on the node. */
function portTree() {
  const containers = new Map();
  const nodeFor = (name, info) => {
    if (!containers.has(name)) {
      containers.set(name, { name, ports: new Map(), ...info });
    }
    return containers.get(name);
  };
  const portFor = (node, port, proto) => {
    const key = `${port}/${proto}`;
    if (!node.ports.has(key)) {
      node.ports.set(key, { port, proto, sort: parseInt(port, 10) || 0, targets: [], endpoints: [] });
    }
    return node.ports.get(key);
  };
  const infoOf = (container, group) => ({
    leaf: container.leaf || container.name, stack: group.label, hue: group.hue || "",
    hostNetworked: container.network_mode === "host",
  });

  // How many containers docker binds each host port for — a clash shows on the node.
  const owners = new Map();
  for (const group of state.snapshot?.groups || []) {
    for (const container of group.containers) {
      const node = nodeFor(container.name, infoOf(container, group));
      for (const text of container.published || []) {
        // `3212 → 3212/tcp`, and `3209-3211 → 3209-3211/tcp` for a range.
        const parsed = /^([\d-]+)\s*→\s*([\d-]+)\/(\w+)$/.exec(text.trim());
        if (!parsed) continue;
        const hosts = spreadRange(parsed[1]);
        const targets = spreadRange(parsed[2]);
        hosts.forEach((port, index) => {
          // Docker maps a range one-for-one and in order; a mismatched pair is
          // said whole rather than paired wrongly.
          portFor(node, port, parsed[3]).targets.push(
            `${targets.length === hosts.length ? targets[index] : parsed[2]}/${parsed[3]}`);
          const key = `${port}/${parsed[3]}`;
          owners.set(key, (owners.get(key) || new Set()).add(container.name));
        });
      }
    }
  }

  for (const endpoint of state.endpoints || []) {
    // THE AUTHORITY, PARSED THE WAY api.undeclared_ports() PARSES IT and not
    // with `new URL`: half of these are mqtt:// and mysql://, and one carries
    // credentials whose FIRST colon-and-digits is not a port. Between :// and
    // the next /, drop anything before an @, the port follows the last colon.
    const authority = ((endpoint.uri || "").split("://")[1] || "").split("/")[0].split("@").pop();
    const found = authority.includes(":") ? /^(\d+)$/.exec(authority.split(":").pop()) : null;
    if (!found) continue;
    // A container docker does not know is still drawn, under its own heading.
    const node = containers.get(endpoint.container)
      || nodeFor(endpoint.container, { leaf: endpoint.container, stack: "", hue: "", hostNetworked: false });
    // Named for a port docker bound over TCP: an endpoint joins the tcp node.
    portFor(node, found[1], "tcp").endpoints.push(endpoint);
  }

  // Pods by name, containers by the name the card shows, ports by number.
  const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
  const pods = new Map();
  for (const node of containers.values()) {
    if (!node.ports.size) continue;
    node.portList = [...node.ports.values()].sort((a, b) => a.sort - b.sort || a.proto.localeCompare(b.proto));
    for (const p of node.portList) {
      const bound = owners.get(`${p.port}/${p.proto}`) || new Set();
      p.shared = p.targets.length ? Math.max(0, bound.size - 1) : 0;
      // SOMEONE ELSE'S PORT: every plugin names its config API at
      // mqtt://…:1883, which is the broker's binding, not the plugin's.
      // That is "reached through Mosquitto", not "not bound".
      p.via = p.targets.length ? [] : [...bound].map((name) => containers.get(name)?.leaf || name);
    }
    const pod = node.stack || "not on this box";
    if (!pods.has(pod)) pods.set(pod, { label: pod, hue: node.hue, containers: [] });
    pods.get(pod).containers.push(node);
  }
  const list = [...pods.values()].sort((a, b) => byName(a.label, b.label));
  for (const pod of list) pod.containers.sort((a, b) => byName(a.leaf, b.leaf));
  return list;
}

/* One endpoint's link: open it, copy it, or say it is down. */
function endpointOpenHTML(e) {
  if (e.kind === "open") {
    return e.state === "up"
      ? `<a href="${escapeAttr(e.uri)}" target="_blank" rel="noreferrer">🌐 open ↗</a>`
      // LISTED, NOT OPENED, the Web Pages menu rule: a stopped container behind
      // a link produces a browser error page, which reads as a broken SITE.
      : `<span class="down">⏸️ ${escapeHTML(e.state)}</span>`;
  }
  return `<button class="linky" data-copy="${escapeAttr(e.uri)}" title="${escapeAttr(e.uri)}">📋 copy URI</button>`;
}

/* NOTHING NAMED IT, SO THE SCHEME IS A GUESS AND SAYS SO. The port is docker's
 * and real; the http:// in front of it is this page's assumption. */
function guessOpenHTML(port) {
  const guess = `http://${location.hostname}:${String(port).split("-")[0]}/`;
  return `<a class="guess" href="${escapeAttr(guess)}" target="_blank" rel="noreferrer"
             title="No endpoint is declared for this port — docker has it bound, but the http:// is this page's guess.">🔎 try http ↗</a>`;
}

/* WHICH BRANCHES ARE OPEN, kept across redraws: every scan rebuilds this pane,
 * and a tree that snapped shut every few seconds could not be read. Pods start
 * open, containers start closed (their ports are on the summary line). */
const portTreeOpen = new Map();
const isOpen = (key, fallback) => (portTreeOpen.has(key) ? portTreeOpen.get(key) : fallback);

function renderPorts() {
  const host = $("#ports");
  const pods = portTree();
  if (!pods.length) {
    host.innerHTML = `<p class="empty">Nothing is publishing a port, and endpoints.sh named
       no address either.</p>`;
    return;
  }

  let portCount = 0, named = 0, containerCount = 0;
  const podHTML = pods.map((pod) => {
    const podKey = `pod:${pod.label}`;
    const podPorts = pod.containers.reduce((n, c) => n + c.portList.length, 0);
    const containersHTML = pod.containers.map((node) => {
      containerCount++;
      const key = `c:${node.name}`;
      const chips = node.portList.map((p) =>
        `<span class="chip${p.endpoints.length ? "" : " unnamed"}">${escapeHTML(p.port)}</span>`).join("");
      const portsHTML = node.portList.map((p) => {
        portCount++;
        if (p.endpoints.length) named++;
        const target = p.targets.length
          ? `<span class="target">→ ${escapeHTML([...new Set(p.targets)].join(", "))}</span>`
          : p.via.length
            ? `<span class="target via">via ${escapeHTML(p.via.join(", "))}</span>`
            : `<span class="down">${node.hostNetworked ? "host network" : "not bound"}</span>`;
        const shared = p.shared ? `<span class="shared" title="docker binds this host port for ${p.shared} other container(s) too">⚠ shared ×${p.shared + 1}</span>` : "";
        const leaves = p.endpoints.length
          ? p.endpoints.map((e) => `
              <li class="ep"><span class="what">${escapeHTML(e.title ? `${e.title} — ${e.label}` : e.label)}</span>
                <span class="open">${endpointOpenHTML(e)}</span></li>`).join("")
          : `<li class="ep"><span class="what unnamed">unnamed — endpoints.sh declares nothing here</span>
               <span class="open">${p.targets.length ? guessOpenHTML(p.port) : ""}</span></li>`;
        return `
          <li class="port-node">
            <div class="port-line"><span class="port">${escapeHTML(p.port)}<small>/${escapeHTML(p.proto)}</small></span>
              ${target}${shared}</div>
            <ul>${leaves}</ul>
          </li>`;
      }).join("");
      return `
        <li><details data-key="${escapeAttr(key)}"${isOpen(key, false) ? " open" : ""}>
          <summary><span class="who" data-container="${escapeAttr(node.name)}">${escapeHTML(node.leaf)}</span>
            ${node.hostNetworked ? `<small class="net">host net</small>` : ""}
            <span class="chips">${chips}</span></summary>
          <ul>${portsHTML}</ul>
        </details></li>`;
    }).join("");
    return `
      <details class="pod" data-key="${escapeAttr(podKey)}"${isOpen(podKey, true) ? " open" : ""}
               style="--group: ${escapeAttr(pod.hue || "#6f7480")}">
        <summary><span class="swatch"></span><b>${escapeHTML(pod.label)}</b>
          <small>${pod.containers.length} container(s) · ${podPorts} port(s)</small></summary>
        <ul>${containersHTML}</ul>
      </details>`;
  }).join("");

  host.innerHTML = `
    <div class="port-tree-bar">
      <button class="btn small plain" data-tree="open">Expand all</button>
      <button class="btn small plain" data-tree="close">Collapse all</button>
    </div>
    <div class="port-tree">${podHTML}</div>
    <p class="note wide">${portCount} port(s) on ${containerCount} container(s) — ${named} named by
       endpoints.sh, the rest bound by docker with nothing declaring what they are. <b>not bound</b>
       is an address endpoints.sh knows and docker publishes no port for; <b>host network</b> is a
       container that listens on the host directly, so docker has nothing to publish.</p>`;

  $$("details[data-key]", host).forEach((d) => {
    d.ontoggle = () => portTreeOpen.set(d.dataset.key, d.open);
  });
  $$("[data-tree]", host).forEach((button) => {
    button.onclick = () => {
      const open = button.dataset.tree === "open";
      $$("details[data-key]", host).forEach((d) => { portTreeOpen.set(d.dataset.key, open); d.open = open; });
    };
  });
  $$("[data-container]", host).forEach((cell) => {
    cell.onclick = (event) => { event.preventDefault(); select(cell.dataset.container); };
  });
  $$("[data-copy]", host).forEach((button) => {
    button.onclick = () => navigator.clipboard.writeText(button.dataset.copy);
  });
}

