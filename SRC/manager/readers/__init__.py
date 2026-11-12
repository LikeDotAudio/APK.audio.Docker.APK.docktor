# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""📖 Seven scripts print tables; these turn them into dicts.

OWNS parsing and the one-minute resource beat. Parsing is here rather than in
the scripts because the scripts have two audiences — this package and a person
at a terminal — and JSON serves the second badly. The field ORDER is the
contract: written at the top of each script, asserted by the slicing below,
which PADS rather than raises, so a docker version that drops a column costs a
blank field and not a dashboard.
Every function here is a script call. None of them knows what docker is.
ONE PACKAGE, CUT BY WHAT IS READ, and every name is still readers.<name>:
    resources  which containers are ours, the resource sample, the host box
    stacks     containers, stacks, stale images, the app plane, script JSON
    watchdog   the fingerprint, the mount lock, the remount backoff, the loop
    volumes    the volumes, the storage directory, the volume history
    cost       the CPU ledger, its price and its sampler
"""

import fcntl
import os
import re
import time
import json
import subprocess
import threading

from ..bus import emit
from ..paths import DOCKERS_DIRECTORY
from ..runner import run_management_script, is_any_script_running

from .resources import (RESOURCE_SAMPLE_SECONDS, _COMPOSE_GLOB_DEPTH, _CONTAINER_NAME,
                        _OURS_HINTS, declared_container_names, is_ours, sample_resources,
                        HOST_READ_SECONDS, _host_cache, _host_lock, DISK_WARNING_PERCENT,
                        DISK_CRITICAL_PERCENT, _read_host_rows, read_host_disk, read_host)
from .stacks import (read_containers, read_stacks, read_stale_images, read_container_apps,
                     read_app_plane, read_container_api, BUS_CENSUS_SECONDS, _bus_cache,
                     _bus_lock, read_bus_topics, read_container_purpose, _script_json,
                     read_build_services, read_page_titles, inspect_container_json,
                     start_resource_sampler, run_prebuild_test_gates, run_container_tests)
from .watchdog import (WATCHDOG_FULL_SECONDS, UNMANAGED_LABEL, _fingerprint_of,
                       _container_fingerprint, MOUNT_LOCK_FILE, mount_lock_busy,
                       WATCHDOG_BACKOFF_CAP, WATCHDOG_BACKOFF_FORGET, MOUNT_PARTIAL_EXIT,
                       _ERROR_LINE, _VOLATILE, failure_signature, RemountBackoff,
                       _backoff_reason, watchdog_active, start_watchdog)
from .volumes import (VOLUME_SAMPLE_SECONDS, VOLUME_HISTORY_FILE, VOLUME_HISTORY_MAX_BYTES,
                      VOLUME_HISTORY_KEEP_BYTES, _volume_lock, _storage_dir_cache,
                      STORAGE_DIR_SECONDS, STORAGE_DIR_FOUND_SECONDS, _storage_answer_fresh,
                      storage_directory, _int, read_volumes, _history_path,
                      record_volume_sample, _trim_history, read_volume_history,
                      start_volume_sampler)
from .cost import (COST_SAMPLE_SECONDS, COST_FILE, _cost_lock, _cost_path, _cost_blank,
                   read_cost_ledger, _write_cost_ledger, sample_cost, cost_summary,
                   set_cost_price, start_cost_sampler)


# THE FOUR NAMES A FUNCTION REBINDS (`global`) are not copied up: a copy taken
# at import would read the value of that moment forever. They are looked up in
# the module that owns them, every time, so readers.WATCHDOG_ACTIVE is live.
_REBOUND = {"_declared_names": "resources", "_HOST_BOX": "resources",
            "WATCHDOG_ACTIVE": "watchdog", "_last_sample_at": "volumes"}


def __getattr__(name):
    if name in _REBOUND:
        from importlib import import_module
        return getattr(import_module(f".{_REBOUND[name]}", __name__), name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
