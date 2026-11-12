# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""🔌 api: what may be done — the action tables, the protected containers and
the lock every run holds.

Part of the api package (api/__init__.py re-exports every name).
"""

import os
import threading


# ---------------------------------------------------------------------------
# WHAT MAY BE DONE. One row per verb: script, fixed arguments, and whether the
# client must ask first.
# `confirm` IS A CLIENT HINT, NOT A CONTROL — it decides whether the browser
# raises a dialog and nothing here. What bounds these is that each is a file in
# docker scripts/ that already refuses what it should.
# EVERY ROW IS ONE run_reported CALL AND NO BRANCH: the window this replaces had
# a fallback on one of them, so the button did two things depending on checkout.
# NOTHING HERE GATES BEFORE CALLING — up.sh, rebuild-all.sh and rebuild-core.sh
# run the gates themselves, and a caller that gates first runs them twice.
# ---------------------------------------------------------------------------
ACTIONS = {
    "up": {
        "label": "🚀 Remount All Containers",
        "script": "up.sh", "args": [], "confirm": None,
        "done": "✅ Remount completed successfully.",
        "failed": "❌ Remount FAILED — up.sh exited {code}. Read the output above.",
    },
    "rebuild-all": {
        "label": "⚡ Rebuild All Dockers & Mount",
        "script": "rebuild-all.sh", "args": [],
        "confirm": "Delete every image and rebuild from scratch?\n\n"
                   "The containers are removed FIRST, so if the build fails the "
                   "bench is left DOWN. This takes many minutes.",
        "done": "✅ Delete Old, Rebuild & Mount completed successfully.",
        "failed": "❌ Rebuild FAILED — the script exited {code}.\n"
                  "   The old containers were already removed, so the stack is DOWN.\n"
                  "   Read the docker output above; nothing here was rolled back.",
    },
    "rebuild-core": {
        "label": "🔨 Rebuild Project Docker",
        "script": "rebuild-core.sh", "args": ["apk-audio"], "confirm": None,
        "done": "✅ Project docker rebuilt successfully.",
        "failed": "❌ Project rebuild FAILED — rebuild-core.sh exited {code}.",
    },
    # PREEMPTS. The confirm says so: cancelling a rebuild halfway is a
    # different act from stopping a settled bench, and the dialog is the only
    # place a person finds out which one this is.
    "down": {
        "label": "🛑 Stop All Containers",
        "script": "down.sh", "args": [], "preempts": True,
        "confirm": "Stop every container in both stacks?\n\nIf a build or a "
                   "remount is running, it is CANCELLED first — killed where it "
                   "stands, with nothing rolled back — and then everything is "
                   "stopped.",
        "done": "🛑 All containers stopped.",
        "failed": "❌ Teardown reported errors — down.sh exited {code}.",
    },
    "remove-other": {
        "label": "🗑️ Remove Other System Containers",
        "script": "remove-other-containers.sh", "args": [],
        "confirm": "Remove every container on this host that is NOT part of "
                   "APK.audio?\n\nThe keep-set is read from the compose files, "
                   "not from a name list.",
        "done": "✅ Other containers removed.",
        "failed": "❌ Sweep FAILED — remove-other-containers.sh exited {code}.",
    },
    # NO NAMES ARE PASSED: what is dead is docker state word at the moment the
    # sweep runs, not a five-second-old repaint.
    "clear-dead": {
        "label": "⚰️ Clear Dead Containers",
        "script": "remove-dead-containers.sh", "args": [],
        "confirm": "Remove every container that is not running?\n\n"
                   "Running containers are untouched, and no named volume is removed.",
        "done": "✅ Dead containers cleared.",
        "failed": "❌ Clear FAILED — remove-dead-containers.sh exited {code}.",
    },
    # TWO MEANINGS AND THE SCRIPT PICKS WHICH, which is why there is one row
    # and no branch: panic.sh spares the manager, so on a bench where nothing
    # else is left it escalates to rebooting the manager from the code.
    # THE CONFIRM SAYS BOTH — the mode is read off docker when the script runs,
    # so a dialog promising one would be lying half the time.
    "panic": {
        "label": "🚨 PANIC / SOS Emergency Stop",
        "script": "panic.sh", "args": ["PANIC_WEB"], "preempts": True,
        "confirm": "🚨 EMERGENCY PANIC\n\nAnything running is CANCELLED first.\n\n"
                   "FORCE KILL and unmount every container "
                   "instantly?\n\nThe container manager is spared — it is what "
                   "is presenting this page.\n\nIF NOTHING ELSE IS RUNNING, this "
                   "instead REBOOTS the manager: every image is rebuilt from the "
                   "code and swapped out underneath, this page included. That "
                   "takes minutes and the tab will go dark on the way.",
        "done": "🚨 Panic complete.",
        "failed": "🚨 Panic escalation exited {code} — read the output above.",
    },
    "verify": {
        "label": "🧪 Run Container Tests",
        "script": "verify.sh", "args": [], "confirm": None,
        "done": "✅ Container tests passed.",
        "failed": "❌ Container tests FAILED — verify.sh exited {code}.",
    },
    "gates": {
        "label": "🛡️ Pre-build Gates Only",
        "script": "test-gates.sh", "args": [], "confirm": None,
        "done": "✅ Pre-build gates passed.",
        "failed": "❌ Pre-build gates FAILED — the build must not proceed.",
    },
    "clear-logs": {
        "label": "🗑️ Clear All Docker Logs",
        "script": "clear-logs.sh", "args": [],
        "confirm": "TRUNCATE every container's log file on disk?",
        "done": "✅ All docker container log files cleared.",
        "failed": "❌ Truncate exited {code} — see the named files above.",
    },
    "free-ports": {
        "label": "💥 Free Every Published Port",
        "script": "free-ports.sh", "args": [],
        "confirm": "Kill whatever holds each published host port?",
        "done": "✅ Published host ports freed.",
        "failed": "❌ Port eviction exited {code}.",
    },
    "prune": {
        "label": "♻️ Reclaim Docker Storage",
        "script": "prune.sh", "args": [],
        "confirm": "Reclaim unused docker storage? Named volumes are never touched.",
        "done": "✅ Storage reclaimed.",
        "failed": "❌ Prune exited {code}.",
    },
    # THE BUTTON FOR AN ACT EVERY BUILD ALREADY PERFORMS: clean_build_cache in
    # _common.sh runs the same script after every successful build, so this row
    # is the sweep between builds — and the only way to ask for `--all`, which
    # is why it takes a confirm and the automatic one does not. NO IMAGE AND NO
    # CONTAINER IS TOUCHED; the running bench does not notice.
    "clean-cache": {
        "label": "🧽 Clean Build Cache",
        "script": "clean-build-cache.sh", "args": [],
        "confirm": "Drop the docker build cache?\n\nOnly the cache — no image, "
                   "no container and no volume is touched, and nothing running "
                   "is interrupted. The next build re-does whatever layers this "
                   "removes.",
        "done": "✅ Build cache cleaned.",
        "failed": "❌ Build cache clean exited {code}.",
    },
    "clean-cache-all": {
        "label": "🧼 Clean Build Cache (everything)",
        "script": "clean-build-cache.sh", "args": ["--all"],
        "confirm": "Drop EVERY byte of build cache?\n\nThis takes the warm "
                   "layers the next build would have reused as well, so the "
                   "next rebuild is a cold one — minutes, not seconds, on the "
                   "Rust images. Still no image, container or volume is "
                   "touched.",
        "done": "✅ Build cache emptied.",
        "failed": "❌ Build cache clean exited {code}.",
    },
    # THE ONE VERB THAT CREATES STORAGE RATHER THAN RECLAIMING IT, and the
    # button the VOLUMES tab points at when the pointer is red. It makes the
    # folder and the named volume that binds it; it REPAIRS NOTHING, because
    # re-pointing an existing volume means deleting it and the bytes under the
    # old folder are the series this tab draws. NO CONFIRM: a directory and a
    # volume record is the least destructive thing on this page.
    "storage-volume": {
        "label": "📦 Create DockTor Storage Volume",
        "script": "storage-volume.sh", "args": ["--ensure"], "confirm": None,
        "done": "✅ DockTor storage volume is in place.",
        "failed": "❌ Storage volume setup exited {code} — read the output above.",
    },
    # ── TWO VERBS ABOUT A HOST PROCESS RATHER THAN A CONTAINER, and this tool
    # has had a reason for them since the day it was containerised: a DockTor
    # started at a terminal holds 127.0.0.1:8765 on the host network stack, so
    # the CONTAINER manager can never bind and no remount can win. The dark
    # band has always said so — and then printed `kill <pid>` for a person to
    # paste. These are that sentence with a button under it.
    "list-pids": {
        "label": "🔎 What Holds the Manager Port",
        "script": "kill-pid.sh", "args": ["--list"], "confirm": None,
        "done": "✅ Listed above: what is listening, and every DockTor process.",
        "failed": "❌ Could not list processes — kill-pid.sh exited {code}.",
    },
    # THE ONLY ROW IN THIS TABLE THAT TAKES A VALUE FROM THE PERSON. `prompt`
    # is how the client knows to ask, and `pattern` is checked AGAIN in
    # run_action and a THIRD time in the script: this value reaches a signal,
    # and a client is not a place to enforce anything.
    "kill-pid": {
        "label": "🔪 Kill a Process (by pid)",
        "script": "kill-pid.sh", "args": [],
        "prompt": {
            "label": "Process id",
            "placeholder": "e.g. 182129",
            "pattern": "^[0-9]{1,7}$",
            "hint": "Press 🔎 first — it lists what holds the port, with pids.",
        },
        "confirm": "Send SIGTERM to this process (then SIGKILL if it ignores "
                   "it)?\n\nTHIS IS A HOST PROCESS, NOT A CONTAINER. If the pid "
                   "is the DockTor serving this page, that is a legitimate use "
                   "— it is how a terminal manager stands aside for the "
                   "container — but THIS TAB WILL GO DARK. The container takes "
                   "the socket within about five seconds; reload and it is "
                   "serving.",
        "done": "✅ The process is stopped.",
        "failed": "❌ kill-pid.sh exited {code} — read the output above. Exit 2 "
                  "means it REFUSED and signalled nothing.",
    },
    # ☢️ THE ONLY VERB IN THIS FILE THAT DELETES THE DATA. Every other cleanup
    # row is built around never touching a named volume — prune.sh says so in
    # its own header — and this one removes them by name, on purpose, along
    # with every container, image, network and byte of build cache on the host.
    # THREE DIALOGS, WHICH IS WHY `confirms` IS A LIST. One dialog is a speed
    # bump on a verb people press by accident; the third ask here is a DIFFERENT
    # QUESTION from the first (the data, not the containers), and the last one
    # will not arm its button until the word is typed — see `verify`.
    # THE DIALOGS ARE STILL ONLY A CLIENT HINT, and this is the row where that
    # would have mattered: what actually bounds it is that nuke.sh REFUSES
    # without --yes-nuke-everything and prints its rehearsal instead, so the
    # token in `args` is the consent and a caller that skipped the dialogs
    # cannot reach the destructive half by accident.
    # PREEMPTS, for down.sh's reason: a rebuild in flight is not a reason to
    # make somebody wait to empty the bench.
    "nuke": {
        "label": "☢️ NUKE EVERYTHING",
        "script": "nuke.sh", "args": ["--yes-nuke-everything", "NUKE_WEB"],
        "preempts": True,
        "verify": "NUKE",
        "confirms": [
            "☢️ NUKE EVERYTHING — 1 of 3\n\n"
            "Stop and REMOVE every container on this host, then delete every "
            "image, every network and all build cache.\n\n"
            "This is not a cleanup. Nothing is spared except the manager "
            "itself, which is the page you are reading this on.\n\n"
            "Anything running is CANCELLED first.",

            "☢️ NUKE EVERYTHING — 2 of 3\n\n"
            "THE NAMED VOLUMES GO TOO. That is the DATA:\n"
            "  · mariadb-data — the database\n"
            "  · broker-data · mqtt-exchange — retained bus state\n"
            "  · baremetal-state — the node's memory\n\n"
            "Every other button here refuses to touch these. This one deletes "
            "them by name. Nothing takes a backup, and NOTHING IN THIS "
            "REPOSITORY WILL BRING THE DATA BACK — a rebuild afterwards mounts "
            "EMPTY databases.",

            "☢️ NUKE EVERYTHING — 3 of 3\n\n"
            "Last ask. After this the bench is bare: every image rebuilds from "
            "the code, from nothing, and that takes many minutes on a good "
            "link.\n\n"
            "Containers, images and volumes belonging to OTHER work on this "
            "machine go as well — this is host-wide, not scoped to "
            "APK.audio.\n\n"
            "Type NUKE below if you mean it.",
        ],
        "done": "☢️ NUKE COMPLETE — docker is empty. The volumes are gone with "
                "everything else; what comes back is a bare bench.",
        "failed": "❌ Nuke exited {code} — read the output above for how far it "
                  "got. Exit 2 means it REFUSED and removed nothing.",
    },
    "phoenix": {
        "label": "🔥 Phoenix (Burn & Clean Rebuild)",
        "script": "phoenix.sh", "args": ["PHOENIX_WEB"],
        "preempts": True,
        "verify": "PHOENIX",
        "confirms": [
            "🔥 PHOENIX — 1 of 2\n\n"
            "This will delete EVERY container, image, network, build cache "
            "AND NAMED VOLUME (all local data) on this host, and then "
            "perform a clean rebuild from source code.\n\n"
            "Anything running is CANCELLED first.",

            "🔥 PHOENIX — 2 of 2\n\n"
            "Last ask before burning down and restarting.\n\n"
            "Type PHOENIX below to proceed.",
        ],
        "done": "🔥 PHOENIX COMPLETE — Ecosystem fully burned down and reborn fresh from code!",
        "failed": "❌ Phoenix exited {code} — read the output above.",
    },
    "disk": {
        "label": "💾 What Docker Is Holding",
        "script": "disk.sh", "args": [], "confirm": None,
        "done": "", "failed": "❌ disk.sh exited {code}.",
    },
}

# THE TWO CARDS THAT ARE NOT LIKE THE OTHERS. _common.sh's is_protected_container
# names the same pair on the same environment variables: the manager (this page)
# and the broker (every plugin's voice and this page's own telemetry). A verb
# aimed at either earns a second ask, and the second ask says what is different
# about THIS card rather than repeating the first louder.
MANAGER_CONTAINER = os.environ.get("APKAUDIO_MANAGER_CONTAINER", "DockTor")
BROKER_CONTAINER = os.environ.get("APKAUDIO_BROKER_CONTAINER", "Broker-Mosquitto")
PROTECTED_CONTAINERS = {"manager": MANAGER_CONTAINER, "broker": BROKER_CONTAINER}

# Verbs that take a CONTAINER NAME. Separate table because the arity differs
# and because each is scoped to one card, so a client with nothing selected
# cannot reach them.
CONTAINER_ACTIONS = {
    "restart": {
        "label": "🔄 Restart", "script": "restart.sh", "confirm": None,
        "protected_confirms": {
            "manager": [
                "Restart '{name}'?\n\nThat is DockTor itself — the page you are "
                "reading this on.",
                "Are you sure you want to restart the Doctor?\n\nTHIS TAB GOES "
                "DARK while it comes back. Anything queued here is dropped. "
                "Reload in a few seconds.",
            ],
            "broker": [
                "Restart '{name}'?\n\nThat is the MQTT broker every plugin, the "
                "discovery engine and this page's telemetry talk over.",
                "Are you sure you want to restart the broker?\n\nEvery client "
                "drops and reconnects; the bench reads as zeros until they do. "
                "Retained state survives in its volume.",
            ],
        },
        "done": "✅ {name} restarted.",
        "failed": "❌ Could not restart {name} — restart.sh exited {code}.",
    },
    # The compose file is asked of the CONTAINER, so this reaches a container
    # in a project neither compose array names.
    "rebuild": {
        "label": "🧱 Rebuild", "script": "rebuild.sh",
        "confirm": "Rebuild the image behind '{name}' and replace it?\n\n"
                   "Only this container is touched. The old one keeps running "
                   "until the build succeeds, so a failed build leaves the "
                   "bench as it is.",
        "protected_confirms": {
            "manager": [
                "Rebuild '{name}'?\n\nThat is DockTor itself — the page you are "
                "reading this on. It cannot rebuild itself from inside, so the "
                "job is handed to a detached helper container "
                "({name}-Self-Rebuild).",
                "Are you sure you want to rebuild the Doctor?\n\nThe new image "
                "is built first; a failed build leaves this one running. When "
                "it swaps, THIS TAB GOES DARK — reload and it is the new one. "
                "Watch it with: docker logs -f {name}-Self-Rebuild",
            ],
            "broker": [
                "Rebuild '{name}'?\n\nThat is the MQTT broker every plugin, the "
                "discovery engine and this page's telemetry talk over.",
                "Are you sure you want to rebuild the broker?\n\nWhile it is "
                "replaced every client drops and reconnects, and the bench reads "
                "as zeros until they do. Retained state survives in its volume.",
            ],
        },
        "done": "✅ {name} rebuilt and running.",
        "failed": "❌ Could not rebuild {name} — the script exited {code}.\n"
                  "   Read the output above; nothing else was touched.",
    },
    # NOT --force. The card said this was stopped; if the script finds it
    # running, the card was stale and the refusal is the right answer.
    "remove": {
        "label": "🗑️ Remove", "script": "remove-dead-containers.sh",
        "confirm": "Remove the container '{name}'?\n\nIts named volumes are not "
                   "touched. If it has started again since the card was drawn, "
                   "the removal is refused rather than forced.",
        "done": "✅ {name} removed.",
        "failed": "❌ Could not remove {name} — the script exited {code}.\n"
                  "   Read the output above; nothing else was touched.",
    },
    "logs": {
        "label": "📜 Logs", "script": "logs.sh", "confirm": None,
        "done": "", "failed": "❌ logs.sh exited {code}.",
    },
}

# Verbs that take a STACK NAME — the directory under PODS/, which is
# what stacks.sh prints and what every dark row already carries. A third table
# for the CONTAINER_ACTIONS reason: different arity, scoped to one band row.
# WHY UP-STACK EXISTS: the dark-stack band button used to be `up` — the whole
# bench, eight compose files, minutes of build, for a row naming ONE stack — and
# on DockTor it rebuilt everything EXCEPT that stack, because
# for_each_stack does not drive the manager compose file. up-stack.sh resolves
# the name through compose_for_stack, so no stack compose command is spelled
# twice.
# THREE VERBS AT ONE POD, and the grid is why there are three: the cards are
# lassoed by pod now, so the unit a hand reaches for is the pod and not the
# bench. Each is one file in docker scripts/ and each refuses the manager pod
# from inside the manager, for the reason written in all three.
STACK_ACTIONS = {
    "up-stack": {
        "label": "🚀 Remount This Stack", "script": "up-stack.sh", "confirm": None,
        "done": "✅ {name} remounted.",
        "failed": "❌ Could not remount {name} — up-stack.sh exited {code}.\n"
                  "   Only that stack was touched; read the output above.\n"
                  "   Exit 3 is a PARTIAL mount: a container Docker cannot stop "
                  "(WEDGED_CONTAINER above) was left alone and the rest is up; "
                  "a reboot clears it.",
    },
    # NOT up-stack WITH A FLAG: that one builds what changed and is the cheap
    # daily verb; this one is --no-cache and minutes, and the confirm is what
    # separates them at the button.
    "rebuild-stack": {
        "label": "🧱 Rebuild This Pod",
        "script": "rebuild-stack.sh",
        "confirm": "Rebuild every image in {name} from scratch?\n\n"
                   "--no-cache, so this takes minutes — a Rust pod longer. The "
                   "containers are replaced one at a time AFTER the build "
                   "succeeds, so a failed build leaves this pod running as it "
                   "is rather than down.",
        "done": "✅ {name} rebuilt from scratch and running.",
        "failed": "❌ Rebuild of {name} FAILED — rebuild-stack.sh exited {code}.\n"
                  "   Only that pod was touched; read the output above.",
    },
    # IN PLACE: compose restart, nothing rebuilt or recreated. The cheapest of
    # the four, for a pod that is up and merely wedged.
    "restart-stack": {
        "label": "🔄 Restart This Pod", "script": "restart-stack.sh", "confirm": None,
        "done": "✅ {name} restarted.",
        "failed": "❌ Could not restart {name} — restart-stack.sh exited {code}.\n"
                  "   Only that pod was touched; read the output above.",
    },
    # "DELETE" BECAUSE THAT IS WHAT IT DOES TO THE CONTAINERS — they are removed,
    # not paused. The volumes and images stay, and the confirm says so.
    "down-stack": {
        "label": "🗑️ Delete This Pod",
        "script": "down-stack.sh",
        "confirm": "Take {name} off the bench?\n\n"
                   "Its containers are stopped and removed. NO NAMED VOLUME is "
                   "touched and no image is deleted, so a remount brings it "
                   "back with its data — and nothing in any other pod is "
                   "stopped.",
        "done": "🛑 {name} is off the bench.",
        "failed": "❌ Could not stop {name} — down-stack.sh exited {code}.",
    },
}

# ONE ACTION AT A TIME; the rest wait in QUEUE. See the module header.
ACTION_LOCK = threading.Lock()

# What run_action() returns for an order that was put in line rather than run.
# Not an exit code any script can produce, so no caller mistakes it for one.
QUEUED = -202

# WHERE A QUEUED RUN SPEAKS. A direct press streams into the request that made
# it; a queued one runs on the worker thread after that request has answered,
# so serve.py hands in its log here at start-up. Both default to silence so
# api.py stays importable without a server.
QUEUE_OUTPUT = {"stream": lambda: None, "say": lambda text: None,
                "changed": lambda snapshot: None}

# How long a preempting verb waits for the lock after issuing the cancel. The
# cancel closes the pipe the runner is blocked reading, so a holder normally
# lets go within a beat; this ceiling turns a wedged holder into a refusal
# rather than a request that never answers.
PREEMPT_WAIT_SECONDS = 25.0


def confirmations(row):
    """Every dialog a client must raise for this verb, in order. Possibly none.

    ONE SHAPE FOR BOTH, so no client needs a branch: an ordinary verb writes
    `confirm` (a string, or None for the verbs that just run) and the rare one
    that earns more than one ask writes `confirms` (a list). Both arrive as a
    list, and `confirm` is still sent as its first entry so a client that only
    knows the old field asks once rather than not at all.
    """
    if row.get("confirms"):
        return list(row["confirms"])
    return [row["confirm"]] if row.get("confirm") else []


def action_table():
    """What the client may offer, and what it must ask before offering it.

    `preempts` travels to the client because the browser greys every button for
    the length of a run, and a stop that is greyed out during a rebuild does
    not exist. It is a hint about drawing; run_action() enforces it.
    `verify` is the word the LAST dialog demands be typed before its button
    arms — one verb has one, and a client that ignores it still asks three
    times. Like `confirm`, it bounds nothing: nuke.sh's own token does.
    """
    return {
        # `prompt` travels for the same kind of reason `verify` does: it tells a
        # client to ask for a value and what shape it has to be. It bounds
        # nothing — run_action() re-checks the pattern and kill-pid.sh checks it
        # a third time before the value goes anywhere near a signal.
        "actions": {key: {"label": row["label"],
                          "confirm": (confirmations(row) or [None])[0],
                          "confirms": confirmations(row),
                          "verify": row.get("verify"),
                          "prompt": row.get("prompt"),
                          "preempts": bool(row.get("preempts"))}
                    for key, row in ACTIONS.items()},
        # No container verb preempts: they are scoped to one card, and a stop
        # aimed at one container is not an escape hatch from a rebuild.
        # `protected_confirms` REPLACES `confirms` when the card is one of
        # `protected`: a client that does not know the field asks the ordinary
        # question once, which is the old behaviour and not a silent run.
        "container_actions": {key: {"label": row["label"],
                                    "confirm": (confirmations(row) or [None])[0],
                                    "confirms": confirmations(row),
                                    "protected_confirms": row.get("protected_confirms") or {},
                                    "preempts": False}
                              for key, row in CONTAINER_ACTIONS.items()},
        "protected": PROTECTED_CONTAINERS,
        # Nor does a stack verb, for the same reason one rung up.
        "stack_actions": {key: {"label": row["label"],
                                "confirm": (confirmations(row) or [None])[0],
                                "confirms": confirmations(row),
                                "preempts": False}
                          for key, row in STACK_ACTIONS.items()},
    }
