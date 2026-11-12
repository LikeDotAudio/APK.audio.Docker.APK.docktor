// Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
// MIT Licence. Full text in LICENSE at the root.
// DockTor's client — the donuts view.
// One of the classic scripts index.html loads in order (js/core.js first,
// manager.js last); they share one global scope.

/* ------------------------------------------------------------------ donuts */
/* THE SLICES ARE THE STACK COLOUR, not a colour of this file: `hue` comes down
 * per group from palette.hues_for(), the same table the group headings and card
 * edges spend. Members of one stack are separated by OPACITY rather than by a
 * hue of their own — four Netbox containers in four unrelated colours hide the
 * fact that Netbox is the answer. */
function sliceRows(valueOf) {
  const rows = [];
  for (const group of state.snapshot?.groups || []) {
    let within = 0;
    for (const container of group.containers) {
      const sample = state.resources[container.name];
      if (!sample) continue;
      const value = valueOf(sample);
      if (!(value > 0)) continue;
      rows.push({
        name: container.name,
        leaf: container.leaf || container.name,
        stack: group.label,
        hue: group.hue || "",
        shade: 1 - Math.min(within, 4) * 0.17,
        value,
      });
      within += 1;
    }
  }
  return rows.sort((first, second) => second.value - first.value);
}

/* A RING WITH FORTY SLICES IS A COLOUR WHEEL. Ten named and the rest summed is
 * the reading that survives a bench this size, and the tail is kept as a slice
 * rather than dropped: a ring whose slices do not add up to its own centre
 * number is worse than one with a grey wedge in it. */
function rollUpTail(rows, keep = 10) {
  if (rows.length <= keep) return rows;
  const tail = rows.slice(keep);
  return [...rows.slice(0, keep), {
    name: "", leaf: `…and ${tail.length} more`, stack: "", hue: "#6f7480", shade: 1,
    value: tail.reduce((sum, row) => sum + row.value, 0), rolled: true,
  }];
}

const RING = { radius: 48, width: 18 };
const RING_LENGTH = 2 * Math.PI * RING.radius;

function donutHTML(rows, centre, centreNote, format) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  let travelled = 0;
  const arcs = rows.map((row) => {
    const length = (row.value / total) * RING_LENGTH;
    // A HAIRLINE, NOT A ROUND CAP: two touching slices of one stack hue read as
    // one slice, and stroke-linecap: round separates them by overlapping the
    // neighbour, which moves the boundary rather than showing it.
    const drawn = Math.max(length - 1.4, 0.5);
    const arc = `<circle r="${RING.radius}" cx="60" cy="60" fill="none"
        stroke="${escapeAttr(row.hue || "#6f7480")}" stroke-opacity="${row.shade.toFixed(2)}"
        stroke-width="${RING.width}"
        stroke-dasharray="${drawn.toFixed(2)} ${(RING_LENGTH - drawn).toFixed(2)}"
        stroke-dashoffset="${(-travelled).toFixed(2)}" transform="rotate(-90 60 60)"
      ><title>${escapeHTML(row.name || row.leaf)} — ${escapeHTML(format(row.value))}</title></circle>`;
    travelled += length;
    return arc;
  }).join("");

  const legend = rows.map((row) => `
    <li${row.name ? ` data-container="${escapeAttr(row.name)}"` : ""}${row.rolled ? ' class="rolled"' : ""}>
      <span class="swatch" style="background: ${escapeAttr(row.hue || "#6f7480")};
                                  opacity: ${row.shade.toFixed(2)}"></span>
      <span class="who" title="${escapeAttr(row.name || row.leaf)}"
        >${escapeHTML(row.leaf)}${row.stack ? `<small> · ${escapeHTML(row.stack)}</small>` : ""}</span>
      <b>${escapeHTML(format(row.value))}</b>
      <span class="share">${((row.value / total) * 100).toFixed(1)}%</span>
    </li>`).join("");

  return `
    <div class="ring">
      <svg viewBox="0 0 120 120" role="img" aria-label="${escapeAttr(centre)} in ${rows.length} slice(s)">
        <circle class="track" r="${RING.radius}" cx="60" cy="60" fill="none"
                stroke-width="${RING.width}"/>
        ${arcs}
      </svg>
      <div class="centre"><b>${escapeHTML(centre)}</b><span>${escapeHTML(centreNote)}</span></div>
    </div>
    <ol class="legend">${legend}</ol>`;
}

function renderDonuts() {
  const host = $("#donuts");
  const samples = Object.values(state.resources);
  if (!samples.length) {
    host.innerHTML = `<p class="empty">No stats sample yet — docker stats reports only
       RUNNING containers, so an empty bench draws no ring.</p>`;
    return;
  }

  // COUNTED BEFORE THE ROLL-UP, drawn after it: the heading says how many
  // containers are in the total, and the ring names ten and sums the rest.
  // Counting drawn slices reported eleven containers on a bench of twenty-four,
  // and the eleventh was the word "more".
  const cpuAll = sliceRows((row) => percent(row.cpu_percent));
  const ramAll = sliceRows((row) => bytes((row.memory || "").split("/")[0]));
  const cpu = rollUpTail(cpuAll);
  const ram = rollUpTail(ramAll);
  const cpuTotal = cpuAll.reduce((sum, row) => sum + row.value, 0);
  const ramTotal = ramAll.reduce((sum, row) => sum + row.value, 0);

  // THE IDLE HALF, drawable because something now carries the core count.
  // Every slice above is in docker units, where one fully busy core is 100%, so
  // the box in those units is cores × 100 and the wedge is the subtraction.
  // state.hostCpus is the daemon own NCPU — NOT nproc and not the browser
  // hardwareConcurrency, which answer about the wrong machine. Zero means the
  // server has not said, and the ring falls back to the containers share of
  // each other, captioned.
  const cores = state.hostCpus;
  const boxCPU = cores * 100;
  // AND IT IS NOT CALLED "IDLE": everything on this box that is not in a
  // container — the desktop, a cargo build, a terminal manager — is inside this
  // wedge, and docker can see none of it.
  const spare = Math.max(boxCPU - cpuTotal, 0);
  const cpuRing = cores
    ? [...cpu, {name: "", leaf: "not in containers", stack: "", hue: "#6f7480",
                // `rolled` is the legend DIM-AND-UNCLICKABLE style, for the
                // reason the tail needs it: not a container you can open.
                shade: 1, value: spare, rolled: true}]
    : cpu;
  const boxShare = boxCPU ? (cpuTotal / boxCPU) * 100 : 0;
  // THE HOST OWN RAM, ASKED FOR FIRST AND INFERRED ONLY IF NOBODY ANSWERED.
  // The inference alone was: docker reports an UNCONSTRAINED container limit as
  // the whole machine memory, so the widest limit in the sample IS the box —
  // which holds only while nothing sets a limit. One mem_limit: makes it a
  // CONTAINER limit, and the ring then divides by 2 GiB on a 32 GiB box and
  // calls an idle bench 60% full with nothing on screen to say it moved.
  // state.hostMemory is the daemon own MemTotal, which no compose file shifts.
  // THE INFERENCE STAYS as the fallback for a docker info that will not answer.
  const sampledRAM = Math.max(0, ...samples.map((row) => bytes((row.memory || "").split("/")[1])));
  const boxRAM = state.hostMemory || sampledRAM;

  host.innerHTML = `
    <div class="donut">
      <h3>⚙️ CPU — ${cores ? `${boxShare.toFixed(1)}% of ${cores} cores` : `${cpuTotal.toFixed(1)}%`}
          across ${cpuAll.length} container(s)</h3>
      ${cpuTotal > 0
        ? donutHTML(cpuRing,
                    cores ? `${boxShare.toFixed(1)}%` : `${cpuTotal.toFixed(1)}%`,
                    cores ? `of ${cores} cores on the box` : "summed · 100% = one core",
                    (value) => `${value.toFixed(2)}%`)
        : `<p class="empty">Every container is reporting 0.00% — nothing on this bench is busy.</p>`}
      <p class="note">${cores
        ? `docker counts ONE FULL CORE as 100%, so the <b>${cpuTotal.toFixed(1)}%</b> these
           containers report is ${boxShare.toFixed(1)}% of the ${cores} cores
           <code>docker info</code> says this box has — and the grey wedge is the rest of it.
           That wedge is NOT idle silicon: everything on this machine that is not in a container
           is in it, and docker cannot see any of it.`
        : `docker counts ONE FULL CORE as 100%, so this total is not a share of the box: on an
           8-core host it can reach 800% before anything is saturated. The ring divides what the
           containers are using between them; it cannot draw the idle half, because the server
           did not report a core count on this sample and a denominator this page invented would
           be the one number here nobody could check.`}</p>
    </div>

    <div class="donut">
      <h3>🧠 RAM — ${humanBytes(ramTotal)}${boxRAM ? ` of ${humanBytes(boxRAM)}` : ""} across ${ramAll.length} container(s)</h3>
      ${ramTotal > 0
        ? donutHTML(ram, humanBytes(ramTotal), boxRAM ? `of ${humanBytes(boxRAM)} on the box` : "in containers",
                    humanBytes)
        : `<p class="empty">No container is holding measurable memory.</p>`}
      <p class="note">The whole ring is what the CONTAINERS hold — ${boxRAM
        ? `${((ramTotal / boxRAM) * 100).toFixed(1)}% of the ${humanBytes(boxRAM)} ${state.hostMemory
             ? "<code>docker info</code> says this box has"
             : `docker reports as the limit for an unconstrained container, which is the host's
                own RAM only while no container in this sample sets a <code>mem_limit:</code> —
                the server did not report a host total on this sample`}`
        : "the host total was not in this sample"}. Everything else on the box is outside
         docker's view and therefore outside this ring.</p>
    </div>

    ${state.meters ? "" : `
      <p class="note wide">⏱ These numbers are as old as the last scan
         (${escapeHTML($("#scan-state").textContent || "—")}). Press
         <b>📈 Live Resources</b> in the toolbar to put them on the five-second sample.</p>`}`;

  // A slice is a container, and the pane on the right is what a container is
  // FOR here. Same click the card grid gives.
  $$("[data-container]", host).forEach((row) => {
    row.onclick = () => select(row.dataset.container);
  });
}

