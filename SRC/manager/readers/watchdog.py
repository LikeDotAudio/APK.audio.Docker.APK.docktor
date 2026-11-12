# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""📖 readers: the watchdog — fingerprint, mount lock, remount backoff and its loop.

Part of the readers package (readers/__init__.py re-exports every name).
"""

import fcntl
import os
import re
import time
import subprocess
import threading

from ..bus import emit
from ..runner import run_management_script, is_any_script_running
from .stacks import read_stacks
from .volumes import storage_directory


WATCHDOG_ACTIVE = False
# The longest the watchdog trusts an unchanged `docker ps -a` without running
# the full stacks.sh check. See start_watchdog.
WATCHDOG_FULL_SECONDS = 300


# THE LABEL A LAUNCHER STAMPS ON A CONTAINER NO COMPOSE FILE DECLARES — the one
# _common.sh reads as APKAUDIO_UNMANAGED_LABEL, from the same variable, so there
# is one spelling. See _fingerprint_of.
UNMANAGED_LABEL = os.environ.get("APKAUDIO_UNMANAGED_LABEL",
                                 "apk.audio.managed_by=BareMetal-Manager")


def _fingerprint_of(listing, unmanaged_label=UNMANAGED_LABEL):
    """`docker ps -a` rows (name TAB state TAB label-value) as one string,
    leaving out every container the launcher raised.

    THE LAUNCHER'S CONTAINERS ARE NOT A STACK'S (PLAN-3319.01). Node-BareMetal
    raises one per discovered instrument and buries it when the device goes, so
    on a live bench a name appears or leaves nearly every minute. Counted here,
    that churn changed the fingerprint on almost every beat and the full
    stacks.sh check — the cost this fingerprint exists to skip — ran every 30 s
    anyway. No compose file declares those containers, so none of them can make
    a stack dark; the watchdog has no reason to notice them.
    """
    _key, _, value = unmanaged_label.partition("=")
    rows = []
    for line in listing.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t")
        label = parts[2] if len(parts) > 2 else ""
        if label and (not value or label == value):
            continue
        rows.append("\t".join(parts[:2]))
    return "\n".join(sorted(rows))


def _container_fingerprint():
    """Every stack container's name and state, as one string — or None if
    docker could not be asked. Direct, like ping.py's `ip neigh`: a script
    would cost ten times what it saves."""
    key = UNMANAGED_LABEL.partition("=")[0]
    template = "{{.Names}}\t{{.State}}\t{{.Label \"%s\"}}" % key
    try:
        done = subprocess.run(["docker", "ps", "-a", "--format", template],
                              capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    if done.returncode != 0:
        return None
    return _fingerprint_of(done.stdout)


MOUNT_LOCK_FILE = "mount.lock"


def mount_lock_busy(path=None):
    """True while an up/up-stack/rebuild holds the mount lock (LOOSE-upsh-watchdog-race).

    THE SAME FILE _common.sh's hold_mount_lock flock()s, in DockTor's storage:
    the host's Documentation/STORAGE/DockTor and the container's /storage are
    one folder, so a terminal up.sh is visible here. is_any_script_running()
    only sees runs this process started; a terminal up.sh recreating
    Portal-WebStatic read as a dark stack, and the watchdog's own remount of it
    collided with the recreate ("No such container: <hash>_Portal-WebStatic").
    A probe, not a hold: take it non-blocking and let go at once. No folder or
    no file is "not busy" — there is nothing to wait for.
    """
    if path is None:
        folder = storage_directory(quiet=True)
        if not folder:
            return False
        path = os.path.join(folder, MOUNT_LOCK_FILE)
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return True
    except OSError:
        return False
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)
        return False
    finally:
        os.close(fd)


# ⏳ A REMOUNT THAT FAILS THE SAME WAY IS NOT RETRIED EVERY BEAT (ROAD-3480).
# A wedged Plugin-MIDI made every mount of DISCOVERY.Engine fail identically,
# and the watchdog re-ran it every 30 s — recreating ~37 containers each time.
# The SAME failure (exit code + its error lines, ids and numbers blanked) again
# doubles the wait, up to WATCHDOG_BACKOFF_CAP; a DIFFERENT failure or a success
# starts over, so "a stack that stays dark is retried" still holds — just not
# faster than its last identical failure earns. A failure older than
# WATCHDOG_BACKOFF_FORGET counts as new.
WATCHDOG_BACKOFF_CAP = 600
WATCHDOG_BACKOFF_FORGET = 3600
# up-stack.sh's MOUNT_PARTIAL_EXIT: up, minus a wedged service a reboot clears.
MOUNT_PARTIAL_EXIT = 3

_ERROR_LINE = re.compile(r"(error|fail|✗|cannot|conflict|refus)", re.I)
_VOLATILE = re.compile(r"\b[0-9a-f]{12,64}\b|\d+(\.\d+)?")


def failure_signature(exit_code, output):
    """What makes two failed mounts "the same": the exit code and the error
    lines, with container ids, timings and counts blanked out."""
    lines = []
    for line in (output or "").splitlines():
        if line.startswith("@EVENT ") or not _ERROR_LINE.search(line):
            continue
        lines.append(_VOLATILE.sub("#", line.strip()))
    return f"{exit_code}|" + "\n".join(sorted(set(lines))[-20:])


class RemountBackoff:
    """Per-stack memory of the watchdog's last failed remount. The clock is
    injected so the doubling is tested without waiting."""

    def __init__(self, base=30, cap=WATCHDOG_BACKOFF_CAP,
                 forget=WATCHDOG_BACKOFF_FORGET, clock=time.time):
        self.base, self.cap, self.forget, self.clock = base, cap, forget, clock
        self.stacks = {}

    def due(self, stack):
        """(True, None) when a remount may run now, else (False, seconds left)."""
        entry = self.stacks.get(stack)
        if not entry:
            return True, None
        left = entry["next_at"] - self.clock()
        return (left <= 0), (None if left <= 0 else left)

    def record(self, stack, exit_code, output=""):
        """Note a remount's result. None on success; else the backoff entry
        {"failures", "delay", "next_at", "signature", "same"}."""
        if exit_code == 0:
            self.stacks.pop(stack, None)
            return None
        now = self.clock()
        signature = failure_signature(exit_code, output)
        prev = self.stacks.get(stack)
        same = bool(prev and prev["signature"] == signature
                    and now - prev["at"] < self.forget)
        failures = prev["failures"] + 1 if same else 1
        delay = min(self.cap, self.base * (2 ** (failures - 1)))
        entry = {"failures": failures, "delay": delay, "next_at": now + delay,
                 "signature": signature, "at": now, "same": same}
        self.stacks[stack] = entry
        return entry


def _backoff_reason(exit_code, output):
    """The one line an operator reads in WATCHDOG_BACKOFF."""
    if exit_code == MOUNT_PARTIAL_EXIT:
        return "mounted partially: a container Docker cannot stop is left out (reboot clears it)"
    for line in reversed((output or "").splitlines()):
        if line.startswith("@EVENT WEDGED_CONTAINER"):
            return "a container Docker cannot stop: " + line[len("@EVENT WEDGED_CONTAINER "):][:300]
    for line in reversed((output or "").splitlines()):
        if _ERROR_LINE.search(line) and not line.startswith("@EVENT "):
            return line.strip()[:300]
    return f"up-stack.sh exited {exit_code}"


def watchdog_active():
    """True once start_watchdog has run in this process — the page reads it to
    stand its own countdown down, so one engine remounts a dark stack, not two."""
    return WATCHDOG_ACTIVE


def start_watchdog(interval=30):
    """Periodically inspect declared stacks and auto-remount any down/empty stacks.

    Pushes for 100% green lights across all driven ecosystem stacks.
    NOT THE MANAGER'S OWN STACK WHEN A TERMINAL MANAGER IS SERVING: that process
    holds 127.0.0.1:8765, so a DockTor container can only wait for the port, and
    remounting it every 30s is the loop that evicted the whole bench.
    """
    global WATCHDOG_ACTIVE
    WATCHDOG_ACTIVE = True
    containerised = os.path.exists("/.dockerenv")

    # THE FULL CHECK ONLY WHEN SOMETHING MOVED (PLAN-3319.01). stacks.sh — a
    # script, _common.sh, two `docker ps` and a parse of every compose file —
    # ran every 30 s for ever and was the largest single cost of an idle
    # DockTor. Each beat now reads one `docker ps -a` (names and states, ~10 ms)
    # and runs stacks.sh only when that differs from the last beat that found
    # nothing to remount, or every WATCHDOG_FULL_SECONDS regardless (a stack
    # declared since, which no container state would reveal). A beat that DID
    # remount never records a fingerprint, so a stack that stays dark is
    # retried on every beat exactly as before.
    state = {"clean": None, "full_at": 0.0}
    backoff = RemountBackoff(base=interval)

    def loop():
        time.sleep(15)
        while True:
            try:
                if not is_any_script_running() and not mount_lock_busy():
                    fingerprint = _container_fingerprint()
                    fresh = time.time() - state["full_at"] < WATCHDOG_FULL_SECONDS
                    if fingerprint is not None and fingerprint == state["clean"] and fresh:
                        time.sleep(interval)
                        continue
                    stack_list = read_stacks(quiet=True)
                    state["full_at"] = time.time()
                    remounted = False
                    for s in stack_list:
                        if s.get("manager") and not containerised:
                            continue
                        if s.get("driven") and (s.get("dark") or (s.get("declared", 0) > 0 and s.get("running", 0) == 0)):
                            stack_name = s.get("stack")
                            if not stack_name:
                                continue
                            # STILL DOWN BUT BACKING OFF: not "clean" either,
                            # so the next beat re-reads the stacks and the
                            # remount runs as soon as the wait is over.
                            ok, _left = backoff.due(stack_name)
                            if not ok:
                                remounted = True
                                continue
                            if not is_any_script_running() and not mount_lock_busy():
                                remounted = True
                                emit("WATCHDOG_REMOUNTING_STACK", {"stack": stack_name, "reason": "stack_down"})
                                # WAIT=0: a mount that took the lock since the
                                # probe above wins; this beat bows out, the
                                # next one re-reads the stacks it left.
                                code, output = run_management_script(
                                    'up-stack.sh', args=[stack_name], cancellable=True,
                                    ordered_by=f"the DockTor watchdog ({stack_name} was down)",
                                    extra_env={"APKAUDIO_MOUNT_LOCK_WAIT": "0"})
                                entry = backoff.record(stack_name, code, output)
                                if entry and entry["same"]:
                                    emit("WATCHDOG_BACKOFF", {
                                        "stack": stack_name, "exit_code": code,
                                        "failures": entry["failures"],
                                        "retry_in_seconds": int(entry["delay"]),
                                        "reason": _backoff_reason(code, output)})
                                time.sleep(10)
                    state["clean"] = None if remounted else fingerprint
            except Exception as err:
                emit("WATCHDOG_ERROR", {"error": str(err)})
            time.sleep(interval)

    thread = threading.Thread(target=loop, daemon=True, name="watchdog-reconciler")
    thread.start()
    emit("WATCHDOG_STARTED", {"interval_seconds": interval})
    return thread
