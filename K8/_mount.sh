#!/usr/bin/env bash
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
# 🧩 _common.sh, part: building and mounting — image stamps, log storage, the mount
# lock, stale builds, wedged services, mount_compose_up, the build cache.
# SOURCED BY _common.sh, IN ORDER, NEVER ALONE: it reads what the parts
# before it set. Source _common.sh, not this file.

# stamp_image_rev [compose file] — export APK_IMAGE_REV (and APK_IMAGE_BUILT)
# for the stack about to be BUILT, from the git repository that holds its
# compose file — the stack's own submodule, so the stamp names the commit of
# the code in the image. Every compose that bakes or passes it spells
# ${APK_IMAGE_REV:-unstamped} (plugin-base.yml, BareMetal, PLUGIN.SNMP,
# DATATYPE.wireless.CSV), and nothing exported it, so every image the verbs
# built said `unstamped` (LOOSE-upstack-image-rev).
# Same rule as BareMetal's container_image.stamp_environment(): `-dirty` when
# the tree has uncommitted tracked changes (an image from a dirty tree is
# reproducible from no commit), `unstamped` when git cannot answer — never a
# guess. A value the CALLER exported before sourcing this file wins: that is a
# deliberate pin, and a walk over many stacks must not overwrite it with the
# first stack's rev. safe.directory: DockTor runs as root over a checkout the
# host user owns, which git otherwise refuses as "dubious ownership".
_APK_IMAGE_REV_PINNED="${APK_IMAGE_REV:-}"
_APK_IMAGE_BUILT_PINNED="${APK_IMAGE_BUILT:-}"
stamp_image_rev() {
    local file="${1:-${STACK_COMPOSE_FILE:-}}" dir rev="unstamped"
    if [ -n "$_APK_IMAGE_REV_PINNED" ]; then
        export APK_IMAGE_REV="$_APK_IMAGE_REV_PINNED"
    else
        dir="$(dirname -- "$file" 2>/dev/null)"
        if [ -n "$file" ] && [ -d "$dir" ] && command -v git >/dev/null 2>&1; then
            local head
            head="$(git -c safe.directory='*' -C "$dir" rev-parse --short HEAD 2>/dev/null)"
            if [ -n "$head" ]; then
                rev="$head"
                [ -n "$(git -c safe.directory='*' -C "$dir" status --porcelain \
                        --untracked-files=no 2>/dev/null | head -n 1)" ] && rev="$rev-dirty"
            fi
        fi
        export APK_IMAGE_REV="$rev"
    fi
    export APK_IMAGE_BUILT="${_APK_IMAGE_BUILT_PINNED:-$(date -u +%Y-%m-%dT%H:%M:%S+00:00)}"
}

# ⚠️ THERE IS NO stage_mqtt_config() AND MUST NOT BE ONE. The broker runs the
# broker-mosquitto:local, DATABUS.Broker.MQTT/SRC/mosquitto_local.conf baked in by
# Dockerfile.broker (2026-10-30). Never stage that config elsewhere
# and bind the copy: /tmp is
# cleared on reboot, and the daemon creates a missing bind source as a
# root-owned DIRECTORY that mosquitto cannot start over and the host user
# cannot delete.

# synch_skills — rebuild .claude/skills from .apk.skills before a mount.
# Serve-anyway: a failed synch does not block the mount. Exit 2 ≠ exit 1 —
# 2 means part of the source was unreadable, so the tree is short but looks
# intact.
synch_skills() {
    local script="$REPO_ROOT/.apk.skills/synch.py"
    if [ ! -f "$script" ]; then
        announce SKILLS_SYNCH_MISSING "{\"script\":\"$script\"}"
        return 0
    fi
    ( cd "$REPO_ROOT" && python3 "$script" --quiet )
    local status=$?
    # DockTor runs this as ROOT (its container has no user), so every copy it
    # wrote came out root-owned, and the next synch run as the repo's owner hit
    # PermissionError on .agents/skills (measured 2026-10-25: the whole tree
    # root's since a DockTor mount on 10-23). Hand what it wrote back to whoever
    # owns the checkout — the files are theirs, the root was only ours.
    if [ "$(id -u)" -eq 0 ]; then
        local owner
        owner=$(stat -c '%u:%g' "$REPO_ROOT")
        for tree in "$REPO_ROOT/.agents" "$REPO_ROOT/.claude/skills"; do
            [ -e "$tree" ] && chown -R "$owner" "$tree"
        done
    fi
    announce SKILLS_SYNCHED "{\"script\":\"$script\",\"exit_code\":$status}"
    if [ $status -eq 2 ]; then
        log_error "skills synch could not READ part of .apk.skills/. It retired nothing, so"
        echo "  the mount is intact but may be short of what the tree holds. Mounting anyway"
        echo "  -- fix the permissions it named and re-run: npm run skills:synch"
    elif [ $status -ne 0 ]; then
        log_warn "skills synch exited $status; the mount may be stale. Mounting anyway."
    fi
    return 0
}

# ensure_log_storage — bring LOGGER STORAGE up unless the log volume already
# exists. For the verbs that mount ONE stack or ONE container (up-stack.sh,
# rebuild.sh): for_each_stack already puts the logger first, but a single-stack
# mount on a fresh bench would otherwise fail on "external volume
# apk-audio-logs not found". Never exits; a failure is said and left to compose.
ensure_log_storage() {
    if docker volume inspect "$LOG_VOLUME_NAME" >/dev/null 2>&1; then
        return 0
    fi
    log_warn "Log volume $LOG_VOLUME_NAME is missing -- mounting LOGGER STORAGE first."
    "${COMPOSE_LOGGER[@]}" up -d \
        || log_error "LOGGER STORAGE did not come up; compose will name the missing volume below."
    return 0
}

# ── ONE MOUNT AT A TIME (LOOSE-upsh-watchdog-race). On 2026-10-30 a terminal
# up.sh went to replace Broker-SqlCapture and Portal-WebStatic while the DockTor
# watchdog — which saw their stacks dark mid-recreate — was remounting them too:
# "removal … already in progress", "No such container:
# 12918d28bf0d_Portal-WebStatic", up.sh rc=1 and both left running under their
# stranded <hash>_ names. The watchdog already sat out runs IT started
# (is_any_script_running) but could not see one started at a terminal.
# THE LOCK IS A FILE IN DOCKTOR'S OWN STORAGE, flock(2)ed: the folder is the
# same inode from the host ($STORAGE_HOST_DIR, also reached through the repo
# bind inside the manager) and from /storage, so a terminal up.sh and the
# watchdog's up-stack.sh contend for one lock. readers.mount_lock_busy() reads
# the same file and skips the watchdog's beat while it is held.
# HELD FOR THE WHOLE RUN, recreate_stale_builds included — its recreates are
# compose replacements in OTHER stacks and race the same way.
# WAITS, THEN REFUSES: APKAUDIO_MOUNT_LOCK_WAIT seconds (default 1800; 0 = do
# not wait), then exit 1 rather than run a second compose over the first.
# Re-entrant through APKAUDIO_MOUNT_LOCK_HELD, so a mount verb calling another
# does not wait on itself. No flock(1) or no writable folder: warned, not held.
MOUNT_LOCK_FILE="${APKAUDIO_MOUNT_LOCK_FILE:-$STORAGE_HOST_DIR/mount.lock}"

# hold_mount_lock <who> — take the lock on fd 9 for the rest of this process.
hold_mount_lock() {
    local who="${1:-${0##*/}}" waited=0 wait="${APKAUDIO_MOUNT_LOCK_WAIT:-1800}"
    if [ -n "${APKAUDIO_MOUNT_LOCK_HELD:-}" ]; then
        return 0
    fi
    if ! command -v flock >/dev/null 2>&1; then
        log_warn "No flock(1) here; $who runs without the mount lock (the watchdog may race it)."
        return 0
    fi
    # Created world-writable, opened READ-ONLY: flock needs no write access,
    # and a lock file the root-run manager created must not lock the host out.
    if [ ! -e "$MOUNT_LOCK_FILE" ]; then
        ( umask 000; : >> "$MOUNT_LOCK_FILE" ) 2>/dev/null
    fi
    if ! exec 9<"$MOUNT_LOCK_FILE" 2>/dev/null; then
        log_warn "Cannot open $MOUNT_LOCK_FILE; $who runs without the mount lock."
        return 0
    fi
    while ! flock -n 9; do
        if [ "$waited" -ge "$wait" ]; then
            log_error "$who: another mount still holds $MOUNT_LOCK_FILE after ${waited}s; refusing to run a second compose over it."
            announce MOUNT_LOCK_BUSY "{\"who\":\"$who\",\"waited\":$waited}"
            exec 9<&-
            return 1
        fi
        [ "$waited" -eq 0 ] && log_warn "$who: another up/up-stack (or the DockTor watchdog's) is mounting; waiting for it (up to ${wait}s)..."
        sleep 2
        waited=$((waited + 2))
    done
    export APKAUDIO_MOUNT_LOCK_HELD="$$"
    return 0
}

# prepare_for_up — what an up-shaped action owes before compose binds.
# Only for actions that BIND: down/ps/logs take no port, and evicting for them
# would stop the very stack being asked about.
prepare_for_up() {
    synch_skills
    if [ "${APKAUDIO_NO_KABOOM:-0}" = "1" ]; then
        log_warn "Port eviction disabled (--no-kaboom); compose will report any collision itself."
    else
        "$MANAGEMENT_SCRIPTS_DIR/free-ports.sh"
    fi
}

# recreate_stale_builds — after a build, put every compose container that is
# still on an OLDER build of a `:local` image back on the current one.
# ONE TAG, MANY STACKS: apk-plugins:local is built by the DISCOVERY.Engine file
# and by every plugin stack (plugin-base.yml), but a mount recreates only its
# own services. The rest keep the image ID they were created with — and an
# exited `restart: "no"` one-shot is never recreated by anything else, so
# Plugin-NETBOX-Sync ran a days-old build (cf2436974f45) after ef40180 landed,
# until it was recreated by hand. A long-runner at least shows in staleness.sh;
# a one-shot that is restarted keeps its old image and reads green.
# HOW: a container whose Config.Image is `<x>:local` and whose image ID is not
# what that tag points at now is recreated by its OWN compose files, project and
# directory (its labels), `--no-build --no-deps`, so nothing builds twice and no
# neighbour is touched. Naming the service enables its profile, so the one-shot
# runs once — what any mount of its stack does anyway.
# IT KEEPS THE RUN STATE IT FOUND. Only a container that was running, or an
# exited `restart: "no"` one-shot, is started on the new build; any other —
# never started (`created`), or a long-runner somebody stopped — is recreated
# with `--no-start` and stays down. Starting them all turned Plugin-BLUETOOTH,
# left `created` by a hand `up` of a stack the pod does not include (its image
# has no python3), into a crash loop of exit 127 on the next good build.
# NEVER the manager (it would stop this script) or the broker (protected), and
# never a container compose did not create (instrument_launcher.py owns those),
# nor one whose compose file is outside this checkout's PODS/.
# NEVER NON-ZERO: a refused recreate is a warning; the build itself was good.
recreate_stale_builds() {
    local name cfg_image img_id svc project files wd state policy cur f start
    local -A cur_id=()
    local -a cmd fs
    while IFS='|' read -r name cfg_image img_id svc project files wd state policy; do
        name="${name#/}"
        [ -n "$svc" ] && [ -n "$files" ] && [ -n "$project" ] || continue
        case "$cfg_image" in *:local) ;; *) continue;; esac
        # This checkout's stacks only: another project on the same daemon is
        # not this tool's to recreate.
        case "$files" in "$DOCKERS_DIR"/*) ;; *) continue;; esac
        [ "$name" = "$MANAGER_CONTAINER" ] || [ "$name" = "$BROKER_CONTAINER" ] && continue
        [ -n "${cur_id[$cfg_image]+x}" ] \
            || cur_id[$cfg_image]="$(docker image inspect -f '{{.Id}}' "$cfg_image" 2>/dev/null)"
        cur="${cur_id[$cfg_image]}"
        [ -n "$cur" ] && [ "$cur" != "$img_id" ] || continue
        cmd=("${COMPOSE_BASE[@]}" -p "$project")
        [ -n "$wd" ] && [ -d "$wd" ] && cmd+=(--project-directory "$wd")
        IFS=',' read -ra fs <<< "$files"
        for f in "${fs[@]}"; do
            [ -f "$f" ] || { log_warn "$name is on an older build of $cfg_image, but its compose file $f is gone; left as it is."; continue 2; }
            cmd+=(-f "$f")
        done
        start=()
        case "$state" in
            running|restarting) ;;
            exited) [ "$policy" = "no" ] || [ -z "$policy" ] || start=(--no-start) ;;
            *) start=(--no-start) ;;
        esac
        # NEVER A SERVICE WITH A WEDGED CONTAINER (ROAD-3480): --force-recreate
        # stops every container of the service, the stop never returns an exit
        # event, and compose leaves the service in Created behind it.
        if container_wedged "$name" "$project" "$svc"; then
            log_warn "$name is on an older build of $cfg_image, but its service $svc has a container Docker cannot stop; left as it is until a reboot."
            announce STALE_BUILD_SKIPPED_WEDGED "{\"container\":\"$name\",\"service\":\"$svc\",\"image\":\"$cfg_image\"}"
            continue
        fi
        log_step "$name is on an older build of $cfg_image (${img_id#sha256:}); recreating it on the current one${start:+ (left $state, not started)}..."
        announce STALE_BUILD_RECREATE "{\"container\":\"$name\",\"image\":\"$cfg_image\"}"
        if [ ${#start[@]} -eq 0 ]; then cmd+=(up -d); else cmd+=(up "${start[@]}"); fi
        "${cmd[@]}" --no-deps --no-build --force-recreate "$svc" \
            || log_warn "Recreating $name failed; it is still on the older build of $cfg_image."
    done < <(docker ps -aq 2>/dev/null | xargs -r docker inspect -f \
        '{{.Name}}|{{.Config.Image}}|{{.Image}}|{{index .Config.Labels "com.docker.compose.service"}}|{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.project.config_files"}}|{{index .Config.Labels "com.docker.compose.project.working_dir"}}|{{.State.Status}}|{{.HostConfig.RestartPolicy.Name}}' 2>/dev/null)
    return 0
}

# ── 🧟 A CONTAINER DOCKER CANNOT STOP (ROAD-3480) ───────────────────────────
# A process in uninterruptible sleep (D state — a USB reset left Plugin-MIDI in
# usb_kill_urb on 2026-11-01) survives `docker stop` and `rm -f` until a reboot.
# A compose up that must recreate its service fails, and used to leave every
# OTHER service of the stack in Created. wedged.py decides (and is unit-tested);
# these functions run compose around its answer.
WEDGED_RECORD_FILE="${APKAUDIO_WEDGED_RECORD:-$STORAGE_HOST_DIR/wedged.json}"
WEDGED_HELPER="$MANAGEMENT_SCRIPTS_DIR/wedged.py"
# up-stack.sh's exit when wedged services were left alone and the rest is up.
MOUNT_PARTIAL_EXIT=3

# container_wedged <name> [project service] — true when the container, or any
# container of that compose service, cannot be stopped (recorded failed stop
# for this same start, or a thread stuck in D state). No python3: false.
container_wedged() {
    command -v python3 >/dev/null 2>&1 && [ -f "$WEDGED_HELPER" ] || return 1
    local -a scope=()
    [ -n "${2:-}" ] && [ -n "${3:-}" ] && scope=(--project "$2" --service "$3")
    python3 "$WEDGED_HELPER" check --record "$WEDGED_RECORD_FILE" "${scope[@]}" "$1" >/dev/null 2>&1
}

# wedged_services <compose-log or ''> — this stack's services that hold a wedged
# container, one per line; the WEDGED_CONTAINER events and the plain-words line
# for each go to stdout of the CALLER (stderr here, so $(...) keeps only names).
wedged_services() {
    command -v python3 >/dev/null 2>&1 && [ -f "$WEDGED_HELPER" ] || return 0
    local log="${1:-}" ps out
    ps="$(mktemp)"
    "${STACK_COMPOSE[@]}" ps -a --format json >"$ps" 2>/dev/null
    out="$(python3 "$WEDGED_HELPER" assess --ps-json "$ps" ${log:+--compose-log "$log"} \
           --record "$WEDGED_RECORD_FILE" 2>/dev/null)"
    rm -f "$ps"
    grep -v '^EXCLUDE ' <<<"$out" | grep . >&2
    sed -n 's/^EXCLUDE //p' <<<"$out"
}

# start_created <service...> — `docker start` every container of these services
# still in Created (what a failed recreate leaves). Prints the ones that would
# not start, one per line.
start_created() {
    local -A want=()
    local s name svc
    for s in "$@"; do want[$s]=1; done
    while IFS=$'\t' read -r name svc; do
        [ -n "$name" ] && [ -n "${want[$svc]+x}" ] || continue
        is_protected_container "$name" && continue
        log_step "Starting $name ($svc), left in Created..." >&2
        docker start "$name" >/dev/null 2>&1 || echo "$name"
    done < <("${STACK_COMPOSE[@]}" ps -a --status created --format '{{.Name}}\t{{.Service}}' 2>/dev/null)
}

# mount_compose_up [up-flag...] <stack> [service...] — `compose up -d <flags>`
# over STACK_COMPOSE for the whole stack (or just these services), resilient to
# wedged containers. Flags are what the caller's own `up -d` carried
# (--build, --force-recreate, --no-deps); none given means --build.
#   before: services already known wedged are left out of the up (--no-deps,
#     so a dependency cannot drag them back in);
#   after a failure: wedged.py reads compose's output and the containers; the
#     wedged services are reported (@EVENT WEDGED_CONTAINER, with the kernel
#     wait channel when readable), the rest are brought up again --no-build
#     --no-deps, and anything still Created is started.
# NEVER THE BROKER: it is never a service handed in here (the broker stack's
# callers pass broker_stack_others after ensure_broker), and start_created
# refuses protected containers besides.
# Returns 0 clean, MOUNT_PARTIAL_EXIT when only wedged services are left down,
# compose's own code when nothing wedged explains the failure, else non-zero.
mount_compose_up() {
    local -a upflags=()
    while [ $# -gt 0 ] && [ "${1#--}" != "$1" ]; do upflags+=("$1"); shift; done
    [ ${#upflags[@]} -gt 0 ] || upflags=(--build)
    local stack="$1"; shift
    local -a services=("$@") skip=() keep=() left=() bad=() nodeps=()
    local s log status retry=0 n_wedged=0 explicit=0
    case " ${upflags[*]} " in *" --no-deps "*) ;; *) nodeps=(--no-deps);; esac
    if [ ${#services[@]} -gt 0 ]; then
        explicit=1
    else
        mapfile -t services < <("${STACK_COMPOSE[@]}" config --services 2>/dev/null)
    fi

    # The project may be shared by several stacks (apk-audio): only this
    # stack's services count, as `left` (wedged, left down) and `keep`.
    _mount_keep() {
        keep=(); left=()
        for s in "${services[@]}"; do
            case " ${skip[*]} " in *" $s "*) left+=("$s");; *) keep+=("$s");; esac
        done
    }
    mapfile -t skip < <(wedged_services "")
    _mount_keep
    log="$(mktemp)"
    if [ ${#keep[@]} -lt ${#services[@]} ]; then
        log_warn "Leaving ${left[*]} out of $stack: a container of it cannot be stopped (reboot clears it)."
        announce MOUNT_SKIPPING_WEDGED "{\"stack\":\"$stack\",\"services\":\"${left[*]}\"}"
        if [ ${#keep[@]} -gt 0 ]; then
            "${STACK_COMPOSE[@]}" up -d "${upflags[@]}" "${nodeps[@]}" "${keep[@]}" 2>&1 | tee "$log"
            status=${PIPESTATUS[0]}
        else
            status=0
        fi
        [ $status -eq 0 ] && status=$MOUNT_PARTIAL_EXIT
    elif [ "$explicit" = 1 ]; then
        "${STACK_COMPOSE[@]}" up -d "${upflags[@]}" "${services[@]}" 2>&1 | tee "$log"
        status=${PIPESTATUS[0]}
    else
        "${STACK_COMPOSE[@]}" up -d "${upflags[@]}" 2>&1 | tee "$log"
        status=${PIPESTATUS[0]}
    fi
    if [ $status -ne 0 ] && [ $status -ne $MOUNT_PARTIAL_EXIT ]; then
        log_step "Compose exited $status; looking for a container Docker cannot stop..."
        mapfile -t skip < <(wedged_services "$log")
        _mount_keep
        n_wedged=${#left[@]}
        if [ "$n_wedged" -gt 0 ]; then
            log_warn "Bringing up $stack without ${left[*]}..."
            if [ ${#keep[@]} -gt 0 ]; then
                "${STACK_COMPOSE[@]}" up -d --no-build --no-deps "${keep[@]}"
                retry=$?
            fi
            mapfile -t bad < <(start_created "${keep[@]}")
            [ ${#bad[@]} -gt 0 ] && log_error "Would not start: ${bad[*]}"
        fi
        status="$(python3 "$WEDGED_HELPER" exit-code "$status" "$n_wedged" "$retry" "${#bad[@]}" 2>/dev/null || echo "$status")"
    fi
    rm -f "$log"
    unset -f _mount_keep
    if [ "$status" -eq "$MOUNT_PARTIAL_EXIT" ]; then
        announce MOUNT_PARTIAL "{\"stack\":\"$stack\",\"left_down\":\"${left[*]}\",\"reason\":\"wedged\"}"
    fi
    return "$status"
}

# clean_build_cache [what] — the sweep every build path ends with. `what` is
# only the word that goes in the log line and the event.
# ⚠️ IT RUNS AFTER A BUILD SUCCEEDS AND NOWHERE ELSE. After a FAILED build the
#    cache is the half-finished work the next attempt resumes from, so throwing
#    it away turns one broken build into two slow ones.
# THE DEFAULT IS THE DANGLING HALF: the layers this build superseded go, the
# layers the next build would reuse stay. Two knobs, both read here so no build
# script spells them:
#   APKAUDIO_BUILD_CACHE_CLEAN=off   leave the cache alone entirely
#   APKAUDIO_BUILD_CACHE_CLEAN=all   every byte — slow next build, empty disk
# NEVER NON-ZERO. A daemon that would not prune is not a reason to call a good
# image bad, and this is called after the build has already been reported.
clean_build_cache() {
    local what="${1:-build}"
    # Every build path ends here after a GOOD build, so this is where a shared
    # tag's other containers are moved onto it (recreate_stale_builds above).
    recreate_stale_builds
    case "${APKAUDIO_BUILD_CACHE_CLEAN:-dangling}" in
        off|no|0|keep)
            log_warn "Build cache left in place (APKAUDIO_BUILD_CACHE_CLEAN=${APKAUDIO_BUILD_CACHE_CLEAN})."
            return 0
            ;;
        all|-a|--all)
            log_step "Cleaning the build cache after $what (ALL of it)..."
            "$MANAGEMENT_SCRIPTS_DIR/clean-build-cache.sh" --all \
                || log_warn "Build cache clean reported a problem; $what itself was fine."
            ;;
        *)
            log_step "Cleaning the build cache after $what..."
            "$MANAGEMENT_SCRIPTS_DIR/clean-build-cache.sh" \
                || log_warn "Build cache clean reported a problem; $what itself was fine."
            ;;
    esac
    return 0
}
