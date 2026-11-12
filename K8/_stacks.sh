#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: the stack walk (for_each_stack) and compose_for_stack.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# The node runs as the invoking host user (`user:` in its compose file) so
# agent writes through a mount are not root-owned.
# AN EXPORTED VALUE WINS; `id -u` is the fallback, not the answer. The manager
# is a root container (it holds docker.sock), so `id -u` there is 0 and would
# overwrite the 1000 docker-compose.manager.yml passes in. Cost of getting it
# wrong: Node-BareMetal writes root-owned files into a tracked tree, and AES70
# takes the ids as BUILD ARGS, so `useradd -u 0` collides, `|| true` swallows
# it, and the image ships with no `aes70` user for its own `USER aes70`.
export APKAUDIO_UID="${APKAUDIO_UID:-$(id -u)}"
export APKAUDIO_GID="${APKAUDIO_GID:-$(id -g)}"

# for_each_stack <direction> <compose args...>
# `up` runs core→node, `down` the reverse (pass `reverse`); see the ordering
# note above. Returns the LAST NON-ZERO exit code, not the last one — a down
# that failed on the node and passed on the core is a failed down.
# AN `up -d` MOUNTS EACH STACK THROUGH mount_compose_up (ROAD-3480): a wedged
# service is left down and the rest comes up. A stack mounted partially makes
# the walk return MOUNT_PARTIAL_EXIT (3) — unless another stack failed outright.
for_each_stack() {
    local direction="$1"; shift
    local worst=0 status partial=0
    local -a order upflags=()
    # `up -d <--flags>` (up.sh, rebuild-all.sh) goes through mount_compose_up,
    # which adds -d itself. Anything else — no -d, a service name, a valued
    # option (compose.sh both up ...) — is run by compose exactly as given.
    local mount=0
    if [ "${1:-}" = up ]; then
        local _a
        mount=1
        case " ${*:2} " in *" -d "*) ;; *) mount=0;; esac
        for _a in "${@:2}"; do
            case "$_a" in -d) ;; --profile|--scale|--timeout|-t|--wait-timeout|--pull) mount=0;;
                          --*) upflags+=("$_a");; *) mount=0;; esac
        done
    fi

    # ⚠️ DOCKTOR IS FIRST UP AND LAST DOWN, and neither is a preference:
    #    · FIRST, because it is the only stack that can SHOW you the other
    #      stacks mounting.
    #    · MQTT MOSQUITTO (DATABUS.Broker.MQTT) IS SECOND UP (FIRST AFTER DOCKTOR),
    #      so the central message bus is alive before any storage, baremetal,
    #      or protocol services attempt to announce or connect.
    #    · LAST DOWN, for the same reason read backwards: the tool that reports
    #      the teardown should not be the first thing to stop reporting, and the
    #      bus remains available for teardown telemetry until right before DockTor.
    if [ "$direction" = "reverse" ]; then
        order=("${DOCKTOR_STACKS_REVERSE[@]}")
    else
        order=("${DOCKTOR_STACKS_FORWARD[@]}")
    fi

    # APKAUDIO_SKIP_STACKS, RESOLVED TO COMPOSE FILES ONCE, BEFORE THE WALK —
    # not compared as words inside it. rebuild-all.sh has always exported the
    # word `docktor` and this walk has carried `Docktor` since the folder was
    # renamed, so the substring test this replaces never matched and its one
    # caller's one reason silently stopped working: the manager was built
    # --no-cache a second time (minutes) and then `up`ed a second time, which is
    # the dashboard being swapped out from under the page the first pass had
    # just opened. Resolving both sides through compose_for_stack means a name
    # is never compared to a name.
    # Resolved HERE and not per stack because compose_for_stack writes
    # STACK_COMPOSE, which the loop below is holding by then.
    local -a skip_files=()
    local _skip
    for _skip in ${APKAUDIO_SKIP_STACKS:-}; do
        if compose_for_stack "$_skip" >/dev/null 2>&1 && [ -n "${STACK_COMPOSE_FILE:-}" ]; then
            skip_files+=("$STACK_COMPOSE_FILE")
        else
            log_warn "APKAUDIO_SKIP_STACKS names '$_skip', which is not a stack; ignored."
        fi
    done

    # Name-indexed lookup, not an if-chain: an unmatched name must ERROR, and
    # an `else` would turn a typo into a silent fall-through to the last array.
    local -a compose
    local is_manager is_broker skipped skip_file
    for stack in "${order[@]}"; do
        # WHICH FILE THIS NAME IS, BEFORE ANY DECISION IS TAKEN ABOUT IT. The
        # resolve used to happen AFTER the two guards below, and both guards
        # therefore compared the NAME against a typed list of spellings —
        # `docktor`, `manager`, `APK:Docktor`.
        # ⚠️ THE WALK NOW CARRIES `Docktor`, WHICH IS IN NEITHER LIST, and the
        #    cost of that miss was the manager mounting ITSELF FROM INSIDE
        #    ITSELF: `up.sh` in the container ran compose over
        #    docker-compose.manager.yml, compose renamed the running DockTor
        #    aside and SIGKILLed it (exit 137) in the middle of serving the very
        #    request that had asked for the mount — the browser saw
        #    `TypeError: Failed to fetch` and the page it was drawing went away.
        #    The second guard missed identically, so open_manager_site() has not
        #    been called from this loop since the folder was renamed, and the
        #    "DockTor is first, so the page arrives a minute in" promise in
        #    up.sh's header quietly stopped being kept.
        # SO THE TEST IS THE COMPOSE FILE, NOT THE NAME. compose_for_stack
        # resolves every spelling to one path and _common.sh already holds the
        # manager's; a rename cannot drift them apart, which is exactly what a
        # rename did to the list this replaces.
        if ! compose_for_stack "$stack"; then
            log_error "for_each_stack: no such stack '$stack'"
            worst=2
            continue
        fi
        compose=("${STACK_COMPOSE[@]}")
        # Per stack, before any build: each image signs itself with ITS repo.
        stamp_image_rev "${STACK_COMPOSE_FILE:-}"
        is_manager=0
        [ -n "${STACK_COMPOSE_FILE:-}" ] && \
            [ "$STACK_COMPOSE_FILE" = "$MANAGER_COMPOSE_FILE" ] && is_manager=1

        if [ "$is_manager" = "1" ] && [ -f "/.dockerenv" ]; then
            log_warn "Skipping '$stack' (running inside manager container)"
            continue
        fi
        # APKAUDIO_SKIP_STACKS — stacks this walk leaves alone, matched by the
        # file each name resolved to above. ONE CALLER AND ONE REASON:
        # rebuild-all.sh builds and mounts DockTor BEFORE it builds anything
        # else, so the two passes after that must not do it again.
        skipped=0
        for skip_file in "${skip_files[@]}"; do
            [ "$skip_file" = "${STACK_COMPOSE_FILE:-}" ] && { skipped=1; break; }
        done
        if [ "$skipped" = "1" ]; then
            log_warn "Skipping '$stack' (APKAUDIO_SKIP_STACKS)"
            continue
        fi
        echo -e "\n── ${stack} ──"
        is_broker=0
        [ -n "${STACK_COMPOSE_FILE:-}" ] && \
            [ "$STACK_COMPOSE_FILE" = "$(broker_compose_file)" ] && is_broker=1
        if [ "$is_broker" = "1" ]; then
            # THE BROKER'S STACK IS WALKED IN TWO HALVES. Mosquitto first and on
            # its own; the rest (SqlCapture, which builds Rust) after, so its
            # failure is ITS failure and never the bus's.
            local -a others=()
            mapfile -t others < <(broker_stack_others "${compose[@]}")
            case "$1" in
                down|stop|kill|rm)
                    log_warn "$BROKER_CONTAINER is protected — ${1} leaves it running; its stack-mates go."
                    if [ ${#others[@]} -gt 0 ]; then
                        "${compose[@]}" rm -s -f "${others[@]}"
                        status=$?
                    else
                        status=0
                    fi
                    ;;
                up)
                    ensure_broker
                    status=$?
                    if [ ${#others[@]} -gt 0 ] && [ "$mount" = 1 ]; then
                        # Never the broker: only its stack-mates, --no-deps.
                        STACK_COMPOSE=("${compose[@]}")
                        mount_compose_up "${upflags[@]}" --no-deps "$stack" "${others[@]}"
                        local rest=$?
                        [ $rest -ne 0 ] && [ $rest -ne "$MOUNT_PARTIAL_EXIT" ] && log_warn "$BROKER_STACK_NAME: the broker is up; ${others[*]} failed (exit $rest)."
                        [ $status -eq 0 ] && status=$rest
                    elif [ ${#others[@]} -gt 0 ]; then
                        "${compose[@]}" "$@" --no-deps "${others[@]}"
                        local rest=$?
                        [ $rest -ne 0 ] && log_warn "$BROKER_STACK_NAME: the broker is up; ${others[*]} failed (exit $rest)."
                        [ $status -eq 0 ] && status=$rest
                    fi
                    ;;
                *)
                    "${compose[@]}" "$@"
                    status=$?
                    ;;
            esac
        elif [ "$mount" = 1 ]; then
            # EVERY MOUNT SURVIVES A WEDGED SERVICE (ROAD-3480).
            STACK_COMPOSE=("${compose[@]}")
            mount_compose_up "${upflags[@]}" "$stack"
            status=$?
        else
            "${compose[@]}" "$@"
            status=$?
        fi
        # PARTIAL IS NOT FAILURE: remembered, and returned only when nothing
        # failed outright (a real failure's code wins).
        if [ $status -eq "$MOUNT_PARTIAL_EXIT" ] && [ "$1" = "up" ]; then
            partial=1
        elif [ $status -ne 0 ]; then
            worst=$status
        fi

        # THE SITE OPENS THE MOMENT THE THING THAT SERVES IT IS UP, which is
        # here and nowhere else: this is the one place that knows a docktor
        # mount just succeeded, and the eight stacks after it take minutes.
        # Only for an `up` — a `build` produces no server and a `down` is the
        # opposite of an invitation.
        if [ $status -eq 0 ] && [ "$1" = "up" ] && [ "$is_manager" = "1" ]; then
            open_manager_site
        fi
    done
    [ "$worst" -eq 0 ] && [ "$partial" = 1 ] && return "$MOUNT_PARTIAL_EXIT"
    return $worst
}

# apply_stack_profiles — put THIS stack's `--profile` flags on STACK_COMPOSE.
# WHY A FUNCTION AND NOT A FIFTH BRANCH: compose_for_stack resolves a name four
# different ways and only the FOURTH ever selected a profile. `APK:discovery`
# resolves the SECOND way — COMPOSE_BY_NAME_APK_discovery, registered from
# docktor.json — whose array is the bare `docker compose -f …`, so up-stack.sh
# ran the plugin stack profile-less and started the one service that carries no
# role. Every branch calls this before it returns.
# ONLY THE PLUGIN STACK. Every other stack's profiles are opt-in on purpose and
# must not be switched on by being looked at: PROTOCOL.discovery.NMOS keeps the
# conformance harness behind one (732 MB of that stack's 1,087, off unless
# APK_NMOS_PROFILES asks), and the plugin file's own `build` profile is two
# services that exist to be built, never run.
# THE ROLES ARE NOT IN THIS FILE, which is the other half of why grepping it
# would not do: the plugin stack `include:`s twenty-two APK:plugin:* files and
# each one declares its own, so the file itself names `discovery` and `build`
# and nothing else. APKAUDIO_PLUGIN_ROLES is the list; see its default above.
# IDEMPOTENT — the `plugins` alias hands over COMPOSE_PLUGINS, which already
# carries the same flags from the role loop, so a second pass adds none.
# AND EACH PLUGIN FILE ON ITS OWN, which is the second half and was missing:
# every `PLUGIN:*` is ALSO a stack in its own right — it is in the walk, and it
# is the per-stack remount button on the dashboard — and reached that way it
# came through here, matched nothing, and ran profile-less. Compose then said
# `no service selected` and exited 0, so a mount printed that line twenty-two
# times and reported success while creating nothing.
# HOW A PLUGIN FILE IS RECOGNISED: it `extends` DISCOVERY.Engine/Docker/plugin-base.yml.
# That is what a plugin IS — the base service carries the image, the capability
# floor, the broker variables and the healthcheck — so it is a test of the file
# rather than of its folder's name, and a plugin renamed or moved still matches.
# OR IT SAYS SO: `x-apk-plugin: true` at the top level, the mark plugin-includes.sh
# already reads. PLUGIN.SNMP builds its own image (switch-gui) and cannot extend
# the base, so the base test alone missed it and `up-stack.sh PLUGIN.SNMP` ran
# with no `--profile`, selecting nothing behind its `profiles: [switches]`
# (LOOSE-plugin-snmp-pluginsnmps-compose-does).
# STILL NOT EVERY STACK WITH PROFILES: the rule below admits the plugin files
# and the discovery file and nothing else, so PROTOCOL.discovery.NMOS keeps its
# conformance harness off (732 MB of that stack's 1,087, off unless
# APK_NMOS_PROFILES asks). And only the ROLES are selected, never every profile
# in the file, so `build` stays off wherever it appears.
is_plugin_compose_file() {
    [ -f "$1" ] || return 1
    grep -q -e 'plugin-base\.yml' -e '^x-apk-plugin:[[:space:]]*true' "$1" 2>/dev/null
}

apply_stack_profiles() {
    [ -n "${STACK_COMPOSE_FILE:-}" ] || return 0
    if [ "$STACK_COMPOSE_FILE" != "${PLUGINS_COMPOSE_FILE:-}" ] \
       && ! is_plugin_compose_file "$STACK_COMPOSE_FILE"; then
        return 0
    fi
    case " ${STACK_COMPOSE[*]} " in *" --profile "*) return 0;; esac
    local _role
    for _role in ${APKAUDIO_PLUGIN_ROLES//,/ }; do STACK_COMPOSE+=(--profile "$_role"); done
    return 0
}

# is_support_compose_file <path> — true when the file sits under a folder whose
# name starts with `_` below PODS/ (PLUGINS/_template, _parked). Those are
# SUPPORT FOLDERS, not stacks: config_helper.py leaves them out of the walk and
# plugin-includes.sh out of the include list, but compose_for_stack's own
# fallbacks (a path, or a folder found by name) still resolved them, so
# `up-stack.sh _template` mounted the template's placeholder service
# (LOOSE-template-by-name). Refused by the FILE's place, not by the name asked
# for, so a path, an alias or a nested name all meet the same test.
is_support_compose_file() {
    local f="$1" rel
    [ -n "$f" ] || return 1
    f="$(cd "$(dirname -- "$f")" 2>/dev/null && pwd -P)/$(basename -- "$f")" || return 1
    rel="${f#"$(cd "$DOCKERS_DIR" 2>/dev/null && pwd -P)"/}"
    # Outside PODS/ is not ours to judge: only folders BELOW the root count.
    [ "$rel" != "$f" ] || return 1
    case "/$rel" in */_*/*) return 0;; esac
    return 1
}

# compose_for_stack <stack directory name> — fill STACK_COMPOSE with ONE
# stack's compose command (up-stack.sh's lookup, behind the dashboard's
# per-stack fix button; up.sh would rebuild the other eight instead).
# The name is the directory under PODS/ — what stacks.sh prints — and is
# derived from the compose paths, so a renamed folder needs no edit here.
# Arrays are copied whole, so COMPOSE_NODE keeps its hardware overlay.
# Returns 1 with STACK_COMPOSE empty for an unknown name: callers must refuse
# rather than default to remounting something nobody asked for. The same for a
# name that lands in a `_` support folder (is_support_compose_file above).
compose_for_stack() {
    local want="$1"
    STACK_COMPOSE=()
    _compose_for_stack_resolve "$want" || return 1
    if is_support_compose_file "${STACK_COMPOSE_FILE:-}"; then
        log_error "'$want' resolves to $STACK_COMPOSE_FILE, which is in a support folder (a leading '_'), not a stack — refused."
        STACK_COMPOSE=()
        STACK_COMPOSE_FILE=""
        return 1
    fi
    return 0
}

_compose_for_stack_resolve() {
    local want="$1"

    # 1. If want is an existing compose file path on disk
    if [ -f "$want" ]; then
        STACK_COMPOSE=("${COMPOSE_BASE[@]}" -f "$want")
        STACK_COMPOSE_FILE="$want"
        apply_stack_profiles
        return 0
    fi

    # 2. Check dynamic COMPOSE_BY_NAME variable from config_helper.py
    local clean_name="${want//:/_}"
    clean_name="${clean_name//-/_}"
    clean_name="${clean_name// /_}"
    clean_name="${clean_name//./_}"
    local array_name="COMPOSE_BY_NAME_${clean_name}[@]"
    if declare -p "COMPOSE_BY_NAME_${clean_name}" &>/dev/null; then
        eval "STACK_COMPOSE=(\"\${${array_name}}\")"
        # The array IS (<compose base> -f <file>), so its last word is the
        # file. It was looked up as ${clean_name}_COMPOSE_FILE, which never
        # matched (config_helper upper-cases that name), and fell back to a
        # four-rung folder search a deeper stack was out of reach of.
        STACK_COMPOSE_FILE="${STACK_COMPOSE[${#STACK_COMPOSE[@]}-1]}"
        apply_stack_profiles
        return 0
    fi

    # 3. Check legacy aliases
    case "$want" in
        core)       STACK_COMPOSE=("${COMPOSE_CORE[@]}"); STACK_COMPOSE_FILE="$COMPOSE_FILE"; return 0;;
        node)       STACK_COMPOSE=("${COMPOSE_NODE[@]}"); STACK_COMPOSE_FILE="$BAREMETAL_HARDWARE_COMPOSE_FILE"; return 0;;
        sqlcluster) STACK_COMPOSE=("${COMPOSE_SQLCLUSTER[@]}"); STACK_COMPOSE_FILE="$SQLCLUSTER_COMPOSE_FILE"; return 0;;
        mqtt)       STACK_COMPOSE=("${COMPOSE_MQTT[@]}"); STACK_COMPOSE_FILE="$MQTT_COMPOSE_FILE"; return 0;;
        portal)     STACK_COMPOSE=("${COMPOSE_PORTAL[@]}"); STACK_COMPOSE_FILE="$PORTAL_COMPOSE_FILE"; return 0;;
        plugins)    STACK_COMPOSE=("${COMPOSE_PLUGINS[@]}"); STACK_COMPOSE_FILE="$PLUGINS_COMPOSE_FILE"; apply_stack_profiles; return 0;;
        nmos)       STACK_COMPOSE=("${COMPOSE_NMOS[@]}"); STACK_COMPOSE_FILE="$NMOS_COMPOSE_FILE"; return 0;;
        aes70)      STACK_COMPOSE=("${COMPOSE_AES70[@]}"); STACK_COMPOSE_FILE="$AES70_COMPOSE_FILE"; return 0;;
        netbox)     STACK_COMPOSE=("${COMPOSE_NETBOX[@]}"); STACK_COMPOSE_FILE="$NETBOX_COMPOSE_FILE"; return 0;;
        ember)      STACK_COMPOSE=("${COMPOSE_EMBER[@]}"); STACK_COMPOSE_FILE="$EMBER_COMPOSE_FILE"; return 0;;
        protocols)  STACK_COMPOSE=("${COMPOSE_PROTOCOLS[@]}"); STACK_COMPOSE_FILE="$PROTOCOLS_COMPOSE_FILE"; return 0;;
        logger)     STACK_COMPOSE=("${COMPOSE_LOGGER[@]}"); STACK_COMPOSE_FILE="$LOGGER_COMPOSE_FILE"; return 0;;
        manager|docktor) STACK_COMPOSE=("${COMPOSE_MANAGER[@]}"); STACK_COMPOSE_FILE="$MANAGER_COMPOSE_FILE"; return 0;;
    esac

    # 4. Dynamic discovery under DOCKERS_DIR
    local found
    found="$(stack_compose_file "$want")"
    if [ -z "$found" ]; then
        found="$(find "$DOCKERS_DIR" -maxdepth 5 -type f \( -name "$want" -o -name "$want.yml" -o -name "docker-compose.${want}.yml" \) 2>/dev/null | head -n 1)"
    fi
    if [ -n "$found" ] && [ -f "$found" ]; then
        STACK_COMPOSE=("${COMPOSE_BASE[@]}" -f "$found")
        STACK_COMPOSE_FILE="$found"
        if [ -z "${COMPOSE_PROFILES:-}" ]; then
            local roles
            roles="$(grep -oE '^[[:space:]]*profiles:[[:space:]]*\[[^]]*\]' "$found" \
                     | sed -E 's/.*\[//; s/\]//; s/[[:space:]"'"'"']//g' | tr '\n' ',' | sed 's/,$//')"
            [ -n "$roles" ] && export COMPOSE_PROFILES="$roles"
        fi
        apply_stack_profiles
        return 0
    fi
    return 1
}
