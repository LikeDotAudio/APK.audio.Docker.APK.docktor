#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: announce(), the NetBox header, the compose command, the
# docktor.json reading and the alias arrays.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# announce NAME [json] — one stdout line the bus can lift:
#     @EVENT PORT_EVICT_PROCESS {"port":8080,"pid":4412}
# K8.runner.py republishes @EVENT lines to
# APK.audio/System/ContainerManager. JSON optional, one line, passed as-is.
announce() {
    local name="$1"
    local payload="${2:-}"
    [ -z "$payload" ] && payload="{}"
    echo "@EVENT ${name} ${payload}"
}

# netbox_auth_header [key] — the ONE spelling of NetBox's auth header.
#     -H "$(netbox_auth_header)"   |   APK_NETBOX_HEADER="$(netbox_auth_header)"
# NetBox returns 403 for malformed, unprivileged AND anonymous alike, so a
# second spelling turns a typo into an apparent permissions fault.
# No key → prints nothing, returns 1 (callers must then send NO header).
# `Token`, not `Bearer`: the form NetBox 3 and 4 both accept.
# Key comes from NETBOX_API_TOKEN. Never written down in this repo.
netbox_auth_header() {
    local key="${1:-${NETBOX_API_TOKEN:-}}"
    [ -n "$key" ] || return 1
    printf 'Authorization: Token %s\n' "$key"
}

# Compose command, resolved once — and once PER RUN, not once per script: a
# script that calls another (apps.sh → endpoints.sh, eight times a scan) hands
# its answer down in APK_COMMON_COMPOSE instead of the child forking the
# compose plugin again to ask the same question (PLAN-3319.01).
# AND WITHOUT EXECUTING THE PLUGIN when its binary is where the docker CLI
# looks for it: `docker compose version` cost ~20 ms of CPU on every script,
# and an executable plugin in the CLI's own search path is the same answer.
_compose_plugin_present() {
    local d
    for d in "${DOCKER_CONFIG:-$HOME/.docker}/cli-plugins" /usr/local/lib/docker/cli-plugins \
             /usr/local/libexec/docker/cli-plugins /usr/lib/docker/cli-plugins /usr/libexec/docker/cli-plugins; do
        [ -x "$d/docker-compose" ] && return 0
    done
    return 1
}
if [ "${APK_COMMON_COMPOSE:-}" = "docker compose" ]; then
    COMPOSE_BASE=(docker compose)
elif [ "${APK_COMMON_COMPOSE:-}" = "docker-compose" ]; then
    COMPOSE_BASE=(docker-compose)
elif command -v docker &>/dev/null && { _compose_plugin_present || docker compose version &>/dev/null; }; then
    COMPOSE_BASE=(docker compose)
elif command -v docker-compose &>/dev/null; then
    COMPOSE_BASE=(docker-compose)
else
    log_error "Docker / Docker Compose is not installed or not running."
    exit 1
fi
export APK_COMMON_COMPOSE="${COMPOSE_BASE[*]}"

# ONE PROJECT FOR OURS (`apk-audio`): core, BareMetal, broker, the portal
# (web stacks), the plugins and the manager. nmos/aes70/netbox/ember keep their own — third-party source we
# drive but do not ship. Arrays stay separate because the stacks want opposite
# networking (bridge vs network_mode: host for multicast).
# ⚠️ Every named volume carries an explicit `name:`; a shared project would
#    otherwise repoint mariadb-data, broker-data and mqtt-exchange at empty
#    volumes. Do not drop one.
# ⚠️ `--remove-orphans` under a shared project deletes the other files'
#    containers. rebuild-all.sh and panic.sh omit it deliberately.
# Dynamically register stacks from docktor.json
# The same hand-down as APK_COMMON_COMPOSE: a child script of this run reuses
# the parent's reading, keyed on the tree it was read from AND ON ITS AGE — at
# most 60 s old — so a long-lived process that happened to be started from a
# shell that sourced this file (a terminal manager) can never serve its
# children a reading from the day it started. A top-level script (every one the
# dashboard starts) always reads it fresh.
if [ "${APK_COMMON_CONFIG_KEY:-}" != "$DOCKERS_DIR" ] || [ -z "${APK_COMMON_CONFIG_EVAL:-}" ] \
   || [ $(( ${EPOCHSECONDS:-0} - ${APK_COMMON_CONFIG_AT:-0} )) -gt 60 ]; then
    APK_COMMON_CONFIG_EVAL="$(python3 "$MANAGEMENT_SCRIPTS_DIR/config_helper.py" bash_eval apk-audio "$DOCKERS_DIR")"
    APK_COMMON_CONFIG_KEY="$DOCKERS_DIR"
    APK_COMMON_CONFIG_AT="${EPOCHSECONDS:-0}"
    export APK_COMMON_CONFIG_EVAL APK_COMMON_CONFIG_KEY APK_COMMON_CONFIG_AT
fi
eval "$APK_COMMON_CONFIG_EVAL"

# ── EVERY STACK FOLDER, AT ANY DEPTH, INTO THE INDEX. index_stack_dirs walks
# four rungs (all ~1 400 folders there; the uncapped tree is ~5 000 and cost
# ~0.1 s a source, PLAN-3319.01), so a stack five folders under PODS/ was a
# name stack_dir() could not find while config_helper.compose_files() — which
# walks at any depth — listed it. That walk is already done (and handed down
# to child scripts with the eval), so its answer is laid over the index here:
# <stack>/Docker/docker-compose*.yml → _STACK_DIRS[<stack>] = <stack>. A
# STACK FOLDER WINS a name tie over any other folder the shallow walk met first.
_apk_stack_overlay() {
    local f d
    while IFS= read -r f; do
        [ -n "$f" ] || continue
        d="${f%/Docker/*}"
        [ "$d" != "$f" ] && _STACK_DIRS["${d##*/}"]="$d"
    done <<< "${ALL_DRIVEN_FILES:-}"
}
_apk_stack_overlay

# ── THE FOUR ALIAS ARRAYS ARE BUILT HERE, OFF THE FILES RESOLVED ABOVE, with
# the compose base in front. config_helper.py names a stack's arrays after its
# FOLDER, and the folders these four once matched (APK:BareMetal,
# APK:audio:WebPortal, APK:discovery) are gone, so it emitted none of them:
# COMPOSE_PLUGINS was only the `--profile <role>` pairs the loop below appends
# and `compose.sh plugins up -d` ran `--profile` as a command; COMPOSE_CORE,
# COMPOSE_NODE and COMPOSE_PORTAL were empty, so up.sh <service>,
# rebuild-core.sh, verify.sh and panic-reboot.sh ran nothing. `core` is the
# file holding the apk-audio service (DATABASE.server.SQL, COMPOSE_FILE);
# `portal` is the broker repo's portal-broker file, which config_helper never
# emits because it is not a stack's primary file.
COMPOSE_CORE=("${COMPOSE_BASE[@]}" -f "$COMPOSE_FILE")
COMPOSE_NODE=("${COMPOSE_BASE[@]}" -f "$BAREMETAL_COMPOSE_FILE")
COMPOSE_PORTAL=("${COMPOSE_BASE[@]}" -f "$PORTAL_COMPOSE_FILE")
COMPOSE_PLUGINS=("${COMPOSE_BASE[@]}" -f "$PLUGINS_COMPOSE_FILE")


# ── THE 10 COMPOSE ARRAYS. All 9 stacks plus the manager are driven. The order
# below IS the dependency chain — compose cannot express depends_on across
# projects, so nothing else holds it. Pass `reverse` to anything tearing down:
#   logger FIRST, ahead of the manager — every other file declares the
#          apk-audio-logs volume `external: true`, and compose refuses an
#          external volume that does not exist yet. (The manager file declares
#          it non-external so the manager can always start; see that file.)
#   sqlcluster next — the SQL cluster; core's PHP tier and mqtt's sql-capture
#          both open sessions against sql-proxy, so it is up before either
#   core   next  — publishes 1883, the broker everyone else names
#   mqtt   next  — its sql-capture opens a session against sql-proxy
#   portal next  — its orchestrator agents connect to a broker at boot
#   nmos   next  — independent; ordered only for a stable log
#   aes70  next  — independent
#   ember  next  — independent
#   netbox next  — independent (own Postgres and queue, speaks to no broker)
#   node   last  — 10 agents dial MQTT_HOST:1883 the moment they start
# ⚠️ nmos/aes70/netbox/ember declare no dependency in either direction; their
#    position is about log order only. Do not grow a depends_on across a
#    project boundary — compose cannot hold one and only this note would.
# One mosquitto, Broker-Mosquitto on 1883/9001; the storage and portal brokers
# are decommissioned (their names are network aliases of this one).
# A 9th stack costs an array, an ordering position and a stated reason here.
