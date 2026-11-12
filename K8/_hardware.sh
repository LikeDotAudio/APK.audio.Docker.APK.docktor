#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: the BareMetal hardware overlay and its report.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# ── Hardware overlay (docker-compose.hardware.yml): the only thing that hands
# Node-BareMetal its device nodes and turns on the agents that read them.
# Included only when EVERY device source it declares exists on this host — a
# `devices:` source that is absent makes the daemon REFUSE the container, so an
# unconditional overlay would kill the node on every bench without the puck.
# Sources are read out of the overlay, never copied here.
# APK_NODE_HARDWARE=on forces in, off forces out, auto (default) probes.
# Nothing prints at source time (parsed readers source this too): the decision
# lands in NODE_HARDWARE_OVERLAY / NODE_HARDWARE_WHY, said by
# node_hardware_report().

# Source half of each `- "SOURCE:TARGET"` under the overlay's `devices:`.
# Commented-out lines are skipped — the overlay ships optional devices commented.
node_hardware_devices() {
    [ -f "$BAREMETAL_HARDWARE_COMPOSE_FILE" ] || return 0
    awk '
        /^[[:space:]]*devices:[[:space:]]*$/  { in_dev = 1; next }
        in_dev && /^[[:space:]]*#/            { next }
        in_dev && /^[[:space:]]*$/            { next }
        in_dev && /^[[:space:]]*-[[:space:]]/ {
            line = $0
            sub(/^[[:space:]]*-[[:space:]]*/, "", line)
            gsub(/"/, "", line)
            sub(/:.*$/, "", line)
            if (line != "") print line
            next
        }
        in_dev                                { in_dev = 0 }
    ' "$BAREMETAL_HARDWARE_COMPOSE_FILE" 2>/dev/null
}

NODE_HARDWARE_OVERLAY=""
NODE_HARDWARE_WHY=""
_node_hardware_decide() {
    local dev declared=0
    case "${APK_NODE_HARDWARE:-auto}" in
        on)  NODE_HARDWARE_OVERLAY="$BAREMETAL_HARDWARE_COMPOSE_FILE"
             NODE_HARDWARE_WHY="forced on by APK_NODE_HARDWARE=on"
             return 0;;
        off) NODE_HARDWARE_WHY="forced off by APK_NODE_HARDWARE=off"
             return 0;;
    esac
    if [ ! -f "$BAREMETAL_HARDWARE_COMPOSE_FILE" ]; then
        NODE_HARDWARE_WHY="no overlay file"
        return 0
    fi
    while IFS= read -r dev; do
        [ -n "$dev" ] || continue
        declared=1
        if [ ! -e "$dev" ]; then
            NODE_HARDWARE_WHY="not present: $dev"
            return 0
        fi
    done < <(node_hardware_devices)
    # An overlay declaring no device is only its environment block: agents on
    # against hardware nobody handed over, which is a restart loop.
    if [ "$declared" != 1 ]; then
        NODE_HARDWARE_WHY="overlay declares no device"
        return 0
    fi
    NODE_HARDWARE_OVERLAY="$BAREMETAL_HARDWARE_COMPOSE_FILE"
    NODE_HARDWARE_WHY="every declared device is present"
}
_node_hardware_decide
# An `if`, not `[ … ] && …`: this file is SOURCED, so a false trailing test
# returns 1 and kills a caller under `set -e` on a bench with no puck.
if [ -n "$NODE_HARDWARE_OVERLAY" ]; then
    COMPOSE_NODE+=(-f "$NODE_HARDWARE_OVERLAY")
fi

# node_hardware_report — say the decision out loud. Mounting verbs (up,
# rebuild-all) and reporting ones (status, verify) call it; parsed readers
# (ps, stats, config-path) must not. Never fails, never exits.
# No puck is the ordinary case and reads informational. Emphasis is for the two
# answers where bench and decision may DISAGREE: forced by APK_NODE_HARDWARE,
# or an unreadable overlay.
node_hardware_report() {
    local overlay_name
    overlay_name="$(basename "$BAREMETAL_HARDWARE_COMPOSE_FILE")"

    if [ -n "$NODE_HARDWARE_OVERLAY" ]; then
        case "$NODE_HARDWARE_WHY" in
            forced*)
                log_warn "Node hardware overlay ENGAGED by override -- $overlay_name ($NODE_HARDWARE_WHY)."
                echo "  Nothing was probed. Node-BareMetal will ask for every device the overlay"
                echo "  declares, and compose fails the node if one of them is absent."
                echo "  Unset APK_NODE_HARDWARE to hand the answer back to the probe."
                ;;
            *)
                log_info "Node hardware overlay engaged -- $overlay_name ($NODE_HARDWARE_WHY)."
                ;;
        esac
        return 0
    fi

    case "$NODE_HARDWARE_WHY" in
        "not present: "*)
            log_info "Node hardware overlay not engaged -- ${NODE_HARDWARE_WHY#not present: } is absent."
            echo "  Node-BareMetal comes up with no device nodes and its hardware agents off."
            echo "  That is the ordinary answer on a bench with nothing plugged in."
            echo "  If the device IS plugged in, the PATH is what moved -- compare it against"
            echo "  \`ls -l /dev/input/by-id/\`, then: APK_NODE_HARDWARE=on ./up.sh"
            ;;
        forced*)
            log_warn "Node hardware overlay NOT engaged by override -- $NODE_HARDWARE_WHY."
            echo "  The bench was not probed, so a device that IS present is being ignored."
            echo "  Unset APK_NODE_HARDWARE to hand the answer back to the probe."
            ;;
        *)
            # Both are faults in the declaration rather than facts about the
            # bench, so both earn emphasis a missing puck does not.
            log_warn "Node hardware overlay NOT engaged -- $NODE_HARDWARE_WHY."
            echo "  Expected at: $BAREMETAL_HARDWARE_COMPOSE_FILE"
            ;;
    esac
    return 0
}
