#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 What is running INSIDE each container (app plane, not port plane).
#   ./apps.sh                       TAB rows: CONTAINER APP STATE DETAIL
#   ./apps.sh --json                every field of every plane, keyed by container
#   ./apps.sh [--json] <container>  one container
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/_common.sh"

# STATE: running | idle (periodic, exited 0, waiting on its clock) | stopped |
#        disabled (roster has it, this box switched it off) | down (container up,
#        app plane will not answer)
# ⚠️ Spell no port. Every URL comes from endpoints.sh, the one port table; this
#    walks the app plane behind the address it returns. Container names DO live
#    here — the app plane is per-image, so enumerating it needs the image.
# Every plane is read ONCE into a document: --json prints it, rows render FROM
# it, so no row field can exist outside the document.
# Below the source line on purpose — the old check.sh prologue lane (retired in
# 2240c51e5) measured the comment run a file opens with.

MODE=rows
if [ "${1:-}" = "--json" ]; then
    MODE=json
    shift
fi
WANT="${1:-}"

wanted() { [ -z "$WANT" ] || [ "$WANT" = "$1" ]; }

# ONE `docker ps` AND ONE endpoints.sh PER CONTAINER, PER RUN (PLAN-3319.01).
# Every gatherer asked `docker ps` again, and every label asked endpoints.sh
# again — a whole script, _common.sh and all — so one scan ran endpoints.sh a
# dozen times for six containers, and this script cost ~1.4 s of CPU on the
# dashboard's 15 s beat. Both answers are read once and reused; endpoints.sh's
# output is kept in a per-run folder because endpoint_uri runs inside `$( )`,
# where a shell variable set by one call is gone before the next.
_RUNNING_NAMES=""
_RUNNING_READ=""
container_is_up() {
    if [ -z "$_RUNNING_READ" ]; then
        _RUNNING_NAMES="$(docker ps --format '{{.Names}}' 2>/dev/null)"
        _RUNNING_READ=1
    fi
    printf '%s\n' "$_RUNNING_NAMES" | grep -qx "$1"
}

_ENDPOINT_CACHE="$(mktemp -d "${TMPDIR:-/tmp}/apps-endpoints.XXXXXX" 2>/dev/null)" || _ENDPOINT_CACHE=""
[ -n "$_ENDPOINT_CACHE" ] && trap 'rm -rf "$_ENDPOINT_CACHE"' EXIT

# The up URI endpoints.sh reports for a container, or empty.
# A label may carry its stack after it — "MQTT broker (DATABUS.Broker.MQTT)" — so the
# wanted label matches exactly or followed by " (" (the broker had no app plane since
# its labels gained that suffix; found in ROAD-3776).
endpoint_uri() {
    local container="$1" want_label="$2" cached
    if [ -n "$_ENDPOINT_CACHE" ]; then
        cached="$_ENDPOINT_CACHE/$(printf '%s' "$container" | tr -c 'A-Za-z0-9._-' '_')"
        [ -f "$cached" ] || "$MANAGEMENT_SCRIPTS_DIR/endpoints.sh" "$container" > "$cached" 2>/dev/null
        awk -F'\t' -v label="$want_label" '($3 == label || index($3, label " (") == 1) && $5 == "up" { print $4; exit }' "$cached"
        return 0
    fi
    "$MANAGEMENT_SCRIPTS_DIR/endpoints.sh" "$container" 2>/dev/null \
        | awk -F'\t' -v label="$want_label" '($3 == label || index($3, label " (") == 1) && $5 == "up" { print $4; exit }'
}

# Is anything actually listening at host:port. bash /dev/tcp (no nc dependency);
# timeout bounds an address that black-holes. A docker mapping says only what
# docker INTENDED — a dead listener in a running container still has its port.
tcp_answers() {
    local host="$1" port="$2"
    timeout 2 bash -c "exec 3<>/dev/tcp/$host/$port" 2>/dev/null
}

# host and port out of any of the URI shapes endpoints.sh emits.
uri_host() { printf '%s' "${1#*://}" | sed 's|/.*||; s|.*@||; s|:.*||'; }
uri_port() { printf '%s' "${1#*://}" | sed 's|/.*||; s|.*:||'; }

# ==============================================================================
# THE PLANES. Raw input only — a payload, a listing, an exit code. Every verdict
# is the renderer at the foot of the file, which holds the whole document.
# ==============================================================================

# ── THE BAREMETAL NODE: the supervisor roster.
# /status is the only authority: docker top shows the same python3 seven times,
# and the per-box APK_AGENT_<ID> enabled flag is nowhere in the process table —
# an agent deliberately off and an agent that died look identical from outside.
# Periodic agents are why STATE is not a boolean: interfaces-report is
# restartPolicy never / everySeconds 3600 and is SUPPOSED to be down 59 min/hr.
gather_baremetal() {
    local container=Node-BareMetal
    wanted "$container" || return 0
    container_is_up "$container" || return 0

    APK_PLANE_BAREMETAL_URL="$(endpoint_uri "$container" 'BareMetal supervisor status')"
    if [ -n "$APK_PLANE_BAREMETAL_URL" ]; then
        APK_PLANE_BAREMETAL="$(curl -fsS --max-time 3 "$APK_PLANE_BAREMETAL_URL" 2>/dev/null)"
    fi

    # The protocol plane is a SECOND question, not the roster: 16 of 23 modules
    # publish a retained status = online that no measurement produced. Its own
    # variable and its own rows — a MODULE is not an AGENT.
    # Longer timeout than /status: the census holds an MQTT subscription open
    # for a settle time. Cached behind the address for one heartbeat interval.
    APK_PLANE_PROTOCOLS_URL="$(endpoint_uri "$container" 'BareMetal protocol modules')"
    if [ -n "$APK_PLANE_PROTOCOLS_URL" ]; then
        APK_PLANE_PROTOCOLS="$(curl -fsS --max-time 12 "${APK_PLANE_PROTOCOLS_URL}.json" 2>/dev/null)"
    fi
}

# ── THE BROKER: its own $SYS tree, plus a real connection per listener.
# Up 10 hours is equally true of a mosquitto holding 31 clients and one holding
# none, which is the difference an operator is looking for.
# $SYS is the only source (mosquitto has no HTTP surface — do not invent one).
# Read with -W plus stdbuf -oL, never timeout … | head: mosquitto_sub buffers
# and an outside SIGTERM discards what it has not flushed, so the inventory
# comes back empty from a broker that answered everything.
# Uptime is checked before the counters are believed — they are monotonic since
# start, so a big number after a restart is not throughput.
# $SYS can be REFUSED without the broker being down (an authenticated broker
# accepts a connect and denies an anonymous subscribe). Listener rows come from
# the connection, the broker row from $SYS, and they may disagree: that is
# exactly "up, but it will not tell you".
gather_mqtt() {
    local container=Broker-Mosquitto
    wanted "$container" || return 0
    container_is_up "$container" || return 0

    local native ws host port
    native="$(endpoint_uri "$container" 'MQTT broker')"
    ws="$(endpoint_uri "$container" 'MQTT over WebSockets')"

    APK_PLANE_MQTT_LISTENERS=""
    for uri in "$native" "$ws"; do
        [ -n "$uri" ] || continue
        host="$(uri_host "$uri")"
        port="$(uri_port "$uri")"
        if tcp_answers "$host" "$port"; then
            APK_PLANE_MQTT_LISTENERS+="${uri}"$'\t'"${port}"$'\t'up$'\n'
        else
            APK_PLANE_MQTT_LISTENERS+="${uri}"$'\t'"${port}"$'\t'down$'\n'
        fi
    done

    # $SYS is read on the NATIVE listener only — WebSockets is the same broker
    # through a second door.
    APK_PLANE_MQTT_SYS=""
    if [ -n "$native" ] && command -v mosquitto_sub >/dev/null 2>&1; then
        APK_PLANE_MQTT_SYS="$(stdbuf -oL mosquitto_sub \
            -h "$(uri_host "$native")" -p "$(uri_port "$native")" \
            -t '$SYS/broker/#' -v -W 3 2>/dev/null)"
    elif [ -n "$native" ]; then
        APK_PLANE_MQTT_SYS_ABSENT="mosquitto-clients is not installed on this host"
    fi
}

# ── THE PORTAL: the trees nginx actually serves.
# Listed off the container rather than the Dockerfile (the COPY list moves) and
# then FETCHED — a directory present in the image still 404s when the tree
# inside it has no index.
# Symlinked aliases (FrontEnd, engine, BareMetal, Documentation) are skipped:
# the same app under a second name doubles every row to say one thing twice.
gather_portal() {
    local container=Storage-Portal
    wanted "$container" || return 0
    container_is_up "$container" || return 0

    APK_PLANE_PORTAL_BASE="$(endpoint_uri "$container" 'Web Portal')"
    [ -n "$APK_PLANE_PORTAL_BASE" ] || return 0

    local trees
    # for d in */, not find -printf: nginx:alpine ships busybox find, which has
    # neither -printf nor -mindepth and printed nothing.
    # -L BEFORE -d, because -d follows the link: the four symlinked aliases are
    # directories by that test, so without it five trees listed as eight apps.
    trees="$(docker exec "$container" sh -c \
        'cd /usr/share/nginx/html && for d in */; do d="${d%/}"; [ -L "$d" ] && continue; [ -d "$d" ] && printf "%s\n" "$d"; done' 2>/dev/null)"

    # Image build stamp, read once and carried on every tree. Trees arrive by
    # COPY, so what nginx serves is a photograph of the repo at build time and
    # "running · HTTP 200" is true of any build.
    # NOT a state: a portal serving last week is what a release is, and a red
    # row teaches the operator to ignore the row.
    # An older image has no marker and says so — COPY preserves the SOURCE
    # mtimes, so reading one prints a confident wrong date.
    APK_PLANE_PORTAL_STAMP="$(docker exec "$container" \
        cat /usr/share/nginx/html/.build-stamp 2>/dev/null | tr -d '\r\n')"

    # APK:OS first: it is the desktop the portal exists to serve and the other
    # trees are what its windows open. sort -s keeps glob order below it, which
    # is what makes the rest of the rows stable between refreshes.
    trees="$(printf '%s\n' "$trees" \
        | awk -F'\n' '{ print ($0 == "APK:OS" ? 0 : 1) "\t" $0 }' \
        | sort -s -k1,1n | cut -f2-)"

    APK_PLANE_PORTAL_TREES=""
    local tree encoded code
    while IFS= read -r tree; do
        [ -z "$tree" ] && continue
        # curl parses APK: before the first / as a URI scheme. Encode it.
        encoded="${tree//:/%3A}"
        code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 \
            "$APK_PLANE_PORTAL_BASE/$encoded/" 2>/dev/null)"
        APK_PLANE_PORTAL_TREES+="${tree}"$'\t'"${code}"$'\t'"${encoded}"$'\n'
    done <<<"$trees"

}


# ── THE NMOS REGISTRY: how many nodes it holds, and which are near collection.
# Up 3 hours on a registry holding nothing reads exactly like a healthy one.
# ⚠️ THE QUERY API PAGES SILENTLY — a clean 200 returned 10 of 55 rows here.
#    Page size appears only in X-Paging-Limit and Link, paging.limit caps at
#    100, and there is NO total-count header, so len(json) is a confident wrong
#    number. METHOD: follow Link rel="prev" until a page comes back empty and
#    union the ids. prev, not next: paging.order=update returns newest first,
#    so next is empty immediately (measured over 55 senders: 55, 10, 5, 2 at
#    limits 100, 10, 5, 2 — four clean 200s, three wrong; prev returns 55 at
#    every limit). X-Paging-Limit is the page SIZE, not a total.
# Expiry comes from IS-04 /health/nodes/{id} on the Registration API; nmos-cpp
# publishes no health endpoint. An EXPIRED registration is invisible — the
# registry collects it, so it LEAVES the listing — so what is reported is the
# APPROACH to expiry per node against registration_expiry_interval from the
# registry settings.
# health 9223372036854775807 is INT64_MAX and means never: nmos-cpp marks its
# OWN self-registration that way. Counted apart, or a bench with one mock node
# reports two nodes.
gather_nmos() {
    local container=NMOS-Registry
    wanted "$container" || return 0
    container_is_up "$container" || return 0

    local query registration settings
    query="$(endpoint_uri "$container" 'NMOS IS-04 Query API')"
    registration="$(endpoint_uri "$container" 'NMOS IS-04 Registration API')"
    settings="$(endpoint_uri "$container" 'NMOS registry settings')"

    APK_PLANE_NMOS_QUERY="$query"
    if [ -z "$query" ]; then
        return 0
    fi

    # python, because the TERMINATION CONDITION is a property of the parsed
    # body and a bash loop matching [] pages for ever. It gathers only: counts,
    # ids, health values and the settings number go out raw, and every verdict
    # is taken in the renderer.
    APK_PLANE_NMOS="$(APK_NMOS_QUERY="$query" APK_NMOS_REGISTRATION="$registration" \
        APK_NMOS_SETTINGS="$settings" python3 - <<'NMOSPY'
import json, os, urllib.error, urllib.parse, urllib.request

QUERY = os.environ["APK_NMOS_QUERY"].rstrip("/")
REGISTRATION = os.environ.get("APK_NMOS_REGISTRATION", "").rstrip("/")
SETTINGS = os.environ.get("APK_NMOS_SETTINGS", "")
TIMEOUT = 4


def get(url):
    with urllib.request.urlopen(url, timeout=TIMEOUT) as response:
        return json.loads(response.read().decode("utf8")), response.headers


def links(headers):
    """The `Link` header as {rel: url}."""
    out = {}
    for part in headers.get("Link", "").split(","):
        if "<" in part and 'rel="' in part:
            out[part.split('rel="')[1].split('"')[0]] = part[part.index("<") + 1:part.index(">")]
    return out


def collect(resource):
    """Every entry of a Query API collection, and how many pages it took.

    IT WALKS `rel="prev"`, AND `rel="next"` IS THE WRONG ONE. That reads
    backwards and it is not: the default `paging.order=update` returns the
    collection NEWEST FIRST, so `prev` moves toward older entries -- deeper into
    the set -- while `next` moves toward entries that do not exist yet. On a
    registry that is not being written to, `next` returns an empty page
    immediately.

    Measured 2026-09-05 against 55 senders, following `next`:

        paging.limit=100 -> 55 in 2 pages     the whole set fits the first page
        paging.limit= 10 -> 10 in 2 pages     WRONG, and it looks exactly right
        paging.limit=  5 ->  5 in 2 pages
        paging.limit=  2 ->  2 in 2 pages

    Every one of those is a clean 200 and a plausible number. Following `prev`
    returns 55 at every limit from 100 down to 3, in 2, 7, 12 and 20 pages.
    That invariance -- the same total at four page sizes -- is the assertion
    this method rests on, and with no total published anywhere it is the only
    proof available. `PODS/POD.protocols/PROTOCOL.discovery.NMOS/SRC/paging_audit.py` re-runs
    it against a live registry and names the entries a page size missed.

    `paging.limit=100` is the API's own cap, asked for explicitly so the page
    count is a fact about this registry rather than about its default of 10.

    Ids rather than a running list, because the first page of a `prev` walk and
    the unpaged default response are the same page: summing lengths would count
    it twice.
    """
    url = "%s/%s?paging.limit=100" % (QUERY, resource)
    ids, pages, seen = set(), 0, set()
    while url and url not in seen and pages < 500:
        seen.add(url)
        page, headers = get(url)
        pages += 1
        if not page:
            break
        ids.update(entry.get("id") for entry in page)
        url = links(headers).get("prev")
    return ids, pages


document = {"container": "NMOS-Registry", "plane": "nmos-registry",
            "source": QUERY, "counts": {}, "pages": {}}
try:
    for resource in ("nodes", "devices", "senders", "receivers"):
        ids, pages = collect(resource)
        document["counts"][resource] = len(ids)
        document["pages"][resource] = pages
    # The node LIST is re-read unpaged only because it is small enough to be;
    # counts["nodes"] above is the paged number and the reported one. If they
    # disagree the paging is wrong, which is the assertion below.
    listing, _ = get("%s/nodes?paging.limit=100" % QUERY)
    document["nodes"] = [{"id": n.get("id"), "label": n.get("label"),
                          "hostname": n.get("hostname")} for n in listing]
    if len(document["nodes"]) != document["counts"]["nodes"]:
        document["pagingWarning"] = (
            "the unpaged node listing holds %d and the paged walk found %d"
            % (len(document["nodes"]), document["counts"]["nodes"]))
except (urllib.error.URLError, OSError, ValueError) as exc:
    document["error"] = "%s did not answer — %s" % (QUERY, exc)
    print(json.dumps(document))
    raise SystemExit(0)

if SETTINGS:
    try:
        settings, _ = get(SETTINGS)
        document["expiryInterval"] = settings.get("registration_expiry_interval")
    except (urllib.error.URLError, OSError, ValueError) as exc:
        document["settingsError"] = str(exc)

# Health is per node, from the REGISTRATION API where IS-04 puts it. A node the
# registry already collected is simply absent above, so a 404 here is a
# registration that expired between the two reads — reported, not swallowed.
if REGISTRATION:
    for node in document.get("nodes", []):
        url = "%s/health/nodes/%s" % (REGISTRATION, urllib.parse.quote(node["id"]))
        try:
            health, _ = get(url)
            # IS-04 spells health as a STRING of seconds, normalised here:
            # "9223372036854775807" == 9223372036854775807 is False, and the
            # self-registration was counted as a real device until this line.
            raw = health.get("health")
            try:
                node["health"] = int(raw)
            except (TypeError, ValueError):
                node["health"] = None
                node["healthError"] = "health is not a number: %r" % (raw,)
        except urllib.error.HTTPError as exc:
            node["health"] = None
            node["healthError"] = "HTTP %s" % exc.code
        except (urllib.error.URLError, OSError, ValueError) as exc:
            node["health"] = None
            node["healthError"] = str(exc)

print(json.dumps(document))
NMOSPY
)"
}

# ── NETBOX: the web application, and whether anything works its queue.
# Netbox-Worker can be a running healthy container — its healthcheck greps its
# own process table — while nothing drains the queue, and every symptom arrives
# hours later as a job stuck pending. rq-workers-running is the number that
# settles it, and it needs a credential.
# So the plane splits in two: what is readable anonymously (is the application
# answering) and what needs a token (what it is, and the queue). No
# NETBOX_API_TOKEN is reported as unknown, not as a fault.
# Mint one in the UI (user menu → API Tokens) and export it.
# The header is NOT spelled here: _common.sh::netbox_auth_header is the one
# shell spelling, because NetBox refuses a MALFORMED header with the same 403
# as an unprivileged token. It prints nothing and returns 1 when no token is
# set, which is the [ -n "$header" ] below.
gather_netbox() {
    local container=Netbox-App
    wanted "$container" || return 0
    container_is_up "$container" || return 0

    APK_PLANE_NETBOX_BASE="$(endpoint_uri "$container" 'NetBox')"
    if [ -z "$APK_PLANE_NETBOX_BASE" ]; then
        return 0
    fi

    # The one page an unauthenticated client may see, and the same one the
    # container healthcheck asks for. A code, not a body.
    APK_PLANE_NETBOX_LOGIN="$(curl -s -o /dev/null -w '%{http_code}' --max-time 4 \
        "${APK_PLANE_NETBOX_BASE%/}/login/" 2>/dev/null)"

    APK_PLANE_NETBOX_STATUS=""
    APK_PLANE_NETBOX_CODE=""
    local header
    header="$(netbox_auth_header)"
    if [ -n "$header" ]; then
        local api
        api="$(endpoint_uri "$container" 'NetBox REST API')"
        api="${api:-${APK_PLANE_NETBOX_BASE%/}/api/}"
        # The code is captured SEPARATELY from the body: a 403 answers with a
        # JSON body of its own, so "did not parse" and "was refused" are
        # otherwise indistinguishable downstream.
        APK_PLANE_NETBOX_CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
            -H "$header" \
            "${api%/}/status/" 2>/dev/null)"
        if [ "$APK_PLANE_NETBOX_CODE" = "200" ]; then
            APK_PLANE_NETBOX_STATUS="$(curl -s --max-time 5 \
                -H "$header" \
                "${api%/}/status/" 2>/dev/null)"
        fi
    fi

}

gather_discovery() {
    local container=APK-Discovery-Engine
    wanted "$container" || return 0
    container_is_up "$container" || return 0

    APK_PLANE_DISCOVERY_URL="$(endpoint_uri "$container" 'Discovery REST API / Status')"
    if [ -z "$APK_PLANE_DISCOVERY_URL" ]; then
        APK_PLANE_DISCOVERY_URL="http://127.0.0.1:8120/status"
    fi
    if [ -n "$APK_PLANE_DISCOVERY_URL" ]; then
        APK_PLANE_DISCOVERY="$(curl -fsS --max-time 3 "http://127.0.0.1:8120/api/status" 2>/dev/null)"
    fi
}

gather_baremetal
gather_mqtt
gather_portal
gather_nmos
gather_netbox
gather_discovery

# ==============================================================================
# THE RENDERER, apps_render.py beside this file. One document per plane, then
# rows out of the documents.
# ⚠️ Payloads travel in FILES, one per APK_PLANE_* variable in a per-run folder
#    named by APK_PLANE_DIR (ROAD-3776). Never export them: the BareMetal roster
#    is ~254 KB and Linux caps one environment string at 128 KB (MAX_ARG_STRLEN),
#    so an exported plane made every exec after it — grep, curl, the renderer —
#    fail "Argument list too long" and the app plane came back empty. Not stdin
#    either: it was a heredoc once, and a <<< beside it REPLACED it.
# ==============================================================================
_PLANE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/apps-planes.XXXXXX")" || {
    echo "apps.sh: cannot make a folder for the plane payloads" >&2
    exit 1
}
trap 'rm -rf "$_ENDPOINT_CACHE" "$_PLANE_DIR"' EXIT
for _plane in "${!APK_PLANE_@}"; do
    printf '%s' "${!_plane}" > "$_PLANE_DIR/$_plane"
done
APK_PLANE_DIR="$_PLANE_DIR" APK_PLANE_MODE="$MODE" APK_PLANE_WANT="$WANT" \
    python3 "$MANAGEMENT_SCRIPTS_DIR/apps_render.py"
