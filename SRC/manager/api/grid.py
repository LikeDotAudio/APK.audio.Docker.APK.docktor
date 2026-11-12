# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""🔌 api: which containers are ours, and snapshot() — what /api/containers serves,
the grid of groups and cards.

Part of the api package (api/__init__.py re-exports every name).
"""

import os
import re

from ..paths import DOCKERS_DIRECTORY, DOCKER_SCRIPTS_DIRECTORY, REPOSITORY_ROOT
from .. import palette
from ..readers import (read_containers, read_container_apps, sample_resources,
                       read_stacks, read_stale_images, read_host, read_host_disk)
from ..report import publish_refresh_status
from ..readers import watchdog_active
from .instance import INSTANCE
from .actions import ACTION_LOCK
from .containers import stacks, staleness, published_ports


# ---------------------------------------------------------------------------
# WHICH CONTAINERS ARE OURS. Docker own com.docker.compose.project label, tested
# against the project names the compose files declare.
# ⚠️ THIS DECIDES CARD ORDER AND NOTHING ELSE, which is the only reason a second
#    reading of the compose files is tolerable. The authoritative version — what
#    a SWEEP may delete — is remove-other-containers.sh. If this is ever asked to
#    gate a deletion it must be replaced by a call to that script, not extended.
# A container with no label is not a stranger by that alone: a hand-started
# apk-scratch still reads as ours on the name.
# ---------------------------------------------------------------------------
NAME_HINTS = ("apk", "apkaudio")


def _compose_files():
    """Every <stack>/Docker/docker-compose*.yml, at any depth.

    THE SAME WALKER THE SCRIPTS USE (K8/config_helper.compose_files), so this
    cannot see a different set of stacks than stacks.sh does. It was a one-rung
    glob, which since the pods landed matched only pod aggregators.
    The checkout named by APKAUDIO_REPO wins, as in _common.sh: inside the
    DockTor image DOCKERS_DIRECTORY is /app/APK:DOCKERS, which holds no compose
    file at all.
    """
    import sys
    if DOCKER_SCRIPTS_DIRECTORY not in sys.path:
        sys.path.insert(0, DOCKER_SCRIPTS_DIRECTORY)
    from config_helper import compose_files
    repo = os.environ.get("APKAUDIO_REPO") or ""
    root = os.path.join(repo, "PODS") if repo and os.path.isdir(os.path.join(repo, "PODS")) \
        else DOCKERS_DIRECTORY
    return compose_files(root)


def declared_projects():
    """Every `name:` declared by a compose file under PODS/.

    Every <stack>/Docker/ at any depth (_compose_files). An empty answer raises
    nothing anywhere: is_ours() falls through to the name hints for every
    container, so the whole bench reads as strangers and the cards silently
    reorder.
    """
    projects = set()
    for path in _compose_files():
        try:
            with open(path, encoding="utf-8") as handle:
                for line in handle:
                    if line.startswith("name:"):
                        projects.add(line.split(":", 1)[1].strip().strip('"\''))
        except OSError:
            continue
    return projects


def is_ours(container, projects):
    project = (container.get("project") or "").strip()
    if project:
        return project in projects
    return any(hint in container["name"].lower() for hint in NAME_HINTS)


def _group_stack(cards):
    """The stack directory a group's cards come from, or None if they disagree.

    MAJORITY, NOT FIRST: a group is keyed on the container NAME, so a hand-run
    container called Storage-Scratch lands in the Storage group carrying no
    repo at all — and one such card must not be able to take the pod verbs away
    from the five that do come from a compose file.
    None when nothing in the group names a stack: the verbs are then drawn
    disabled, because there is no compose file for them to act on.
    """
    counts = {}
    for card in cards:
        repo = card.get("repo") or {}
        name = repo.get("name")
        if name:
            counts[name] = counts.get(name, 0) + 1
    if not counts:
        return None
    return max(counts, key=lambda name: (counts[name], name))


def snapshot(quiet=True, with_apps=True):
    """Every container, with its meters and its app plane, grouped by stack.

    ONE SCAN, THREE SCRIPTS: ps.sh for identity and health, stats.sh for the
    meters, apps.sh for what runs INSIDE. Joined here rather than by the client,
    which would render containers from one moment against meters from another.
    `with_apps` is False for the two-second cadence that runs while an action
    holds the bench: apps.sh curls a supervisor mid-restart.
    """
    containers, _rows = read_containers(quiet=quiet)
    stats = {row["name"]: row for row in sample_resources(quiet=quiet)}
    apps = read_container_apps(quiet=quiet) if with_apps else {}
    projects = declared_projects()
    # NOT ON THE FAST CADENCE: staleness.sh walks the COPY sources of every
    # Dockerfile — 1.28 s for all 17 declared builds here, filesystem work next
    # to a two-second beat. Same `with_apps` gate, same meaning: this is the
    # unhurried scan, and mid-rebuild the answer is changing anyway.
    staleness = {row["container"]: row
                 for row in (read_stale_images(quiet=quiet) if with_apps else [])
                 if row["container"]}

    stacks = read_stacks(quiet=quiet)
    stack_repo_map = {}
    repo_root = os.environ.get("APKAUDIO_REPO") or REPOSITORY_ROOT
    for s in stacks:
        stk = s["stack"]
        abs_stack_path = os.path.join(DOCKERS_DIRECTORY, stk)
        file_uri = f"file://{abs_stack_path}"
        repo_info = {"name": stk, "path": file_uri}
        if s.get("compose_file") and os.path.exists(s["compose_file"]):
            try:
                with open(s["compose_file"], encoding="utf-8", errors="replace") as handle:
                    for cname in re.findall(r'container_name:\s*["\']?([^"\'\s#]+)', handle.read()):
                        stack_repo_map[cname] = repo_info
            except OSError:
                pass
        if s.get("project") and s["project"] not in stack_repo_map:
            stack_repo_map[s["project"]] = repo_info

    # ── SECOND PASS: A POD THAT ONLY `include:`s CLAIMS ITS MEMBERS' CARDS.
    # POD.protocols/Docker/docker-compose.yml declares no container of its own;
    # it names three files that each declare one. Without this, every protocol
    # card points at its own stack folder, the Protocols group is a three-way
    # tie in _group_stack(), and `max` breaks it alphabetically — so the pod
    # verbs would quietly act on PROTOCOL.discovery.NMOS and leave the other two
    # standing. The verbs take a DIRECTORY, and the directory for these cards is
    # the pod.
    # ⚠️ ONLY A FILE THAT DECLARES NO `container_name:` OF ITS OWN, which is what
    #    makes this safe next to APK:discovery: that file `include:`s the twenty
    #    plugins AND declares APK-Discovery-Engine, so it is a stack that happens
    #    to include, not a pod root, and the plugin cards keep pointing at their
    #    own folders exactly as before.
    # SECOND, so it OVERWRITES the first pass: `stacks` is sorted by name and
    # `POD.protocols` sorts before `PROTOCOL:*`, so a single pass would let the
    # members win.
    for s in stacks:
        compose_file = s.get("compose_file")
        if not compose_file or not os.path.exists(compose_file):
            continue
        try:
            with open(compose_file, encoding="utf-8", errors="replace") as handle:
                text = handle.read()
        except OSError:
            continue
        if re.search(r'^\s*container_name:', text, re.M):
            continue                      # a stack, not a pod root
        included = re.findall(r'^\s*-\s*path:\s*["\']?([^"\'\s#]+)', text, re.M)
        if not included:
            continue
        stk = s["stack"]
        repo_info = {"name": stk,
                     "path": f"file://{os.path.join(DOCKERS_DIRECTORY, stk)}"}
        base = os.path.dirname(compose_file)
        for relative in included:
            member = os.path.normpath(os.path.join(base, relative))
            try:
                with open(member, encoding="utf-8", errors="replace") as handle:
                    member_text = handle.read()
            except OSError:
                continue
            for cname in re.findall(r'container_name:\s*["\']?([^"\'\s#]+)', member_text):
                stack_repo_map[cname] = repo_info

    cards = []
    for container in containers:
        name = container["name"]
        emoji, tone, pulse = palette.status_style(container["status"])
        row = dict(container)
        row.update({
            "emoji": emoji,
            "tone": tone,
            "pulse": pulse,
            "role": palette.role_emoji(name),
            "dead": palette.is_dead(container["status"]),
            "ours": is_ours(container, projects),
            "group": palette.group_of(name),
            "leaf": palette.leaf_of(name),
            "published": published_ports(container["ports"]),
            "apps": apps.get(name, []),
            "resources": stats.get(name),
            "staleness": staleness.get(name),
            "repo": stack_repo_map.get(name) or stack_repo_map.get(container.get("project")),
        })
        cards.append(row)

    # Our stacks first, then everything else, each alphabetical, ranked by
    # GROUP rather than per card — per-card ranking put Storage-Portal five
    # cards from Storage-Broker, because the old test was a name substring.
    groups = {}
    for card in cards:
        groups.setdefault(card["group"], []).append(card)
    HEX_HASH_PATTERN = re.compile(r"^[0-9a-fA-F]{8,64}$")
    ordered = sorted(groups,
                     key=lambda label: (bool(HEX_HASH_PATTERN.match(label)),
                                        not any(c["ours"] for c in groups[label]),
                                        label.lower()))
    # WHAT IS NOT HERE, alongside what is. Every key above describes a
    # container that EXISTS, and a grid of those cannot draw an absence: a stack
    # whose containers were all removed renders as nothing, indistinguishable
    # from a stack the repository never had.
    # ON EVERY SCAN, FAST CADENCE INCLUDED: stacks.sh is two docker ps calls and
    # six file reads, cheaper than the ps.sh above it, and the fast cadence runs
    # precisely while an action is emptying the bench.
    # ONE COLOUR PER STACK, decided over the whole bench rather than per group,
    # so adjacent stacks are never drawn alike. Keyed on `ordered` because that
    # is the order the grid lays them out.
    hues = palette.hues_for(ordered)
    document = {
        # `stack` IS WHAT THE POD VERBS TAKE, and it is NOT the label. A group is
        # `palette.group_of(name)` — a reading of the container's NAME, which is
        # how Storage-MariaDB and Storage-Portal come to sit together — while
        # up-stack.sh, rebuild-stack.sh and down-stack.sh all take the DIRECTORY
        # under PODS/. The two differ on nearly every row ("Storage" is
        # `DATABASE.server.SQL`), so the client is handed the answer rather than
        # left to guess it from a label it must not parse.
        # READ OFF THE CARDS' OWN `repo`, which stack_repo_map built from the
        # container_name: lines in each compose file — so a group whose cards
        # come from one compose file gets that stack, and a group of containers
        # nothing here declares gets None and draws no verbs at all.
        "groups": [{"label": f"⚙️ MOUNTING ({label})" if HEX_HASH_PATTERN.match(label) else label,
                    "ours": any(c["ours"] for c in groups[label]),
                    "hue": hues[label],
                    "stack": _group_stack(groups[label]),
                    "containers": sorted(groups[label], key=lambda c: c["name"].lower())}
                   for label in ordered],
        "count": len(cards),
        "dead": sorted(c["name"] for c in cards if c["dead"]),
        "stacks": stacks,
        # WHETHER A VERB IS HOLDING THE BENCH: a stack that is dark DURING a
        # rebuild is not news, it is what a rebuild looks like from here.
        # Without this the band would alarm on every Rebuild & Remount, and a
        # warning that fires on the happy path is learnt as noise. ACTION_LOCK
        # is the server, so this is true for every tab.
        "action_running": ACTION_LOCK.locked(),
        # Pre-sliced for the client, so "which stacks are missing" has one
        # reading and it is this module.
        "dark_stacks": [row for row in stacks if row["dark"]],
        # WHO REMOUNTS A DARK STACK. With the server watchdog running, the page's
        # own countdown stands down: two engines on one dark stack each fired an
        # `up`, and every `up` evicted what the other had just started.
        "watchdog": watchdog_active(),
        # The third band half of the same list: dark_stacks is a stack with
        # nothing on the host, this is the container that IS on the host,
        # exited, carrying a restart policy that said it would not be. Flat and
        # of container names because that is the unit of the repair.
        # DECLARED AND DELIBERATELY NOT STARTED: plugin stacks whose role this
        # node does not run (APKAUDIO_PLUGIN_ROLES). Not a fault — the page
        # draws them grey with a start button, and nothing remounts them.
        "idle_stacks": [{"stack": row["stack"], "idle": row.get("idle", [])}
                        for row in stacks if row.get("idle") and not row["present"]],
        "stopped_containers": [{"stack": row["stack"], "container": name}
                               for row in stacks for name in row["stopped"]],
        # THE SECOND KIND OF WRONG, pre-sliced for the same reason:
        # dark_stacks is what the repository declares and this host lacks; this
        # is what the host HAS and the repository has moved past.
        # An `unbuilt` row is deliberately NOT here — that is dark_stacks news
        # one step earlier, and both bands saying it is the duplication the
        # dark-stack band was rewritten to stop.
        # ONLY THE ONES ACTUALLY HERE: the reader answers per DECLARED build, so
        # it also judges the image of a container that does not exist — and the
        # band this feeds says "up and healthy and running old code", of which
        # every word is false about an absent container.
        # `self` MARKS THE MANAGER'S OWN ROW: it is still news, but no button on
        # this page may rebuild it — a rebuild from inside kills the server
        # halfway (Exited 137, a `<id>_DockTor` left in Created). The client
        # shows it and leaves it out of every automatic or bulk rebuild.
        "stale_services": [dict(row, self=row["stack"] in {s["stack"] for s in stacks
                                                           if s.get("manager")})
                           for row in staleness.values()
                           if row["stale"] == "yes"
                           and row["container"] in {c["name"] for c in cards}],
        # THE BOX, BESIDE THE PROCESS. `manager` below is who serves this page;
        # this is what it serves it FROM. cpus and memory_bytes are the two
        # denominators the meters do not carry (docker calls one full core 100%
        # and reports an unconstrained container memory limit as the whole
        # machine), and `disk` is free space on the filesystem docker data root
        # sits on, with the verdict already taken. All three are cached behind
        # one script call: a docker info and a df twice a minute, nothing per
        # scan.
        "host": dict(read_host(quiet=quiet), disk=read_host_disk(quiet=quiet)),
        # THE PAGE HAS TO BE ABLE TO ACCUSE ITSELF: when DockTor is
        # the dark-and-driven stack, the likeliest reason is that a terminal
        # manager is holding the port the container needs, and no remount can
        # win it. The client cannot infer that, so the server says who it is.
        "manager": INSTANCE,
    }

    # THE REFRESH IS A PUBLISHER: everything above already poked docker and
    # every app plane, so this is the one moment the whole bench is known, and
    # the auto-refresh dropdown is therefore a source of status updates.
    # report.py gates it: only containers whose STATE moved are sent, on a
    # background thread.
    # NOT ON THE FAST CADENCE — those cards have no app plane, so publishing
    # them would blank the app half of every topic and fill it back a second
    # later.
    if with_apps:
        publish_refresh_status([container for group in document["groups"]
                                for container in group["containers"]])
    return document
