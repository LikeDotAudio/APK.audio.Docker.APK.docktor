# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""📖 readers: which containers are ours, the resource sample and the host box.

Part of the readers package (readers/__init__.py re-exports every name).
"""

import os
import re
import time
import threading

from ..bus import emit
from ..paths import DOCKERS_DIRECTORY
from ..runner import run_management_script


RESOURCE_SAMPLE_SECONDS = 60

# Which containers are OURS, read off the compose files rather than guessed. The
# four-substring list it replaces made Storage-Broker ours and Storage-Portal a
# stranger — two containers of one stack drawn five cards apart.
# NOT A COMPOSE PATH: it globs for the files, so a renamed or added stack needs
# no edit. The hint list survives as a fallback for `docker run` containers,
# which declare their name nowhere a file can be read.
_COMPOSE_GLOB_DEPTH = 3
_CONTAINER_NAME = re.compile(r'^\s*container_name:\s*["\']?([^"\'\s#]+)', re.M)
_OURS_HINTS = ('apk', 'apkaudio', 'baremetal', 'spog', 'orchestrator')
_declared_names = None


def declared_container_names():
    """Every container name this repository compose files spell out.

    Read ONCE and cached: consulted per card per repaint, and the answer cannot
    change without a file changing. An unwalkable checkout returns the empty
    set, which costs the highlight and nothing else.
    """
    global _declared_names
    if _declared_names is None:
        names = set()
        try:
            for root, directories, files in os.walk(DOCKERS_DIRECTORY):
                depth = root[len(DOCKERS_DIRECTORY):].count(os.sep)
                if depth >= _COMPOSE_GLOB_DEPTH:
                    directories[:] = []
                    continue
                directories[:] = [d for d in directories if not d.startswith('.')]
                for filename in files:
                    if 'compose' not in filename.lower():
                        continue
                    if not filename.lower().endswith(('.yml', '.yaml')):
                        continue
                    with open(os.path.join(root, filename), encoding='utf-8',
                              errors='replace') as handle:
                        names.update(_CONTAINER_NAME.findall(handle.read()))
        except OSError:
            pass
        _declared_names = names
    return _declared_names


def is_ours(container_name):
    """Did this repository declare this container, or does it look like ours?"""
    if container_name in declared_container_names():
        return True
    lowered = (container_name or '').lower()
    return any(hint in lowered for hint in _OURS_HINTS)


def sample_resources(quiet=False):
    """One `docker stats` sample, parsed. The shape the RESOURCES event carries.

    `quiet` SUPPRESSES THE SCRIPT PAIR and every caller here passes it: RESOURCES
    is emitted on every successful tick and RESOURCES_FAILED on every failed one,
    so the series carries exactly one event per beat either way and a gap still
    reads as a stopped sampler. SCRIPT_START/SCRIPT_RESULT were a second and
    third copy of that beat, which is the budget the rest of this codebase
    already quotes as "the resource sampler ONE".
    ONE ROW PER *RUNNING* CONTAINER, WHICH IS NOT THE BENCH COUNT: docker stats
    reports what is running, ps.sh lists everything. That showed on the bus as
    RESOURCES 24 in the same beat STATUS_PUBLISHED said 25, the difference being
    a one-shot sitting Exited(0). Callers publish this length as `running_count`,
    never as a container count.
    """
    exit_code, output = run_management_script('stats.sh', quiet=quiet)
    if exit_code != 0:
        emit("RESOURCES_FAILED", {"exit_code": exit_code})
        return []
    rows = []
    for line in output.strip().splitlines():
        if not line or line.startswith('@EVENT '):
            continue
        part = (line.split('\t') + [''] * 7)[:7]
        rows.append({"name": part[0], "cpu_percent": part[1], "memory": part[2],
                     "memory_percent": part[3], "net_io": part[4],
                     "block_io": part[5], "pids": part[6]})
    return rows


# The answers, once. Module level rather than an argument or an lru_cache, so
# the whole process shares one — including the sampler thread.
_HOST_BOX = None

# The SAME script, on a clock. host.sh prints the core count and the free space
# in one docker info plus one df, and the two halves want opposite caching (the
# box facts are true for the life of the process, free space is only worth
# printing because it moves), so one short-lived cache of the raw rows serves
# both and a repaint pays for one script call.
# THIRTY SECONDS: a disk fills over minutes at the fastest, so a reading half a
# minute old is the same reading — while a fresh read on every two-second scan
# would put a daemon round trip on the cadence that runs during a rebuild.
HOST_READ_SECONDS = 30
_host_cache = {"at": 0.0, "rows": None}
_host_lock = threading.Lock()

# WHEN TO SAY SOMETHING AND HOW LOUDLY. Percentages of the filesystem under
# docker data root, deliberately well short of full: the point is to be read
# while a database can still WRITE. On 2026-09-09 the first signal anybody got
# was MariaDB failing to open ddl_recovery.log.
DISK_WARNING_PERCENT = 85
DISK_CRITICAL_PERCENT = 95


def _read_host_rows(quiet=True):
    """host.sh key/value rows as a dict, cached for HOST_READ_SECONDS.

    An empty dict when the script will not run: this decorates the page, and a
    probe that fails must not take the grid down. A FAILURE IS NOT CACHED — a
    docker that was down at first load comes back.
    """
    with _host_lock:
        rows = _host_cache["rows"]
        if rows is not None and time.time() - _host_cache["at"] < HOST_READ_SECONDS:
            return rows
        exit_code, output = run_management_script('host.sh', quiet=quiet)
        if exit_code != 0:
            return {}
        rows = {}
        for line in output.strip().splitlines():
            if not line or line.startswith('@EVENT '):
                continue
            key, _tab, value = line.partition('\t')
            rows[key.strip()] = value.strip()
        _host_cache["rows"] = rows
        _host_cache["at"] = time.time()
        return rows


def read_host_disk(quiet=True):
    """Free space on the filesystem docker data root sits on, and a verdict.

    THE NUMBER NOTHING HERE REPORTED: when the root filesystem filled on
    2026-09-09 the first thing that spoke was a database crash-looping, and
    three NetBox containers that exited in the same minute were down for hours
    because nothing said why.
    Returns {} when host.sh will not answer or prints no disk rows, rather than
    a dict of zeroes, so a caller can tell "nothing measured this" from
    "measured, and the disk is empty".
    Otherwise {"root", "filesystem", "total_kb", "used_kb", "available_kb",
    "used_percent", "level"} with `level` ok / warning / critical. The VERDICT is
    here rather than in each caller: one bench, one answer to "is this bad".
    """
    rows = _read_host_rows(quiet=quiet)
    percent = rows.get('disk_used_percent', '')
    if not percent.isdigit():
        return {}
    used_percent = int(percent)
    return {
        "root": rows.get('disk_root', ''),
        "filesystem": rows.get('disk_filesystem', ''),
        "total_kb": int(rows['disk_total_kb']) if rows.get('disk_total_kb', '').isdigit() else 0,
        "used_kb": int(rows['disk_used_kb']) if rows.get('disk_used_kb', '').isdigit() else 0,
        "available_kb": (int(rows['disk_available_kb'])
                         if rows.get('disk_available_kb', '').isdigit() else 0),
        "used_percent": used_percent,
        "level": ("critical" if used_percent >= DISK_CRITICAL_PERCENT
                  else "warning" if used_percent >= DISK_WARNING_PERCENT
                  else "ok"),
    }


def read_host(quiet=True):
    """What the DAEMON says this BOX is: {"cpus": int, "memory_bytes": int}.

    Either field is 0 when docker will not say. Returned together because they
    come off one docker info and are read by the same repaint.
    THE DENOMINATORS sample_resources() DOES NOT CARRY, or carries wrong: every
    cpu_percent is a share of ONE CORE, and nothing in a stats sample says how
    many the box has. The memory column looks like it does — docker reports an
    unconstrained container limit as the whole machine RAM — until one compose
    file sets mem_limit:, at which point the widest limit is a CONTAINER one and
    the ring silently divides by it.
    NOT os.cpu_count() AND NOT /proc/meminfo, which answer about THIS PROCESS:
    os.cpu_count() reads the caller affinity and cgroup, so a manager under
    `cpus: 2` would draw a twelve-core box as full at one sixth of load. docker
    info is answered by the daemon, about the host, and it is the same daemon
    whose percentages are being divided.
    CACHED FOR THE LIFE OF THE PROCESS (a running box grows no cores) because
    this is on a five-second repaint. A FAILURE IS NOT CACHED, and neither is a
    PARTIAL answer — an older host.sh prints ncpu and no memory_bytes.
    """
    global _HOST_BOX
    if _HOST_BOX is not None:
        return dict(_HOST_BOX)
    rows = _read_host_rows(quiet=quiet)
    cpus = rows.get('ncpu', '')
    memory = rows.get('memory_bytes', '')
    box = {"cpus": int(cpus) if cpus.isdigit() else 0,
           "memory_bytes": int(memory) if memory.isdigit() else 0}
    if box["cpus"] and box["memory_bytes"]:
        _HOST_BOX = box
    return dict(box)
