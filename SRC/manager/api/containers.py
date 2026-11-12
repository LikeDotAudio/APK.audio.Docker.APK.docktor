# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""🔌 api: the per-container and per-stack reads — stacks, staleness, resources,
one container's detail, the endpoints and the file that built it.

Part of the api package (api/__init__.py re-exports every name).
"""

import os

from ..paths import REPOSITORY_ROOT
from ..readers import (read_app_plane, read_page_titles, sample_resources,
                       inspect_container_json, read_stacks, read_container_purpose,
                       read_stale_images, read_host, read_host_disk)
from ..diagnose import (diagnose_state, health_status, port_mappings,
                        network_addresses, service_endpoints, configuration_path)
from ..provenance import container_provenance


def stacks(quiet=True):
    """Every declared stack, present or not. The answer /api/stacks serves.

    The same list snapshot() folds in, offered alone for a caller that wants
    only this — a terminal asking why a port is dead, without paying for a
    stats sample and an app plane per container.
    """
    rows = read_stacks(quiet=quiet)
    return {"stacks": rows,
            "dark": [row["stack"] for row in rows if row["dark"]],
            # The list that matters: dark AND driven by no verb here, so
            # nothing on this page will restart it.
            "unrestorable": [row["stack"] for row in rows
                             if row["dark"] and not row["restorable"]],
            # THE SECOND ABSENCE, and the cheaper one: still here, still
            # built, one docker start from back — and exited with a restart
            # policy that said it would not be. Flat and of CONTAINERS, because
            # three of NetBox five exited and two did not.
            "exited": [name for row in rows for name in row["stopped"]],
            # FREE SPACE ON THE CHEAP ENDPOINT: /api/stacks is what a terminal
            # asks when something is dead, and "the disk is full" is the answer
            # it could not get without knowing to look elsewhere. {} when
            # nothing measured it, never a zero.
            "disk": read_host_disk(quiet=quiet)}


def staleness(quiet=True):
    """Every declared build, and whether its image predates its code.

    The same rows snapshot() folds onto its cards, offered alone for a terminal
    or CI step asking "is anything running code that is not in the tree".
    `stale` is what a caller acts on; `unbuilt` sits beside it rather than
    folded in, because the two take different actions.
    """
    rows = read_stale_images(quiet=quiet)
    return {"services": rows,
            "stale": [row["container"] or row["service"]
                      for row in rows if row["stale"] == "yes"],
            "unbuilt": [row["stack"] for row in rows if row["stale"] == "unbuilt"],
            # THE WORST ONE: a caller that can act on one should act on the
            # one furthest from the truth.
            "behind_s": max([row["behind"] for row in rows] or [0])}


def published_ports(ports):
    """`1883 → 1883/tcp` for each publication, each said once.

    0.0.0.0:1883-> and [::]:1883-> are ONE publication on two address families;
    two rows doubled the height of every card to say it twice.
    """
    published = []
    for mapping in [m.strip() for m in (ports or "").split(",") if m.strip()]:
        halves = mapping.split("->")
        text = (f"{halves[0].rsplit(':', 1)[-1]} → {halves[1]}"
                if len(halves) == 2 else mapping)
        if text not in published:
            published.append(text)
    return published


def resources(quiet=True):
    """One docker stats sample, keyed by container name, and the box it is OF.

    host.cpus and host.memory_bytes ride the same route as the numbers they
    divide, or a consumer draws a ring before its denominators arrive. Both are
    the cached read, so this costs one docker stats after the first call.
    """
    return {"containers": {row["name"]: row for row in sample_resources(quiet=quiet)},
            "host": read_host(quiet=quiet)}


def container_detail(name, quiet=False):
    """Everything the detail pane used to render, as one document.

    THE APP PLANE IS FETCHED HERE, not by the client: it is up to three round
    trips (the endpoint table, the plane address, one HEAD per served tree), and
    a client making them would have to know the addresses — the port table this
    package spells nowhere.
    """
    data = inspect_container_json(name, quiet=quiet)
    if data is None:
        return None
    endpoints = service_endpoints(name, quiet=quiet)
    mappings = port_mappings(data)
    undeclared = undeclared_ports(endpoints, mappings)
    titles = read_page_titles([uri for _port, uri in undeclared]) if undeclared else {}
    state = data.get("State", {}) or {}
    config = data.get("Config", {}) or {}
    config_path = configuration_path(name, quiet=quiet)
    return {
        "name": name,
        # WHAT IT IS, beside what it is DOING: every other field here measures
        # the container in front of you and none answers "why is this here".
        # None when purpose.sh has no entry, which the pane prints as a
        # sentence rather than a blank.
        "purpose": read_container_purpose(name, quiet=quiet).get(name),
        "diagnosis": diagnose_state(data),
        "health": health_status(data),
        "state": {"status": state.get("Status", ""),
                  "running": bool(state.get("Running")),
                  "exit_code": state.get("ExitCode", 0),
                  "restarts": data.get("RestartCount", 0),
                  "oom_killed": bool(state.get("OOMKilled")),
                  "started_at": state.get("StartedAt", ""),
                  "finished_at": state.get("FinishedAt", "")},
        "created": data.get("Created", ""),
        "image": config.get("Image", ""),
        "entrypoint": config.get("Entrypoint") or [],
        "command": config.get("Cmd") or [],
        "ports": mappings,
        "networks": [{"name": net, "ip": ip} for net, ip in network_addresses(data)],
        "mac": ((data.get("NetworkSettings", {}) or {}).get("MacAddress")
                or next((detail.get("MacAddress") for detail in
                         ((data.get("NetworkSettings", {}) or {}).get("Networks", {}) or {}).values()
                         if detail.get("MacAddress")), "")),
        "endpoints": endpoints,
        "undeclared": [{"port": port, "uri": uri,
                        "title": titles.get(uri, {}).get("title", "")}
                       for port, uri in undeclared],
        "config_path": config_path,
        # WHERE IT COMES FROM: the GitHub home of the compose file, and a link for
        # every file and image that goes into the build. See provenance.py.
        "provenance": container_provenance(name, config_path, config.get("Image", ""),
                                           quiet=quiet),
        "plane": read_app_plane(name, quiet=quiet).get(name),
        "inspect": data,
    }


def undeclared_ports(endpoints, mappings):
    """[(port, uri)] for every published port the endpoint table misses.

    MATCHED ON THE PORT NUMBER, not the URI text: a substring test against a
    rendered label never matched a non-http endpoint, so MariaDB drew a
    mysql:// launcher AND an "Open Port 3306" beside it, both opening a browser
    at a wire protocol.
    """
    declared = set()
    for endpoint in endpoints:
        authority = endpoint["uri"].split("://", 1)[-1].split("/", 1)[0]
        authority = authority.rsplit("@", 1)[-1]          # drop any credentials
        if ":" in authority:
            declared.add(authority.rsplit(":", 1)[-1])

    undeclared, seen = [], set()
    for mapping in mappings:
        if "->" not in mapping:
            continue
        host_part = mapping.split("->")[0].strip()
        if ":" not in host_part:
            continue
        port = host_part.split(":")[-1]
        if port in declared or port in seen:
            continue
        seen.add(port)
        undeclared.append((port, f"http://localhost:{port}"))
    return undeclared


def endpoints(quiet=True):
    """Every address the ecosystem answers on, named where it has a name."""
    rows = service_endpoints(quiet=quiet)
    browsable = [row["uri"] for row in rows if row["kind"] == "open"]
    titles = read_page_titles(browsable, remembered_only=True) if browsable else {}
    for row in rows:
        row["title"] = titles.get(row["uri"], {}).get("title", "")
    return {"endpoints": rows}


# The file that built a container need not be inside the repository, so the
# read is BOUNDED to the checkout: a manager over HTTP that hands back any path
# the host can read is a file server.
def config_script(name, quiet=True):
    """The compose file or Dockerfile that built a container, and its text."""
    path = configuration_path(name, quiet=quiet)
    if not path:
        return {"container": name, "path": None, "text": None,
                "error": "config-path.sh could not say what built this container."}
    resolved = os.path.realpath(path if os.path.isabs(path)
                                else os.path.join(REPOSITORY_ROOT, path))
    root = os.path.realpath(REPOSITORY_ROOT) + os.sep
    if not resolved.startswith(root):
        return {"container": name, "path": path, "text": None,
                "error": "That file is outside this checkout; refusing to read it."}
    try:
        with open(resolved, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError as err:
        return {"container": name, "path": path, "text": None, "error": str(err)}
    return {"container": name, "path": os.path.relpath(resolved, REPOSITORY_ROOT),
            "text": text, "error": None}
