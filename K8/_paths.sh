#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: where everything is — the repo root, every stack folder and
# compose file, the storage paths — and the log_* helpers.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# APKAUDIO_REPO wins when set and valid; otherwise walk up. Dockerfile.manager
# COPYs this folder to /app, so inside the manager the walk lands outside the
# checkout (no compose files, no build context).
if [ -n "${APKAUDIO_REPO:-}" ] && [ -d "$APKAUDIO_REPO/PODS" ]; then
    REPO_ROOT="$APKAUDIO_REPO"
    DOCKERS_DIR="$REPO_ROOT/PODS"
elif [ -n "${APKAUDIO_REPO:-}" ] && [ -d "$APKAUDIO_REPO/APK:PODS" ]; then
    REPO_ROOT="$APKAUDIO_REPO"
    DOCKERS_DIR="$REPO_ROOT/APK:PODS"
else
    # K8/ sits in PODS/POD.manager/MANAGER.Docktor/, so PODS is three rungs up.
    if [ -d "$MANAGEMENT_SCRIPTS_DIR/../../../POD.THIN" ]; then
        DOCKERS_DIR="$(cd "$MANAGEMENT_SCRIPTS_DIR/../../.." && pwd)"
    elif [ -d "$MANAGEMENT_SCRIPTS_DIR/../../POD.THIN" ] || [ -d "$MANAGEMENT_SCRIPTS_DIR/../../POD:APK_THIN" ]; then
        DOCKERS_DIR="$(cd "$MANAGEMENT_SCRIPTS_DIR/../.." && pwd)"
    elif [ -d "$MANAGEMENT_SCRIPTS_DIR/../../PODS" ]; then
        DOCKERS_DIR="$(cd "$MANAGEMENT_SCRIPTS_DIR/../../PODS" && pwd)"
    elif [ -d "$MANAGEMENT_SCRIPTS_DIR/../../APK:PODS" ]; then
        DOCKERS_DIR="$(cd "$MANAGEMENT_SCRIPTS_DIR/../../APK:PODS" && pwd)"
    else
        DOCKERS_DIR="$(cd "$MANAGEMENT_SCRIPTS_DIR/../../.." && pwd)"
    fi
    # Invoked through a symlinked root name? Land on the real folder it names.
    if [ -L "$DOCKERS_DIR" ]; then
        DOCKERS_DIR="$(cd -P "$DOCKERS_DIR" && pwd)"
    fi
    REPO_ROOT="$(cd "$DOCKERS_DIR/.." && pwd)"
fi

# Exported, not just assigned: PROTOCOL.DEV.EMBER/docker-compose.yml and
# docker-compose.manager.yml interpolate ${APKAUDIO_REPO} and Ember spells it
# `:?` — unset is a hard refusal at interpolation.
export APKAUDIO_REPO="$REPO_ROOT"

# ── Compose files: <pod>/<stack>/Docker/<file>. The only place any of it is
# spelled. ⚠️ A wrong path does not raise — compose warns and carries on, so
# every stack reads as empty. Build contexts are repo-root-relative.
# ⚠️ AND THAT IS EXACTLY WHAT HAPPENED. The stacks moved down a rung into
#    POD:APK_THIN / POD.database / POD.databus / POD.protocols and these ten lines
#    kept the flat spellings, so ALL TEN named files that are not there. Nothing
#    said so, because nothing in this ecosystem treats a missing compose file as
#    an error: `up` mounted nothing and reported success, stacks.sh could not
#    match a DRIVEN path so every stack read `driven: no`, and the dashboard drew
#    the whole bench as stacks it cannot fix with a command to paste under each.
# SO EVERY PATH IS NOW A LIST, NEWEST SPELLING FIRST, and first_existing() takes
# the one that is on disk — the same shape the manager compose file below uses.
# A move costs a line at the top of a list instead of a silent empty bench.
first_existing() {
    local first="$1" candidate
    for candidate in "$@"; do
        [ -e "$candidate" ] && { printf '%s' "$candidate"; return 0; }
    done
    printf '%s' "$first"
}

# stack_dir <folder-name> — where a stack folder actually IS under PODS/.
# Dynamically finds the folder regardless of pod nesting depth.
# ONE WALK, NOT ONE PER STACK (PLAN-3319.01). Every script sources this file,
# and the legacy variables below resolved a dozen stacks with a `find` over the
# whole PODS tree EACH — about half of the ~0.12 s CPU this file cost every
# script, on a dashboard that runs five to twenty scripts a minute. The tree is
# now walked once, into _STACK_DIRS (first match wins, in the same traversal
# order `find -name … | head -n 1` used), before the first lookup. A name the
# index lacks — a folder made after the walk — still gets the old `find`.
declare -gA _STACK_DIRS=()
_STACK_DIRS_BUILT=""
# awk keeps the first path per name and writes the assignments; ONE eval sets
# them. Not a `while read` loop: bash reads a pipe a byte at a time, and ~100 KB
# of paths was 100 000 read() calls — more than the finds it replaced.
index_stack_dirs() {
    _STACK_DIRS=()
    # Plain `find` + awk's last `/` field, not `find -printf`: the DockTor image
    # is Alpine, and BusyBox find has no -printf.
    eval "$(find "$DOCKERS_DIR" -maxdepth 4 -type d 2>/dev/null \
        | awk -F/ 'function q(s) { gsub(/\047/, "\047\\\047\047", s); return "\047" s "\047" }
                  $NF != "" && !seen[$NF]++ { print "_STACK_DIRS[" q($NF) "]=" q($0) }')"
    _STACK_DIRS_BUILT=1
}

stack_dir() {
    local want="$1" found
    if [ -d "$DOCKERS_DIR/$want" ]; then
        printf '%s' "$DOCKERS_DIR/$want"
        return 0
    fi
    if [ -n "$_STACK_DIRS_BUILT" ] && [ -n "${_STACK_DIRS[$want]+x}" ] && [ -d "${_STACK_DIRS[$want]}" ]; then
        printf '%s' "${_STACK_DIRS[$want]}"
        return 0
    fi
    found="$(find "$DOCKERS_DIR" -maxdepth 4 -type d -name "$want" 2>/dev/null | head -n 1)"
    if [ -n "$found" ]; then
        printf '%s' "$found"
        return 0
    fi
    printf '%s' "$DOCKERS_DIR/$want"
}

# stack_compose_file <stack-name> [compose-filename]
# Dynamically resolves a compose file for any stack.
# stack_compose_file_into VAR <stack-name> [compose-filename] — the same answer,
# written into VAR instead of printed. The legacy block below resolved a dozen
# stacks through `$( )`, a fork each, which with the stack index built was the
# largest thing left in sourcing this file (PLAN-3319.01).
stack_compose_file_into() {
    local __var="$1"; shift
    local want="$1" file="${2:-}" sdir cand
    if [ -d "$DOCKERS_DIR/$want" ]; then
        sdir="$DOCKERS_DIR/$want"
    elif [ -n "$_STACK_DIRS_BUILT" ] && [ -n "${_STACK_DIRS[$want]+x}" ] && [ -d "${_STACK_DIRS[$want]}" ]; then
        sdir="${_STACK_DIRS[$want]}"
    else
        sdir="$(stack_dir "$want")"
    fi
    if [ -n "$file" ]; then
        if [ -f "$sdir/Docker/$file" ]; then printf -v "$__var" '%s' "$sdir/Docker/$file"; return 0; fi
        if [ -f "$sdir/$file" ]; then printf -v "$__var" '%s' "$sdir/$file"; return 0; fi
    else
        if [ -f "$sdir/Docker/docker-compose.yml" ]; then printf -v "$__var" '%s' "$sdir/Docker/docker-compose.yml"; return 0; fi
        if [ -f "$sdir/docker-compose.yml" ]; then printf -v "$__var" '%s' "$sdir/docker-compose.yml"; return 0; fi
        cand="$(find "$sdir" -maxdepth 2 -type f -name "docker-compose*.yml" 2>/dev/null | head -n 1)"
        if [ -n "$cand" ]; then printf -v "$__var" '%s' "$cand"; return 0; fi
    fi
    printf -v "$__var" '%s' ""
    return 1
}

stack_compose_file() {
    local want="$1" file="${2:-}" sdir
    sdir="$(stack_dir "$want")"
    if [ -n "$file" ]; then
        if [ -f "$sdir/Docker/$file" ]; then printf '%s' "$sdir/Docker/$file"; return 0; fi
        if [ -f "$sdir/$file" ]; then printf '%s' "$sdir/$file"; return 0; fi
    else
        if [ -f "$sdir/Docker/docker-compose.yml" ]; then printf '%s' "$sdir/Docker/docker-compose.yml"; return 0; fi
        if [ -f "$sdir/docker-compose.yml" ]; then printf '%s' "$sdir/docker-compose.yml"; return 0; fi
        local cand
        cand="$(find "$sdir" -maxdepth 2 -type f -name "docker-compose*.yml" 2>/dev/null | head -n 1)"
        if [ -n "$cand" ]; then printf '%s' "$cand"; return 0; fi
    fi
    return 1
}

# Dynamically resolve legacy stack variables — off ONE walk of the tree.
index_stack_dirs
stack_compose_file_into SQLCLUSTER_COMPOSE_FILE "DATABASE.server.SQL"
COMPOSE_FILE="$SQLCLUSTER_COMPOSE_FILE"
stack_compose_file_into BAREMETAL_COMPOSE_FILE "NODE.BareMetal"
[ -n "${BAREMETAL_HARDWARE_COMPOSE_FILE:-}" ] || stack_compose_file_into BAREMETAL_HARDWARE_COMPOSE_FILE "NODE.BareMetal" "docker-compose.hardware.yml"
BAREMETAL_ROOT="$(stack_dir "NODE.BareMetal")/SRC"
stack_compose_file_into MQTT_COMPOSE_FILE "DATABUS.Broker.MQTT"
stack_compose_file_into PORTAL_COMPOSE_FILE "DATABUS.Broker.MQTT" "docker-compose.portal-broker.yml"
stack_compose_file_into PLUGINS_COMPOSE_FILE "DISCOVERY.Engine"
[ -z "$PLUGINS_COMPOSE_FILE" ] && stack_compose_file_into PLUGINS_COMPOSE_FILE "plugins:Build"
# ── POD.protocols IS ONE STACK OF THREE CONTAINERS. Its pod-root compose file
# `include:`s the three below, and IT is what for_each_stack walks. The three
# keep their own variables because `compose.sh nmos`, verify.sh and
# panic-reboot.sh all name them, and because each is still mountable on its own
# (every one declares `name: protocols`, so it lands in the pod's project).
stack_compose_file_into PROTOCOLS_COMPOSE_FILE "POD.protocols"
stack_compose_file_into NMOS_COMPOSE_FILE "PROTOCOL.discovery.NMOS"
stack_compose_file_into AES70_COMPOSE_FILE "PROTOCOL.DEV.AES70"
stack_compose_file_into NETBOX_COMPOSE_FILE "DATABASE.server.NETBOX"
stack_compose_file_into EMBER_COMPOSE_FILE "PROTOCOL.DEV.EMBER"
stack_compose_file_into LOGGER_COMPOSE_FILE "DATABASE.volume.Log-STORAGE"
LOG_VOLUME_NAME="apk-audio-logs"

# ── DOCKTOR OWN PERSISTENT STORAGE. The same shape as the log volume above and
# for the same reason: a NAMED VOLUME whose bytes are a LOCAL FOLDER in the
# checkout, so `docker volume inspect` finds it by name and a person finds it
# with `ls`. An anonymous volume would hold the history where only docker can
# reach it, and a plain bind would not appear in the volume table this tool
# draws — the point of the tab is that the program storage is one of the
# volumes it is reporting on.
# ⚠️ THE COLONS ARE FINE HERE and nowhere near a bind: `driver_opts.device` is
#    a plain string to the local driver, which is why the log volume can name
#    `APK:Documentation/LOGS`. A compose `volumes:` SHORT FORM naming this path
#    would still split on the first colon — see the warning in
#    docker-compose.manager.yml.
# WHAT LIVES IN IT: volume-history.jsonl, the sample series the VOLUMES tab
# graphs. A series is only worth drawing if it outlives the container that
# wrote it, and /var/lib/docker is not somewhere a person can go and read it.
STORAGE_VOLUME_NAME="docktor-storage"
if [ -d "$REPO_ROOT/Documentation/STORAGE/DockTor" ] || [ ! -d "$REPO_ROOT/APK:Documentation/STORAGE/DockTor" ]; then
    STORAGE_HOST_DIR="$REPO_ROOT/Documentation/STORAGE/DockTor"
else
    STORAGE_HOST_DIR="$REPO_ROOT/APK:Documentation/STORAGE/DockTor"
fi
# Where docker-compose.manager.yml mounts it INSIDE the manager container. The
# scripts prefer this when it is a real mount, so the same code writes to the
# same bytes from the host and from inside the container.
STORAGE_MOUNT_DIR="/storage"

GREEN="\033[32m"; RED="\033[31m"; YELLOW="\033[33m"; BLUE="\033[34m"
BOLD="\033[1m"; OFF="\033[0m"

log_info()  { echo -e "${BOLD}${GREEN}✓${OFF} $1"; }
log_warn()  { echo -e "${BOLD}${YELLOW}!${OFF} $1"; }
log_error() { echo -e "${BOLD}${RED}✗${OFF} $1"; }
log_step()  { echo -e "\n${BOLD}${BLUE}==> $1${OFF}"; }
