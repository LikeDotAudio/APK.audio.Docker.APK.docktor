# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""🔌 The manager as data. Every question the window used to answer, as JSON.

OWNS the route table: what may be asked, what may be done, the shape of each
answer. Opens no socket, writes no HTML — serve.py is the transport, web/ the
client, both replaceable without touching this file.
DOES NOT OWN docker. Every verb is one executable file in
`DockTor/SRC/docker scripts/`. No compose command, no format string,
no port, no container name here.
THE READ / ACT SPLIT IS THE SAFETY MODEL, enforced by the two tables below:
serve.py refuses a READ over POST and an ACTION over GET, so a prefetch, a
crawler or an <img src> elsewhere cannot stop a container.
ONE ACTION AT A TIME, AND THE REST WAIT IN LINE. ACTION_LOCK is held for a
whole run; a verb that arrives while it is held — or while anything is already
waiting — goes into command_queue.QUEUE and runs when the bench is free. Every
hand that orders a verb (a press, a countdown, launch.sh) shares that line, and
GET /api/queue shows it, so nothing the automation is about to do is hidden.
EXCEPT `down` and `panic`, which carry `preempts`: they EMPTY the line, cancel
the holder, wait, then run. A remount that fires the moment after a panic is
the opposite of what the panic asked for.
ONE PACKAGE, CUT BY ROUTE GROUP, and every name is still api.<name>:
    instance    API_VERSION and who is answering
    actions     what may be done: the action tables and ACTION_LOCK
    grid        which containers are ours, and snapshot() (/api/containers)
    containers  stacks, staleness, resources, one container, endpoints, config
    storage     the volumes tab and the cost meter
    (here)      the label endpoints, the route table, chat, run_action, the
                queue and health — every call a test stubs by patching api.<x>
                stays in this module so the patch still reaches its caller.
"""

import os
import re
import json
import time
import socket
import threading

from ..paths import DOCKERS_DIRECTORY, DOCKER_SCRIPTS_DIRECTORY, REPOSITORY_ROOT
from ..bus import (emit, BROKER_HOST, BROKER_PORT, CONTRACT_ROOT, DOCUMENT_VERSION,
                   contract_topic, publish as bus_publish)
from .. import palette
from ..runner import (run_management_script, cancel_running_scripts,
                      cancel_epoch, running_scripts)
from ..readers import (read_containers, read_container_apps, read_app_plane,
                       read_page_titles, sample_resources, inspect_container_json,
                       read_container_api, read_bus_topics, read_stacks,
                       read_container_purpose, read_stale_images, read_host,
                       read_host_disk, read_volumes, read_volume_history,
                       record_volume_sample, storage_directory,
                       VOLUME_SAMPLE_SECONDS)
from ..diagnose import (diagnose_state, health_status, port_mappings,
                        network_addresses, service_endpoints, configuration_path)
from ..report import publish_refresh_status, run_reported
from ..command_queue import CommandQueue
from ..provenance import container_provenance
from ..readers import watchdog_active
from ..ping import ping as ping_device

from .instance import (API_VERSION, INSTANCE)
from .actions import (ACTIONS, MANAGER_CONTAINER, BROKER_CONTAINER, PROTECTED_CONTAINERS,
                      CONTAINER_ACTIONS, STACK_ACTIONS, ACTION_LOCK, QUEUED, QUEUE_OUTPUT,
                      PREEMPT_WAIT_SECONDS, confirmations, action_table)
from .grid import (NAME_HINTS, _compose_files, declared_projects, is_ours, _group_stack,
                   snapshot)
from .containers import (stacks, staleness, published_ports, resources, container_detail,
                         undeclared_ports, endpoints, config_script)
from .storage import (volumes, cost, set_cost)


def label_endpoints_from(containers):
    """[{container, stack, kind, url, label, purpose, running}] from endpoints.sh
    --labels output: one row per `audio.apk.endpoint.<n>` label, in label order.
    `stack` is the compose stack folder (the parent of the working_dir's
    Docker/), else the grid's group of the name."""
    rows = []
    for c in containers or []:
        labels = c.get("labels") or {}
        workdir = (labels.get("com.docker.compose.project.working_dir") or "").rstrip("/")
        stack = (os.path.basename(os.path.dirname(workdir)) if os.path.basename(workdir) == "Docker"
                 else os.path.basename(workdir)) or palette.group_of(c.get("name", ""))
        keys = sorted((k for k in labels if k.startswith("audio.apk.endpoint.")),
                      key=lambda k: (len(k), k))
        for key in keys:
            parts = " ".join(str(labels[key]).split()).split(" ", 2)
            if len(parts) < 2 or parts[0] not in ("open", "copy"):
                continue
            rows.append({"container": c.get("name", ""), "stack": stack, "kind": parts[0],
                         "url": parts[1], "label": parts[2] if len(parts) > 2 else "",
                         "purpose": labels.get("audio.apk.purpose", ""),
                         "running": bool(c.get("running"))})
    return rows


def label_endpoints(quiet=True):
    """GET /api/endpoints/labels — the label-driven endpoint list, read-only."""
    code, output = run_management_script("endpoints.sh", ["--labels"], quiet=quiet)
    try:
        containers = json.loads(output) if code == 0 else []
    except ValueError:
        containers = []
    return label_endpoints_from(containers)


# ---------------------------------------------------------------------------
# Here and not in serve.py because this module owns the route table and serve.py
# is the transport. The dispatcher reads these paths and check_manager_routes.py
# fails the build when the two disagree — a route table nothing checks gets
# believed after it stops being true.
# SERVED at GET /api/routes, because the manager draws a handles pane per
# container and the manager is a container: every other row there is a service
# describing itself, so api.sh needs no special case for this box.
# ---------------------------------------------------------------------------
ROUTES = (
    {"method": "GET", "path": "/api/health",
     "what": "the manager's own account of itself — answers before docker is asked"},
    {"method": "GET", "path": "/api/routes", "what": "this table"},
    {"method": "GET", "path": "/api/palette", "what": "the status colours and role emoji"},
    {"method": "GET", "path": "/api/actions",
     "what": "every verb the client may offer, with its label and its confirm text"},
    {"method": "GET", "path": "/api/containers",
     "what": "every container with its meters and app plane (&apps=0 for the fast scan)"},
    {"method": "GET", "path": "/api/resources",
     "what": "one docker stats sample, and the host core count and total RAM "
             "its percentages and byte totals are a share of"},
    {"method": "GET", "path": "/api/stacks",
     "what": "every stack the compose files DECLARE, whether its containers are "
             "here, which of them exited and were not restarted, whether any verb "
             "on this page can bring it back, and how full the disk under them is"},
    {"method": "GET", "path": "/api/staleness",
     "what": "whether each stack's image was built after the files its "
             "Dockerfile COPYs were last written -- a container can be ok and stale at once"},
    {"method": "GET", "path": "/api/endpoints", "what": "every address the ecosystem answers on"},
    {"method": "GET", "path": "/api/endpoints/labels",
     "what": "the label-driven endpoint list: [{container, stack, kind, url, label, purpose, running}]"},
    {"method": "GET", "path": "/api/volumes",
     "what": "every volume with its size, the four docker totals, the disk "
             "under them and the sampled history of all of it (&hours=, &fast=1)"},
    {"method": "GET", "path": "/api/cost",
     "what": "the CPU cost meter: CPU-minutes and container up-minutes since it "
             "started, charged at the price per CPU-minute in force when burned"},
    {"method": "GET", "path": "/api/log", "what": "the execution log's tail (&n=)"},
    {"method": "GET", "path": "/api/stream", "what": "the execution log as Server-Sent Events"},
    {"method": "GET", "path": "/api/container/<name>",
     "what": "one container in full — diagnosis, ports, networks, app plane, inspect"},
    {"method": "GET", "path": "/api/surface/<name>",
     "what": "one container's HTTP routes and the bus topics it is publishing"},
    {"method": "GET", "path": "/api/ping/<name>",
     "what": "locate the device behind a card and knock on the wire: alive, dead or unknown"},
    {"method": "GET", "path": "/api/config-script/<name>",
     "what": "the compose file or Dockerfile that built it, and its text"},
    {"method": "GET", "path": "/api/queue",
     "what": "the command queue: what is running, what is waiting in line and "
             "the last orders that finished, with who ordered each"},
    {"method": "POST", "path": "/api/queue/cancel",
     "what": "take one waiting order ({id}) out of the line before it runs"},
    {"method": "POST", "path": "/api/chat", "what": "one line onto the bus"},
    {"method": "POST", "path": "/api/cost",
     "what": "set the price per CPU-minute from now on ({price_per_cpu_minute}), "
             "or zero the meter ({reset: true})"},
    {"method": "POST", "path": "/api/log/clear", "what": "clear the execution log"},
    {"method": "POST", "path": "/api/action/<key>",
     "what": "run one verb from ACTIONS, from CONTAINER_ACTIONS when a "
             "container is named, or from STACK_ACTIONS when a stack is. "
             "ONE AT A TIME — a verb that cannot run now is queued and runs "
             "when the bench is free"},
)


def routes():
    """What this manager answers on, in the shape api.sh reads."""
    return {"component": "APK.audio DockTor API",
            "routes": [dict(row) for row in ROUTES]}


def ping(name):
    """Is the device behind a card on the wire? ping.py decides; the container's
    own state is never consulted, so this answers for exited and absent ones too."""
    answer = ping_device(name)
    emit("DEVICE_PING", {"container": name, "target": answer["target"],
                         "verdict": answer["verdict"], "method": answer["method"]})
    return answer


def surface(name, quiet=True):
    """One container HANDLES: the routes it answers, the topics it publishes.

    Two measurements fetched together because the pane asks one question — how
    do I talk to this thing — of which HTTP and the bus are the halves.
    NOT part of container_detail(): the census costs a settle window and the
    detail pane is fetched on every card click, so the client paints the detail
    and fills this in beneath it.
    """
    api_document = read_container_api(name, quiet=quiet).get(name)
    bus_document = read_bus_topics(name, quiet=quiet).get(name)
    return {
        "container": name,
        # None rather than {} on either half: "answers no HTTP" and "the
        # reader would not run" are different facts.
        "api": api_document,
        "bus": bus_document,
    }


# ---------------------------------------------------------------------------
# CHAT. One line onto the bus from whoever is at the manager. Four lines and one
# topic; the Tkinter Toplevel it replaces was 60 lines of window around them,
# with a scrollback nothing persisted or read. The bus is the record.
# THE WORDS THAT MEAN PANIC ARE REPORTED, NOT ACTED ON: the flag comes back and
# the client offers the panic confirm, but a text field that can take the
# ecosystem down without a dialog is one somebody empties by accident.
# ---------------------------------------------------------------------------
CHAT_TOPIC = contract_topic("systemChat", f"{CONTRACT_ROOT}/System/Chat")
PANIC_WORDS = ("panic", "sos", "stop")


def chat(message):
    """Publish one chat line to the bus. Says whether it sounded like a panic."""
    text = (message or "").strip()
    if not text:
        return {"ok": False, "error": "Nothing to say."}
    payload = {"sender": "USER_CHAT", "message": text,
               "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    # bus.py's own event session — its broker, its credentials — not a second
    # paho connection of this module's (2026-10-30 audit, DockTor #5).
    published = bus_publish(CHAT_TOPIC, json.dumps(payload))
    if not published:
        emit("CHAT_PUBLISH_FAILED", {"topic": CHAT_TOPIC,
                                     "error": f"no broker at {BROKER_HOST}:{BROKER_PORT}"})
    emit("CHAT", payload)
    return {"ok": True, "topic": CHAT_TOPIC, "published": published,
            "sounds_like_panic": text.lower() in PANIC_WORDS}


def run_action(key, name=None, extra=(), on_line=None, scope="container",
               ordered_by=None):
    """Run one verb from the tables above. (exit_code, closing sentence).

    QUEUED, NOT REFUSED, when another action holds the bench or anything is
    already waiting: the answer is (QUEUED, where it is in line) and the worker
    runs it later. A verb carrying `preempts` never waits — it empties the
    line, CANCELS the holder and takes the bench.
    `name` is the argument and `scope` says which table it names. One parameter,
    not two, because the two are alternatives and never both.
    `ordered_by` names the hand on the button — a press, a countdown, a CLI
    verb — and is carried to every script the verb runs, so a container
    stopped three scripts down can say whose command it was.
    """
    if name is None:
        row = ACTIONS.get(key)
        args = list(row["args"]) if row else []
        # A ROW THAT ASKS FOR A VALUE TAKES EXACTLY ONE, AND IT IS CHECKED HERE.
        # `prompt.pattern` is in the payload so the client can mark a bad box
        # red; that is a courtesy, and this is the enforcement. A row without a
        # prompt ignores `extra` entirely — no verb in this table may be given
        # arguments it did not ask for.
        if row is not None and row.get("prompt") and extra:
            value = str(extra[0])
            if not re.fullmatch(row["prompt"].get("pattern", r"[^\n]{0,200}"), value):
                emit("ACTION_ARGUMENT_REFUSED", {"action": key, "value": value[:60]})
                return 2, (f"❌ {row['label']}: '{value[:60]}' is not a value this "
                           f"verb accepts, so nothing was run.")
            args = args + [value]
    else:
        row = (STACK_ACTIONS if scope == "stack" else CONTAINER_ACTIONS).get(key)
        args = [name, *extra] if row else []
    if row is None:
        return 127, f"❌ Unknown action: {key}"

    who = ordered_by or "an unnamed caller of the DockTor API"
    entry = QUEUE.new_entry(key, row["label"], name, scope if name else "bench",
                            extra, who)
    entry["_row"], entry["_args"] = row, args

    cancelled, dropped = [], []
    if row.get("preempts"):
        dropped = QUEUE.drop_all(row["label"])
        if dropped:
            emit("COMMANDS_DROPPED", {"by": key, "dropped": [e["label"] for e in dropped]})
            if on_line:
                on_line("🧹 %s emptied the queue: %s\n"
                        % (row["label"], ", ".join(e["label"] for e in dropped)))
        if not ACTION_LOCK.acquire(blocking=False):
            # THE CANCEL IS ISSUED WITHOUT THE LOCK, and has to be: the lock is
            # what the thing being cancelled is holding. REPEATED UNTIL THE
            # LOCK COMES FREE, because the queue worker may take the bench in
            # the instant between the drop above and the first cancel, and the
            # order it started must die too.
            deadline = time.monotonic() + PREEMPT_WAIT_SECONDS
            while True:
                cancelled += [c for c in cancel_running_scripts(reason=key)
                              if c not in cancelled]
                if ACTION_LOCK.acquire(timeout=0.5):
                    break
                if time.monotonic() >= deadline:
                    emit("ACTION_PREEMPT_FAILED", {"action": key,
                                                   "holding": running_scripts()})
                    return 111, ("⏳ %s cancelled the running action, but the bench was "
                                 "still held %.0fs later and nothing was run. Whatever is "
                                 "holding it did not die on a signal — read the output "
                                 "above." % (row["label"], PREEMPT_WAIT_SECONDS))
            emit("ACTION_PREEMPTED", {"action": key, "cancelled": cancelled})
            if on_line and cancelled:
                on_line("🛑 cancelled %s to make way for %s…\n"
                        % (", ".join(cancelled), row["label"]))
    elif QUEUE.waiting() or not ACTION_LOCK.acquire(blocking=False):
        held, position, new = QUEUE.put(entry)
        running = QUEUE.snapshot()["running"]
        behind = f"behind {running['label']}" if running else "for the bench"
        if not new:
            return QUEUED, (f"📋 {row['label']} is already in the queue "
                            f"(#{held['id']}, position {position}) — not added twice.")
        emit("COMMAND_QUEUED", {"id": held["id"], "action": key, "name": name,
                                "position": position, "ordered_by": who})
        return QUEUED, (f"📋 Queued #{held['id']}: {row['label']}"
                        + (f" — {name}" if name else "")
                        + f" — position {position}, waiting {behind}. It runs by "
                          f"itself when the bench is free; cancel it from 📋 Command Queue.")

    try:
        exit_code, closing = _execute(entry, on_line)
    finally:
        ACTION_LOCK.release()
    if cancelled:
        closing = "🛑 Cancelled first: %s\n%s" % (", ".join(cancelled), closing)
    return exit_code, closing


def _execute(entry, on_line):
    """Run one order with ACTION_LOCK ALREADY HELD. (exit_code, closing).

    The one body both hands share: a direct press in its request thread, and
    the queue worker in its own.
    """
    row, args, name = entry["_row"], entry["_args"], entry["name"]
    order = f"{row['label']}" + (f" — {name}" if name else "") + f", ordered by {entry['ordered_by']}"
    if entry.get("state") == "waiting":
        waited = time.time() - entry["queued_at"]
        order += f" (queued #{entry['id']}, waited {waited:.0f}s)"
    QUEUE.started(entry)
    chat(f"🤖 DockTor Action: {order}")
    # READ AFTER THE ACQUIRE: a preempting verb bumps the epoch on its way in,
    # and reading earlier would have every stop report itself as stopped.
    epoch_before = cancel_epoch()
    exit_code, closing = 1, f"❌ {row['label']} did not finish."
    try:
        exit_code, _ = run_reported(row["script"], args, on_line_callback=on_line,
                                    ordered_by=order)
        # A CANCELLED RUN IS NOT A FAILED ONE — "❌ Rebuild FAILED, exited -15"
        # reads as a broken build to whoever deliberately broke it.
        if exit_code != 0 and cancel_epoch() != epoch_before:
            closing = ("🛑 %s was CANCELLED by a stop pressed while it ran. "
                       "Nothing was rolled back — read the output above for "
                       "how far it got." % row["label"])
        else:
            template = row["done"] if exit_code == 0 else row["failed"]
            closing = template.format(code=exit_code, name=name or "")
        chat(f"📢 DockTor Result: {closing}")
        return exit_code, closing
    finally:
        QUEUE.finished(entry, exit_code, closing)


def _execute_queued(entry):
    """The worker's hand: same body, output onto the shared log."""
    say = QUEUE_OUTPUT["say"]
    say(f"📋 ⚡ #{entry['id']} {entry['label']}"
        + (f" — {entry['name']}" if entry["name"] else "") + " — from the queue…")
    _, closing = _execute(entry, QUEUE_OUTPUT["stream"]())
    say(closing)


QUEUE = CommandQueue(_execute_queued, ACTION_LOCK,
                     on_change=lambda snapshot: QUEUE_OUTPUT["changed"](snapshot))


def command_queue():
    """GET /api/queue."""
    return QUEUE.snapshot()


def cancel_queued(entry_id):
    """POST /api/queue/cancel. Only a WAITING order can be taken out; a running
    one is stopped with 🛑, which is a different act and says so."""
    try:
        entry_id = int(entry_id)
    except (TypeError, ValueError):
        return {"ok": False, "error": "No queue id given."}
    entry = QUEUE.cancel(entry_id)
    if entry is None:
        return {"ok": False, "error": f"#{entry_id} is not waiting — it already "
                                      f"ran, is running, or never existed."}
    emit("COMMAND_CANCELLED", {"id": entry_id, "action": entry["key"]})
    return {"ok": True, "cancelled": entry,
            "message": f"🗑️ Took #{entry_id} {entry['label']} out of the queue."}


def _contract_version():
    """apkaudio_contracts.CONTRACT_VERSION, or None when the package is absent."""
    try:
        from apkaudio_contracts import CONTRACT_VERSION
        return CONTRACT_VERSION
    except Exception:
        return None


def health():
    """The manager's own account of itself. Answers before docker is asked."""
    return {
        "ok": True,
        "component": "APK.audio DockTor API",
        "api_version": API_VERSION,
        "document_version": DOCUMENT_VERSION,
        "contract_version": _contract_version(),
        "repository_root": REPOSITORY_ROOT,
        "scripts": DOCKER_SCRIPTS_DIRECTORY,
        # WHO, not just what. Every caller that has to tell one manager from
        # another reads this and nothing else.
        "instance": INSTANCE,
        "actions": sorted(ACTIONS),
        "container_actions": sorted(CONTAINER_ACTIONS),
        "stack_actions": sorted(STACK_ACTIONS),
    }
