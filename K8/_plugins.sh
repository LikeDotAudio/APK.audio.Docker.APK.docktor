#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: the node's plugin roles, the absent puck and the NMOS profiles.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# THE NODE'S ROLE, AND THE DEFAULT THAT WAS DOCUMENTED BUT NEVER WRITTEN.
# A terminal node declares its ROLE, not its plugins (APK:discovery/README.md
# "Node roles"): every plugin container sits behind a `profiles:` naming its
# role, so an EMPTY role list selects NO profile and starts nothing at all
# (DESKTOP_MONITOR was the one profile-less service until PLAN-3410.01 gave it
# the `desktop` role). Compose still exits 0 — it did
# everything it was asked — which is how `✅ APK:discovery is mounted.` came to
# be printed over an APK-Discovery-Engine that was never created, and why
# stacks.sh then drew the whole stack as `idle` rather than as a fault.
# AN EXPLICIT COMPOSE_PROFILES WINS, so the compose-native way of saying it
# still works and stacks.sh reports the same set that actually ran. Otherwise
# the README's third row, "the lot".
#     APKAUDIO_PLUGIN_ROLES=discovery,l2 ./up-stack.sh 'APK:discovery'
# ── THE DEFAULT IS READ OFF THE COMPOSE FILES, NOT TYPED HERE. It was a typed
# list, and a typed list of things declared somewhere else drifts the moment
# somebody adds one: `switches` (NETGEAR, TRENDNET) and `puck` (SPACENAVIGATOR)
# were never in it, so those three containers could not be created by any
# ordinary mount — the dashboard drew them as idle for ever and the reason was
# a word missing from this line. The same list also carried `instruments`,
# which NO plugin declares, so a role that selected nothing sat in it looking
# load-bearing.
# WHAT IS COLLECTED: every `profiles:` in the discovery compose file and in the
# files it `include:`s — which IS the set of plugin roles, because a plugin is
# a service in one of those files and its profile is its role.
# `build` IS THE ONE EXCLUSION, and it is not a role: plugins-image exists to
# be BUILT, and its `command: ["true"]` would leave an exited container behind
# every `up`.
# `desktop` (DESKTOP_MONITOR, PLAN-3410.01) arrives the same way, read off its
# `profiles: [desktop]`: a workstation with a screen. A headless node that sets
# its own COMPOSE_PROFILES / APKAUDIO_PLUGIN_ROLES without it runs no monitor.
# ⚠️ SOME ROLES NEED A VALUE BEFORE THEIR CONTAINER CAN DO ANYTHING —
#    `switches` wants APK_NETGEAR_HOST / APK_TRENDNET_HOST, `netbox-sync` wants
#    NETBOX_API_TOKEN_WRITE, `puck` wants a SpaceNavigator plugged in. They are
#    IN the default anyway, because a container that is up and saying it has
#    nothing to talk to is a thing you can see, and a container that was never
#    created is a row that reads `idle` with no way to find out why.
plugin_roles_declared() {
    [ -f "$PLUGINS_COMPOSE_FILE" ] || return 1
    local base roles rel
    local -a files
    base="$(dirname "$PLUGINS_COMPOSE_FILE")"
    files=("$PLUGINS_COMPOSE_FILE")
    # The `- path: "…"` lines of its include: block, resolved against it.
    while IFS= read -r rel; do
        [ -n "$rel" ] && [ -f "$base/$rel" ] && files+=("$base/$rel")
    done < <(sed -n 's/^[[:space:]]*-[[:space:]]*path:[[:space:]]*"\{0,1\}\([^"]*\)"\{0,1\}[[:space:]]*$/\1/p' \
                    "$PLUGINS_COMPOSE_FILE")
    roles="$(grep -h -oE '^[[:space:]]*profiles:[[:space:]]*\[[^]]*\]' "${files[@]}" 2>/dev/null \
             | sed -E 's/.*\[//; s/\]//; s/[[:space:]"'"'"']//g' \
             | tr ',' '\n' | grep -vx 'build' | grep -v '^$' | sort -u | paste -sd, -)"
    [ -n "$roles" ] || return 1
    printf '%s' "$roles"
}

# The typed list survives ONLY as the answer when the compose file is not on
# disk to be read — at which point nothing will mount anyway, and a wrong role
# list is not what went wrong.
export APKAUDIO_PLUGIN_ROLES="${APKAUDIO_PLUGIN_ROLES:-${COMPOSE_PROFILES:-$(plugin_roles_declared || printf 'discovery,l2,sound,control,vendors,switches,puck,netbox-sync,desktop')}}"
for _apk_role in ${APKAUDIO_PLUGIN_ROLES//,/ }; do COMPOSE_PLUGINS+=(--profile "$_apk_role"); done
unset _apk_role

# ── THE PUCK THAT IS NOT PLUGGED IN. `puck` is in the default role list above,
# and PLUGIN.SPACENAVIGATOR names a `devices:` entry — so on a bench with no
# SpaceNavigator on it compose does not skip that container, it REFUSES:
#   error gathering device information while adding custom device
#   "/dev/input/by-id/usb-3Dconnexion_SpaceNavigator-event-if00": no such file
# and takes the whole `up` down with it, exit 1, with the stacks after it in the
# run unstarted. One absent USB device failing an eleven-stack mount is the
# wrong shape of failure: nothing is broken, a thing is simply not attached.
# SO THE ABSENCE IS ANSWERED HERE, WHERE IT CAN BE SEEN. The compose file
# already reads APK_SPACENAVIGATOR_DEVICE for exactly this; pointed at a node
# that always exists, the container starts, spacenavigator_probe.py's
# find_puck() asks that node what it is, gets no puck, and exits CLEAN — which
# `restart: on-failure` correctly does not restart. The row then reads
# `Exited (0)`: started, looked, found nothing. That is a fact about the bench,
# and it is the one an operator wants; a stack that would not mount is not.
# ⚠️ ONLY WHEN IT IS MISSING. A puck that IS plugged in keeps its real by-id
#    path, so this line costs nothing on the box the plugin exists for. And an
#    APK_SPACENAVIGATOR_DEVICE already exported wins over both.
if [ -z "${APK_SPACENAVIGATOR_DEVICE:-}" ]; then
    _apk_puck="/dev/input/by-id/usb-3Dconnexion_SpaceNavigator-event-if00"
    if [ -e "$_apk_puck" ]; then
        export APK_SPACENAVIGATOR_DEVICE="$_apk_puck"
    else
        export APK_SPACENAVIGATOR_DEVICE="/dev/null"
    fi
    unset _apk_puck
fi

# NMOS conformance harness (nmos-testing + the facade that depends on it) is
# behind `profiles: ["conformance"]` — 732 MB of that stack's 1,087, off by
# default. Space-separated, unquoted, so a second profile costs no code:
#     APK_NMOS_PROFILES=conformance ./up.sh
# ⚠️ BOTH ARRAYS, and that is not belt and braces: COMPOSE_PROTOCOLS is what
#    for_each_stack mounts (the pod root includes the NMOS file), COMPOSE_NMOS is
#    what `compose.sh nmos` and verify.sh reach for. A profile added to only one
#    of them is a conformance suite that comes up under `up.sh` and is invisible
#    to `compose.sh nmos ps`, or the reverse.
if [ -n "${APK_NMOS_PROFILES:-}" ]; then
    for _apk_nmos_profile in ${APK_NMOS_PROFILES}; do
        COMPOSE_NMOS+=(--profile "$_apk_nmos_profile")
        COMPOSE_PROTOCOLS+=(--profile "$_apk_nmos_profile")
    done
    unset _apk_nmos_profile
fi
