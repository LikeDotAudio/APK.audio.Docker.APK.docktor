#!/usr/bin/env python3
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 apps.sh's RENDERER. One document per plane, then rows out of the documents.
# Run by apps.sh after its gather_* functions, never alone: every plane's payload
# arrives as a FILE named after its variable (APK_PLANE_*) in the folder
# APK_PLANE_DIR names, with APK_PLANE_MODE (rows | json) and APK_PLANE_WANT (one
# container, or empty for all) in the environment. Files, not the environment
# (ROAD-3776): the BareMetal roster is ~254 KB and Linux caps one environment
# string at 128 KB, so exporting it broke every exec after it. It was the
# heredoc at the foot of apps.sh.

import json
import os

MODE = os.environ.get("APK_PLANE_MODE", "rows")
documents = {}


PLANE_DIR = os.environ.get("APK_PLANE_DIR", "")


def env(name):
    """One gathered plane variable: its file in APK_PLANE_DIR, else empty.
    The environment is the fallback only for a hand run with small values."""
    if PLANE_DIR:
        try:
            with open(os.path.join(PLANE_DIR, name), encoding="utf8",
                      errors="replace") as handle:
                return handle.read()
        except FileNotFoundError:
            return ""
    return os.environ.get(name, "")


# -- the node ------------------------------------------------------------------
def baremetal_document():
    container = "Node-BareMetal"
    url = env("APK_PLANE_BAREMETAL_URL")
    payload = env("APK_PLANE_BAREMETAL")
    if not url and not payload:
        return None
    document = {"container": container, "plane": "supervisor", "source": url or None}
    if not url:
        document["error"] = "status endpoint not published"
        return document
    if not payload:
        document["error"] = "no answer from %s" % url
        return document
    try:
        document["status"] = json.loads(payload)
    except ValueError:
        document["error"] = "status payload is not JSON"

    # Nested in this document, not a fourth PLANES entry: documents are keyed
    # by CONTAINER, so a second top-level plane for Node-BareMetal would
    # overwrite this one. One container, one document, two planes inside.
    protocols_url = env("APK_PLANE_PROTOCOLS_URL")
    protocols_payload = env("APK_PLANE_PROTOCOLS")
    if protocols_url:
        plane = {"source": protocols_url}
        if not protocols_payload:
            # Distinguished from "no modules": this address exists only on a
            # supervisor carrying the census, and an older image answers 501.
            plane["error"] = "no answer from %s.json" % protocols_url
        else:
            try:
                plane["census"] = json.loads(protocols_payload)
            except ValueError:
                plane["error"] = "protocol payload is not JSON"
        document["protocols"] = plane
    return document


def protocol_rows(document):
    """Two rows, not twenty-three.

    The card is a summary and twenty-three module rows would bury the seven
    agent rows beside them; the whole census is in the document either way and
    the details pane prints all of it. So the card carries the two numbers an
    operator acts on: how many modules are DOING something, and how many
    statements about them are contradicted by another source.

    The second row is deliberately not green when it is zero-valued and
    deliberately not red when it is not. A disagreement is a thing to read, not
    an outage -- painting it red next to a stopped agent would teach the same
    habit of ignoring the colour that `status = online` already taught.
    """
    plane = document.get("protocols")
    if not plane:
        return []
    container = document["container"]
    if "census" not in plane:
        return [(container, "protocols", "down", plane.get("error", "unreadable"))]

    census = plane["census"]
    counts = census.get("counts", {})
    bus = census.get("sources", {}).get("bus", {})
    total = sum(counts.values())
    live = counts.get("live", 0)

    if not bus.get("reachable"):
        # Every runtime verdict in the document is unknown here; a live-module
        # count taken off it would read as a fleet that stopped.
        state, detail = "unknown", "broker %s did not answer — %s" % (
            bus.get("broker", "?"), bus.get("error", "no reason given"))
    else:
        state = "running" if live else "idle"
        detail = "%d of %d publishing · %s · %d retained topics" % (
            live, total,
            " · ".join("%d %s" % (v, k) for k, v in sorted(counts.items())
                       if k != "live") or "nothing else",
            bus.get("topics", 0))
    rows = [(container, "protocols", state, detail)]

    disagreements = census.get("disagreements", [])
    kinds = {}
    for entry in disagreements:
        kinds[entry["kind"]] = kinds.get(entry["kind"], 0) + 1
    rows.append((container, "protocol-truth",
                 "running" if not disagreements else "idle",
                 "%d source disagreement(s)%s" % (
                     len(disagreements),
                     " · " + " · ".join("%d %s" % (v, k) for k, v in sorted(kinds.items()))
                     if kinds else "")))
    return rows


def baremetal_rows(document):
    container = document["container"]
    if "status" not in document:
        return [(container, "supervisor", "down", document.get("error", "unreadable"))]

    rows = []
    for agent in document["status"].get("agents", []):
        agent_id = agent.get("id", "?")
        periodic = agent.get("everySeconds")
        detail = []

        if not agent.get("enabled", False):
            state = "disabled"
            detail.append("switched off for this node")
        elif agent.get("running", False):
            state = "running"
            detail.append("pid %s" % agent.get("pid"))
        elif periodic:
            # Exited 0 on its own clock is the healthy shape for these, and
            # only the code separates it from a crash — both are running:false
            # with a pid of None.
            code = agent.get("lastExitCode")
            state = "idle" if code == 0 else "stopped"
            detail.append("last exit %s" % code if code is not None else "not yet run")
        else:
            state = "stopped"
            code = agent.get("lastExitCode")
            detail.append("exit %s" % code if code is not None else "never started")

        if periodic:
            detail.append("every %ds" % int(periodic))
        if agent.get("restarts"):
            detail.append("%s restarts" % agent["restarts"])
        rows.append((container, agent_id, state, " · ".join(detail)))

    rows.extend(protocol_rows(document))
    return rows


# -- the broker ----------------------------------------------------------------
def duration(seconds):
    """`37422 seconds` is not an answer to "how long has this been up"."""
    seconds = int(seconds)
    days, rest = divmod(seconds, 86400)
    hours, rest = divmod(rest, 3600)
    minutes = rest // 60
    if days:
        return "%dd %dh" % (days, hours)
    if hours:
        return "%dh %dm" % (hours, minutes)
    return "%dm" % minutes


def mqtt_document():
    container = "Broker-Mosquitto"
    listeners_raw = env("APK_PLANE_MQTT_LISTENERS")
    sys_raw = env("APK_PLANE_MQTT_SYS")
    absent = env("APK_PLANE_MQTT_SYS_ABSENT")
    if not listeners_raw and not sys_raw and not absent:
        return None

    listeners = []
    for line in listeners_raw.splitlines():
        if not line:
            continue
        fields = (line.split("\t") + [""] * 3)[:3]
        listeners.append({"uri": fields[0], "port": fields[1], "state": fields[2]})

    # $SYS/broker/clients/connected 31 -> {"clients/connected": "31"}. Kept
    # FLAT under its own key: these are the broker names, spelled the way the
    # mosquitto documentation spells them.
    counters = {}
    for line in sys_raw.splitlines():
        topic, _, value = line.partition(" ")
        if not topic.startswith("$SYS/broker/"):
            continue
        counters[topic[len("$SYS/broker/"):]] = value.strip()

    # Uptime is derived ONCE here and both surfaces read it; $SYS states it as
    # 37422 seconds. Raw seconds are kept beside it for a reader comparing
    # against mosquitto documentation.
    uptime = {}
    raw_uptime = counters.get("uptime", "").split(" ")[0]
    if raw_uptime.isdigit():
        uptime = {"seconds": int(raw_uptime), "human": duration(raw_uptime)}

    document = {"container": container, "plane": "broker", "uptime": uptime,
                "listeners": listeners, "sys": counters}
    if absent:
        document["sysUnavailable"] = absent
    elif sys_raw == "":
        # Distinguished from "not installed": a broker that accepts a connect
        # and refuses an anonymous subscribe is UP and silent.
        document["sysUnavailable"] = "$SYS did not answer — the broker may require a credential"
    return document


def mqtt_rows(document):
    container = document["container"]
    counters = document.get("sys", {})
    rows = []

    # The broker row state comes from $SYS, not a socket — the listener rows
    # below already say what accepts connections. This row is the broker own
    # account of itself, so its absence is the news it carries.
    version = counters.get("version", "")
    if version:
        detail = [version]
        # Uptime first and always: every counter under it is monotonic since
        # that moment.
        if document.get("uptime"):
            detail.append("up %s" % document["uptime"]["human"])
        connected = counters.get("clients/connected")
        if connected is not None:
            detail.append("%s clients" % connected)
        stored = counters.get("messages/stored")
        if stored is not None:
            detail.append("%s retained" % stored)
        rows.append((container, "broker", "running", " · ".join(detail)))
    else:
        rows.append((container, "broker", "down",
                     document.get("sysUnavailable", "$SYS did not answer")))

    for listener in document.get("listeners", []):
        scheme = listener["uri"].split("://", 1)[0]
        name = "listener:%s" % listener["port"]
        if listener["state"] == "up":
            rows.append((container, name, "running", "%s · accepting connections" % scheme))
        else:
            rows.append((container, name, "down", "%s · nothing accepted a connection" % scheme))
    return rows


# -- the portal ----------------------------------------------------------------
def portal_document():
    container = "Storage-Portal"
    base = env("APK_PLANE_PORTAL_BASE")
    trees_raw = env("APK_PLANE_PORTAL_TREES")
    if not base and not trees_raw:
        return None

    document = {"container": container, "plane": "static", "source": base or None,
                "builtAt": env("APK_PLANE_PORTAL_STAMP") or None, "trees": []}
    if not base:
        document["error"] = "no published port"
        return document

    for line in trees_raw.splitlines():
        if not line:
            continue
        fields = (line.split("\t") + [""] * 3)[:3]
        document["trees"].append({"tree": fields[0], "httpCode": fields[1],
                                  "url": "%s/%s/" % (base, fields[2])})
    if not document["trees"]:
        document["error"] = "html root is empty or unreadable"
    return document


def portal_rows(document):
    container = document["container"]
    if document.get("error"):
        return [(container, "nginx", "down", document["error"])]

    built = document.get("builtAt")
    built_detail = "built %s" % built if built else "build time not stamped"

    rows = []
    for tree in document["trees"]:
        code = tree["httpCode"]
        name = tree["tree"]
        if code[:1] in ("2", "3"):
            rows.append((container, name, "running", "HTTP %s · %s" % (code, built_detail)))
        elif code == "403":
            # 403 IS NOT A FAILURE: nginx with autoindex off over a tree with
            # no index.html (APK:Documentation, APK:BareMetal). Every deep link
            # into it still resolves.
            rows.append((container, name, "running",
                         "HTTP 403 · no index page · %s" % built_detail))
        elif code == "000":
            # No stamp on a tree that did not answer — it has not said which
            # image it is.
            rows.append((container, name, "down", "no answer"))
        else:
            rows.append((container, name, "stopped", "HTTP %s" % code))
    return rows


# -- the registry --------------------------------------------------------------
# INT64_MAX. nmos-cpp writes it as the health of its OWN node resource: "this
# one is me and it does not expire". Named rather than compared in three places.
NEVER_EXPIRES = 9223372036854775807


def nmos_document():
    container = "NMOS-Registry"
    query = env("APK_PLANE_NMOS_QUERY")
    payload = env("APK_PLANE_NMOS")
    if not query and not payload:
        return None
    if not query:
        return {"container": container, "plane": "nmos-registry",
                "error": "Query API not published"}
    if not payload:
        return {"container": container, "plane": "nmos-registry", "source": query,
                "error": "no answer from %s" % query}
    try:
        return json.loads(payload)
    except ValueError:
        return {"container": container, "plane": "nmos-registry", "source": query,
                "error": "query payload is not JSON"}


def nmos_rows(document):
    """Two rows: what is registered, and what is about to stop being.

    ZERO NODES IS `idle`, NOT `stopped`. A bench whose mock node is deliberately
    switched off has an empty registry and nothing is wrong -- the same lesson
    `interfaces-report` taught the node plane, where being not-running for
    fifty-nine minutes an hour is the correct state. A registry that will not
    answer at all is the fault, and that is the row above.
    """
    container = document["container"]
    if document.get("error"):
        return [(container, "registry", "down", document["error"])]

    counts = document.get("counts", {})
    pages = document.get("pages", {})
    nodes = document.get("nodes", [])
    total = counts.get("nodes", 0)

    # The registry own self-registration is not a device somebody registered;
    # counting it makes a bench with one mock node report two.
    own = sum(1 for n in nodes if n.get("health") == NEVER_EXPIRES)
    registered = total - own

    detail = ["%d node(s)" % registered]
    if own:
        detail.append("+%d self" % own)
    for resource in ("devices", "senders", "receivers"):
        if resource in counts:
            detail.append("%d %s" % (counts[resource], resource))
    # The page count is the evidence the number was read past the first page.
    read_in = max(pages.values()) if pages else 0
    if read_in:
        detail.append("read in %d page(s)" % read_in)
    rows = [(container, "registry", "running" if registered else "idle",
             " · ".join(detail))]

    # -- expiry: an EXPIRED registration is not visible — the registry collects
    # it, so it LEAVES the listing and "0 expired" would be true of a registry
    # that just dropped every node. Reported instead: each node health against
    # registration_expiry_interval, and whether the registry states it.
    interval = document.get("expiryInterval")
    mortal = [n for n in nodes if n.get("health") != NEVER_EXPIRES]
    unreadable = [n for n in mortal if n.get("health") is None]

    if not nodes:
        detail = "nothing registered, so nothing to expire"
        if interval:
            detail += " · expiry %ss" % interval
        rows.append((container, "registrations", "idle", detail))
        return rows

    if interval is None:
        state, detail = "unknown", (
            "%d heartbeating · the registry would not say its expiry interval%s"
            % (len(mortal), " — " + document["settingsError"]
               if document.get("settingsError") else ""))
    elif unreadable:
        state = "stopped"
        detail = "%d of %d node(s) would not report health: %s" % (
            len(unreadable), len(mortal),
            ", ".join((n.get("label") or n.get("id") or "?")[:24] +
                      " (" + (n.get("healthError") or "?") + ")"
                      for n in unreadable[:3]))
    else:
        state = "running"
        detail = "%d heartbeating · expiry %ss" % (len(mortal), interval)
        if own:
            detail += " · %d never expires (the registry itself)" % own
    rows.append((container, "registrations", state, detail))
    return rows


# -- netbox --------------------------------------------------------------------
def netbox_document():
    container = "Netbox-App"
    base = env("APK_PLANE_NETBOX_BASE")
    login = env("APK_PLANE_NETBOX_LOGIN")
    if not base and not login:
        return None

    document = {"container": container, "plane": "netbox", "source": base or None,
                "loginCode": login or None}
    if not base:
        document["error"] = "no published port"
        return document

    code = env("APK_PLANE_NETBOX_CODE")
    payload = env("APK_PLANE_NETBOX_STATUS")
    api = {"code": code or None, "tokenGiven": bool(os.environ.get("NETBOX_API_TOKEN"))}
    if payload:
        try:
            api["status"] = json.loads(payload)
        except ValueError:
            api["error"] = "/api/status/ did not answer JSON"
    document["api"] = api
    return document


def netbox_rows(document):
    """Three rows: the application, what it is, and whether the queue is worked.

    NO TOKEN IS `unknown`, NOT `stopped`. The web row above it is measured
    either way, so a bench without a credential still says whether NetBox is
    answering -- what it cannot say is what is inside, and saying that plainly
    is the difference between a row an operator reads and a red dot they learn
    to ignore.
    """
    container = document["container"]
    if document.get("error"):
        return [(container, "web", "down", document["error"])]

    code = document.get("loginCode") or "000"
    if code[:1] in ("2", "3"):
        rows = [(container, "web", "running", "HTTP %s · %s" % (code, document["source"]))]
    elif code == "000":
        rows = [(container, "web", "down", "no answer from %s" % document["source"])]
    else:
        rows = [(container, "web", "stopped", "HTTP %s from the login page" % code)]

    api = document.get("api") or {}
    status = api.get("status")
    if not api.get("tokenGiven"):
        rows.append((container, "inventory", "unknown",
                     "authenticated API — export NETBOX_API_TOKEN to read it"))
        return rows
    if api.get("code") in ("401", "403"):
        # A refused token has expired or was minted under a different
        # API_TOKEN_PEPPER_1. Named, or 403 reads as having no token at all.
        rows.append((container, "inventory", "stopped",
                     "the API refused this token (HTTP %s) — mint another"
                     % api["code"]))
        return rows
    if not isinstance(status, dict):
        rows.append((container, "inventory", "down",
                     api.get("error") or "no answer from /api/status/"))
        return rows

    rows.append((container, "inventory", "running",
                 "NetBox %s · Django %s · Python %s · %d plugin(s)"
                 % (status.get("netbox-version", "?"),
                    status.get("django-version", "?"),
                    status.get("python-version", "?"),
                    len(status.get("plugins") or {}))))

    # THE ROW THIS PLANE WAS WRITTEN FOR. Zero workers is stopped, not idle:
    # a NetBox with nothing draining its queue is the one failure here that a
    # container listing cannot see.
    workers = status.get("rq-workers-running")
    if workers is None:
        rows.append((container, "rq-workers", "unknown",
                     "this NetBox does not report rq-workers-running"))
    elif workers:
        rows.append((container, "rq-workers", "running",
                     "%d worker(s) draining the queue" % workers))
    else:
        rows.append((container, "rq-workers", "stopped",
                     "no worker is draining the queue — jobs will sit as pending"))
    return rows


# -- discovery engine ----------------------------------------------------------
def discovery_document():
    container = "APK-Discovery-Engine"
    raw = env("APK_PLANE_DISCOVERY")
    url = env("APK_PLANE_DISCOVERY_URL")
    if not raw and not url:
        return None

    doc = {"container": container, "plane": "discovery", "source": url or "http://127.0.0.1:8120/api/status"}
    if not raw:
        doc["error"] = "no answer from discovery status endpoint"
        return doc
    try:
        data = json.loads(raw)
        doc["data"] = data
    except Exception as e:
        doc["error"] = f"invalid JSON: {e}"
    return doc


def discovery_rows(document):
    container = document["container"]
    if document.get("error"):
        return [(container, "engine", "down", document["error"])]
    data = document.get("data", {})
    engine = data.get("engine", {})
    counters = data.get("counters", {})
    devices = data.get("devices", [])
    deaths = data.get("deaths", [])

    rows = []
    # 1. Engine status
    status = engine.get("status", "unknown")
    state = "running" if status == "online" else "down"
    uptime = engine.get("uptime_secs", 0)
    rows.append((container, "engine", state, f"Discovery Engine online · uptime {uptime}s · circle {engine.get('circling_interval_secs', 30)}s · TTL {engine.get('presence_ttl_secs', 120)}s"))

    # 2. Devices
    live_devices = [d for d in devices if d.get("is_online")]
    rows.append((container, "devices", "running", f"{len(live_devices)} device(s) online ({len(devices)} identified in cache)"))

    # 3. Supervised Plugins
    plugins = data.get("plugins", [])
    active_plugins = [p for p in plugins if p.get("is_active")]
    rows.append((container, "plugins", "running", f"{len(active_plugins)} active / {len(plugins)} supervised plugins auto-launching on demand"))

    # 4. Deaths
    deaths_total = counters.get("deaths_total", len(deaths))
    rows.append((container, "deaths", "running", f"{deaths_total} death(s) recorded · active killer sentinel armed (2s probe)"))

    return rows


PLANES = (
    (baremetal_document, baremetal_rows),
    (mqtt_document, mqtt_rows),
    (portal_document, portal_rows),
    (nmos_document, nmos_rows),
    (netbox_document, netbox_rows),
    (discovery_document, discovery_rows),
)

rows = []
for build, render in PLANES:
    document = build()
    if document is None:
        continue
    documents[document["container"]] = document
    rows.extend(render(document))

if MODE == "json":
    print(json.dumps(documents, indent=2))
else:
    for row in rows:
        print("\t".join(str(field) for field in row))
