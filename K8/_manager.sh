#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: DockTor's own identity, address and site, and the
# containers it must not take with it.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# ── The manager's identity, read off docker-compose.manager.yml rather than
# typed: panic.sh needs the container NOT to kill, manager.sh needs the compose
# file, and a second spelling of `DockTor` turns the spare into a kill.
# Walked from DOCKERS_DIR (the bound checkout), not from this folder —
# Dockerfile.manager does not COPY the compose file, so /app has no such path.
# The fallback literal is deliberate: an unset name makes panic.sh's exclusion
# match nothing and the panic takes the manager with it.
# ⚠️ EVERY SPELLING, AND THE LAST ONE IS THE WALK. Both of the two this file
#    used to carry were wrong at once — `APK:docktor` is not the folder (it is
#    `APK:Docktor`), and the relative fallback counted one `..` too many (K8/ is
#    directly under the stack root, so `../../Docker` is PODS/Docker). The
#    variable therefore named a file that does not exist, and NOTHING SAID SO:
#    · stacks.sh puts this path in its DRIVEN set, so DockTor's own row read
#      `driven: no` — the dashboard drew it in the band for stacks nothing here
#      can fix, with a command to paste, beside a button it should have had.
#    · manager_compose_value() read an empty file, so MANAGER_CONTAINER fell
#      back to the literal `DockTor` and MANAGER_IMAGE to `docktor:local`.
#    · COMPOSE_MANAGER pointed `-f` at nothing, so every verb that mounts the
#      manager would have failed on the compose file rather than on anything
#      real.
#    A missing file here is silent by construction — compose warns, awk reads
#    nothing, a realpath still compares — which is why it is worth four
#    candidates and this comment.
for _candidate in \
    "$DOCKERS_DIR/POD.manager/MANAGER.Docktor/Docker/docker-compose.manager.yml" \
    "$DOCKERS_DIR/APK:Docktor/Docker/docker-compose.manager.yml" \
    "$DOCKERS_DIR/APK:docktor/Docker/docker-compose.manager.yml" \
    "$DOCKERS_DIR/Docktor/Docker/docker-compose.manager.yml" \
    "$MANAGEMENT_SCRIPTS_DIR/../Docker/docker-compose.manager.yml" \
    "$MANAGEMENT_SCRIPTS_DIR/../../Docker/docker-compose.manager.yml"; do
    if [ -f "$_candidate" ]; then
        MANAGER_COMPOSE_FILE="$(cd "$(dirname "$_candidate")" && pwd)/$(basename "$_candidate")"
        break
    fi
done
unset _candidate
# Absent everywhere: keep the first spelling so the error names the path it
# wanted rather than an empty `-f`.
[ -z "${MANAGER_COMPOSE_FILE:-}" ] \
    && MANAGER_COMPOSE_FILE="$DOCKERS_DIR/APK:Docktor/Docker/docker-compose.manager.yml"

manager_compose_value() {
    [ -f "$MANAGER_COMPOSE_FILE" ] || return 0
    awk -v key="$1" '
        $0 ~ "^[[:space:]]+" key ":" {
            value = substr($0, index($0, ":") + 1)
            sub(/[[:space:]]*#.*$/, "", value)
            gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
            gsub(/^["'"'"']|["'"'"']$/, "", value)
            if (length(value)) { print value; exit }
        }' "$MANAGER_COMPOSE_FILE"
}

MANAGER_CONTAINER="$(manager_compose_value container_name)"
MANAGER_IMAGE="$(manager_compose_value image)"
if [ -z "$MANAGER_CONTAINER" ]; then
    MANAGER_CONTAINER="DockTor"
    MANAGER_NAME_GUESSED=1
fi
[ -z "$MANAGER_IMAGE" ] && MANAGER_IMAGE="docktor:local"


COMPOSE_MANAGER=("${COMPOSE_BASE[@]}" -f "$MANAGER_COMPOSE_FILE")

# ── THE ADDRESS DOCKTOR ANSWERS ON, read off its compose file rather than
# typed. It was written `http://127.0.0.1:8765/` in up.sh, rebuild-all.sh,
# manager.sh and cli.py — four copies of a port that is declared in exactly one
# place, three rungs from anything that would notice them disagreeing.
MANAGER_PORT="$(manager_compose_value APK_MANAGER_PORT)"
[ -z "$MANAGER_PORT" ] && MANAGER_PORT=8765
MANAGER_URL="http://localhost:$MANAGER_PORT/"

# manager_answering [seconds] — is a DockTor serving on that port right now?
# /api/health and not a TCP probe: the port is answered by whatever holds it,
# and "something is listening" is not the question any caller here is asking.
manager_answering() {
    if command -v curl >/dev/null 2>&1; then
        curl -fsS -m "${1:-2}" "${MANAGER_URL}api/health" >/dev/null 2>&1
    else
        python3 -c "import sys,urllib.request;urllib.request.urlopen('${MANAGER_URL}api/health',timeout=${1:-2})" \
            >/dev/null 2>&1
    fi
}

# manager_instance — WHICH manager answered, as `kind<TAB>pid<TAB>hostname`.
#     read -r kind pid host <<<"$(manager_instance)"
# kind is `container` | `terminal` | `unidentified` | `` (nothing answered).
# WHY IT IS NOT A CONTAINER LOOKUP: the manager runs network_mode: host, so
# 127.0.0.1:8765 is the bench loopback and a manager started at a terminal
# answers it identically to the one in the container — `manager.sh status`
# printed "API answering" over a restart-looping container for exactly that
# reason. `instance` in the /api/health payload is who answered, and this is the
# one place it is read: manager.sh reports it and launch.sh names the hand the
# verb is being given to.
# THREE ANSWERS AND NOT TWO: a manager older than the `instance` key answers
# without saying who it is, and calling that "a terminal" would be a guess
# printed as a finding.
# THE FETCH IS PYTHON'S TOO, not curl piped into it: this reader has to be able
# to tell "nothing answered" (no output) from "answered without saying", and a
# pipe from a curl that failed and a pipe from a curl that returned a payload
# with no `instance` key arrive here as the same empty stdin.
manager_instance() {
    APK_HEALTH_URL="${MANAGER_URL}api/health" APK_HEALTH_WAIT="${1:-4}" python3 -c '
import json, os, urllib.request
try:
    with urllib.request.urlopen(os.environ["APK_HEALTH_URL"],
                                timeout=float(os.environ["APK_HEALTH_WAIT"])) as answer:
        instance = (json.loads(answer.read(200_000)) or {}).get("instance")
except Exception:
    raise SystemExit(0)
if not isinstance(instance, dict):
    print("unidentified\t?\t?")
else:
    print("%s\t%s\t%s" % ("container" if instance.get("containerised") else "terminal",
                          instance.get("pid", "?"), instance.get("hostname", "?")))
' 2>/dev/null
}

# open_manager_site [seconds] — raise the dashboard AS SOON AS IT ANSWERS.
# THE POINT IS THE MOMENT. up.sh and rebuild-all.sh each opened a browser on
# their LAST line, which on a clean rebuild is ten minutes after the tool that
# would have shown you the build was up — and the one thing a person wants
# while a bench rebuilds is the page that draws it. DockTor is mounted first
# now; this is called the moment that mount returns, and it waits for the
# server inside the container to bind before spending the click.
# ONCE PER RUN, AND THE RUN IS THE PROCESS TREE: APKAUDIO_SITE_OPENED is
# EXPORTED, so rebuild-all.sh → up-stack.sh → here cannot open three tabs.
#   APKAUDIO_NO_OPEN=1   never open anything (CI, ssh, a second screen)
# NEVER FROM INSIDE THE CONTAINER: there is no browser there, and asking for one
# is how a service exits two seconds after it starts.
open_manager_site() {
    local waited=0 limit="${1:-45}"
    [ "${APKAUDIO_NO_OPEN:-0}" = "1" ] && return 0
    [ "${APKAUDIO_SITE_OPENED:-0}" = "1" ] && return 0
    [ -f /.dockerenv ] && return 0
    export APKAUDIO_SITE_OPENED=1

    while [ "$waited" -lt "$limit" ]; do
        if manager_answering 2; then
            # A DISPLAY IS NOT GUARANTEED and its absence is not a failure: over
            # ssh the URL is the whole answer, and a webbrowser call there opens
            # a text browser in the middle of the build log.
            if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
                log_info "DockTor is up — opening $MANAGER_URL"
                # 9<&-: a browser this starts outlives the run, and must not
                # carry the mount lock (hold_mount_lock) away with it.
                python3 -c "import webbrowser; webbrowser.open('$MANAGER_URL')" 2>/dev/null 9<&- \
                    || xdg-open "$MANAGER_URL" >/dev/null 2>&1 9<&- \
                    || log_warn "Could not raise a browser. It is at $MANAGER_URL"
            else
                log_info "DockTor is up at $MANAGER_URL (no display here, so nothing was opened)"
            fi
            announce MANAGER_SITE_OPENED "{\"url\":\"$MANAGER_URL\",\"waited_seconds\":$waited}"
            return 0
        fi
        sleep 1
        waited=$((waited + 1))
    done

    # NOT AN ERROR AND NOT SILENT. The mount may still be starting, and the
    # caller is usually in the middle of building eight more stacks.
    log_warn "DockTor did not answer on $MANAGER_URL within ${limit}s; carrying on."
    announce MANAGER_SITE_TIMEOUT "{\"url\":\"$MANAGER_URL\",\"waited_seconds\":$limit}"
    return 0
}

# containers_except_manager <ps-args...> — ids of every container but the
# manager (`docker ps -q` includes it, and panic.sh killed its own process).
# Matched on NAME: the manager shares the `apk-audio` project with the stacks
# it manages, and NMOS is outside that project, so no label separates them.
# THE BROKER IS SPARED WITH IT (see is_protected_container): panic and nuke
# both walk this list, and a bench whose bus is gone cannot report its own
# recovery.
containers_except_manager() {
    docker ps "$@" --format '{{.ID}}\t{{.Names}}' 2>/dev/null \
        | awk -F'\t' -v skip="$MANAGER_CONTAINER" -v broker="$BROKER_CONTAINER" \
            '$2 != skip && $2 != broker && length($1) { print $1 }'
}

# ── CONTAINERS THIS ECOSYSTEM STARTED THAT COMPOSE CANNOT SEE.
# ⚠️ `docker compose down` STOPS ONLY WHAT A COMPOSE FILE DECLARES, and that is
#    not the whole bench any more. Node-BareMetal's instrument launcher
#    (POD:APK_THICK/APK:BareMetal/SRC/Baremetal.Manager/instrument_launcher.py)
#    creates a container PER DISCOVERED INSTRUMENT straight through
#    /var/run/docker.sock. Those containers carry `apk.audio.*` labels and NO
#    `com.docker.compose.project` at all, so every compose verb in this folder
#    walks straight past them — which is how "🛑 Stop All Containers" came to
#    leave 44 running and how the bench then looked like something was
#    restarting them behind a watchdog that was switched off.
# THEY ALSO RESTART THEMSELVES, TWICE OVER, and neither is DockTor's doing:
#   · the launcher gives every one `RestartPolicy: unless-stopped`, so the
#     DAEMON brings a killed one back (instrument_launcher.py:212-215);
#   · each instrument worker republishes presence every 10 s, and any record
#     whose status is not `running` is re-launched on the next message
#     (instrument_launcher.py:489). `docker stop` alone therefore does not hold
#     WHILE NODE-BAREMETAL IS UP — which is why this is called AFTER the compose
#     walk has already taken the node down, and never before it.
# STOP, NOT REMOVE. `unless-stopped` means a stopped container stays stopped
# across a daemon restart, and leaving it in place is what lets the launcher
# ADOPT it on the way back up (instrument_launcher.py:589) instead of building
# a replacement.
# THE SELECTOR IS THE LABEL THE LAUNCHER SETS, never a name pattern: the names
# are slugs built from whatever VISA/mDNS handed over, and a `*inst*` glob would
# be a promise about strangers' names as much as ours.
APKAUDIO_UNMANAGED_LABEL="${APKAUDIO_UNMANAGED_LABEL:-apk.audio.managed_by=BareMetal-Manager}"

# stop_unmanaged_containers [--dry-run] — stop every running container carrying
# APKAUDIO_UNMANAGED_LABEL. Never fails the caller: a teardown that already
# stopped the stacks must not report failure because one instrument was gone by
# the time we asked. Prints nothing and announces nothing when there are none —
# the ordinary case on a bench with no instruments on it.
stop_unmanaged_containers() {
    local dry=0
    [ "${1:-}" = "--dry-run" ] && dry=1
    local -a names=()
    mapfile -t names < <(docker ps --filter "label=$APKAUDIO_UNMANAGED_LABEL" \
        --format '{{.Names}}' 2>/dev/null)
    [ ${#names[@]} -eq 0 ] && return 0

    log_step "Stopping ${#names[@]} container(s) compose does not declare (label $APKAUDIO_UNMANAGED_LABEL)"
    printf '   • %s\n' "${names[@]}"
    if [ $dry -eq 1 ]; then
        log_warn "--dry-run: nothing stopped."
        return 0
    fi
    docker stop "${names[@]}" >/dev/null 2>&1 || true
    announce UNMANAGED_STOPPED "{\"label\":\"$APKAUDIO_UNMANAGED_LABEL\",\"count\":${#names[@]}}"
    log_info "Stopped ${#names[@]} launcher-created container(s)."
    return 0
}
