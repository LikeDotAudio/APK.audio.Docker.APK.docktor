#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 Shared docker/compose plumbing. SOURCED, never executed:
#     source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
# Gives: 9 compose arrays, repo paths, UID/GID, logging, announce().
# ⚠️ The compose vars are ARRAYS — always expand "${COMPOSE_X[@]}". Paths hold
#    spaces; an unquoted string word-splits into a bogus docker command.
# 📂 One verb per file beside this one:
#    STACK      up down rebuild-all rebuild-core panic panic-reboot up-stack
#               restart-stack rebuild-stack down-stack
#    LAUNCH     launch -- the front door: starts DockTor, raises its page, hands
#               the verb to the RUNNING DockTor and lets go, so the output is in
#               the web client's swimlanes rather than in one terminal
#    CONTAINER  restart rebuild exec logs inspect config-path
#    READERS    ps stats status disk host stacks staleness endpoints apps api
#               topics purpose page-titles
#    GATES      test-gates (pre-build) verify (post-mount)
#    MANAGER    manager
#    CLEANUP    free-ports clear-logs prune clean-build-cache
#               remove-other-containers remove-dead-containers
#    ☢️ NUKE     nuke -- the ONLY file here that deletes named volumes. Every
#               other cleanup verb is built around never touching them.
#    RAW        compose

set -o pipefail

# pwd -P: SRC/docker scripts is a symlink to ../K8, and the -d tests below walk
# `..` physically while a logical `cd .. && pwd` does not. Called through the
# link, the two disagreed and DOCKERS_DIR landed one level deep — which the
# manager compose file then baked into the container as APKAUDIO_REPO.
MANAGEMENT_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

# THE PARTS, SOURCED IN THE ORDER THE ONE FILE HAD (each reads what the ones
# before it set), resolved off MANAGEMENT_SCRIPTS_DIR — this file's own folder —
# so a caller still sources this file and only this file.
# THE BROKER BLOCK STAYS IN THIS FILE, word for word: is_protected_container,
# ensure_broker and their names are read here, between the manager and the walk.
source "$MANAGEMENT_SCRIPTS_DIR/_paths.sh"
source "$MANAGEMENT_SCRIPTS_DIR/_compose.sh"
source "$MANAGEMENT_SCRIPTS_DIR/_plugins.sh"
source "$MANAGEMENT_SCRIPTS_DIR/_hardware.sh"
source "$MANAGEMENT_SCRIPTS_DIR/_manager.sh"

# ── THE BROKER IS PROTECTED, AS THE MANAGER IS. Every plugin, the discovery
# engine and this dashboard's own telemetry talk over it; with it gone the
# bench reads as a page of zeros and every agent logs "not connected". It went
# twice on 2026-09-26: once swept up by a bulk `rm -f` of the apk-audio project,
# and once left down because its stack-mate Broker-SqlCapture failed a Rust
# build — `up` of the stack failed, so Mosquitto (a PULLED image, nothing to
# build) never started, and the watchdog retried the same failing build forever.
# So: no verb here stops, kills or removes it, and it comes up on its own,
# before and apart from anything that builds. `docker restart` is still
# allowed — a blip, not an outage.
BROKER_CONTAINER="${APKAUDIO_BROKER_CONTAINER:-Broker-Mosquitto}"
BROKER_SERVICE="${APKAUDIO_BROKER_SERVICE:-mosquitto}"
BROKER_STACK_NAME="${APKAUDIO_BROKER_STACK:-DATABUS.Broker.MQTT}"
# Set on the service in its compose file, so a bare `docker container prune`
# or anything else that filters by label can leave it alone too.
PROTECTED_LABEL="apk.audio.protected=true"

# is_protected_container <name> — the manager and the broker.
is_protected_container() {
    [ "$1" = "$MANAGER_CONTAINER" ] || [ "$1" = "$BROKER_CONTAINER" ]
}

# broker_compose_file — the broker stack's compose file, resolved like any
# other stack (compose_for_stack), without disturbing the caller's STACK_*.
broker_compose_file() {
    local saved_file="${STACK_COMPOSE_FILE:-}"
    local -a saved=("${STACK_COMPOSE[@]}")
    local out=""
    compose_for_stack "$BROKER_STACK_NAME" >/dev/null 2>&1 && out="${STACK_COMPOSE_FILE:-}"
    STACK_COMPOSE=("${saved[@]}"); STACK_COMPOSE_FILE="$saved_file"
    printf '%s' "$out"
}

# broker_compose_files <compose file> — the `-f` list ensure_broker starts the
# broker with, one word per line. The plain file; PLUS the operator overlay
# beside it (docker-compose.operator.yml, PLAN-3394.01) when — and only when —
# the bench has minted SRC/operator/ with both its passwd and its acl
# (DATABUS.Broker.MQTT/SRC/mint_operator_credentials.sh). Started from the plain
# file alone, a broker the owner had put on the operator ACL would come back
# without it: anonymous could publish machine commands again
# (LOOSE-ensure-broker-overlay). With nothing minted the overlay is not named,
# because its config names a password file mosquitto would exit on.
broker_compose_files() {
    local file="$1" dir
    dir="$(dirname "$file")"
    printf '%s\n' -f "$file"
    if [ -f "$dir/docker-compose.operator.yml" ] \
        && [ -e "$dir/../SRC/operator/passwd" ] && [ -e "$dir/../SRC/operator/acl" ]; then
        printf '%s\n' -f "$dir/docker-compose.operator.yml"
    fi
}

# ensure_broker — bring Mosquitto up ALONE if it is not running: its own
# service, --no-deps. Its config is baked into broker-mosquitto:local
# (Dockerfile.broker, 2026-10-30), so the image is built only when it is
# missing (a fresh bench) and otherwise reused as is. Nothing else in its
# stack can hold it hostage. With the operator overlay once SRC/operator/ is
# minted (broker_compose_files). Returns non-zero only if it is still not running.
ensure_broker() {
    [ "$(docker inspect -f '{{.State.Running}}' "$BROKER_CONTAINER" 2>/dev/null)" = "true" ] && return 0
    local file
    file="$(broker_compose_file)"
    if [ -z "$file" ]; then
        log_error "ensure_broker: no compose file for $BROKER_STACK_NAME"
        return 2
    fi
    local -a files
    mapfile -t files < <(broker_compose_files "$file")
    log_step "The broker ($BROKER_CONTAINER) is not running — bringing it up first, alone"
    [ ${#files[@]} -gt 2 ] && log_step "…with the operator ACL overlay (SRC/operator/ is minted)"
    announce BROKER_ENSURE "{\"container\":\"$BROKER_CONTAINER\",\"service\":\"$BROKER_SERVICE\"}"
    local build=--no-build
    docker image inspect broker-mosquitto:local >/dev/null 2>&1 || build=--build
    docker compose "${files[@]}" up -d --no-deps "$build" "$BROKER_SERVICE"
    local status=$?
    announce BROKER_ENSURE_RESULT "{\"container\":\"$BROKER_CONTAINER\",\"exit_code\":$status}"
    [ "$(docker inspect -f '{{.State.Running}}' "$BROKER_CONTAINER" 2>/dev/null)" = "true" ]
}

# broker_stack_others <compose...> — the broker stack's services other than
# the broker, one per line. What a down/up of that stack may touch freely.
broker_stack_others() {
    "$@" config --services 2>/dev/null | grep -vx "$BROKER_SERVICE"
}

source "$MANAGEMENT_SCRIPTS_DIR/_stacks.sh"
source "$MANAGEMENT_SCRIPTS_DIR/_mount.sh"
