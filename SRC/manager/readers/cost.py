# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""📖 readers: the cost meter — the CPU ledger, its price and its sampler.

Part of the readers package (readers/__init__.py re-exports every name).
"""

import os
import time
import json
import threading

from ..bus import emit
from ..runner import run_management_script
from .volumes import _int, storage_directory


# ---------------------------------------------------------------- cost meter
# 💲 WHAT THE BENCH HAS COST, in CPU. A price per CPU-minute goes in, and every
# CPU-nanosecond any container burns from then on is charged at the price in
# force when it was burned — changing the price never reprices the past.
# THE COUNTER, NOT THE RATE: cpu-usage.sh reads each container's cumulative CPU
# time, and the ledger adds up DELTAS between readings, so nothing between two
# samples is missed the way summing `docker stats` percentages would miss it.
# A COUNTER THAT GOES DOWN IS A RESTART (same name, new id, or the same id reset):
# the new value is what it burned since, never a negative charge.
# UP-TIME rides alongside: container-seconds up, so "idle but running" is also
# visible. A gap longer than two beats (the manager itself was down) is not
# counted as up, because nothing here saw it.
# KEPT IN THE MANAGER'S OWN STORAGE (/storage), one JSON document rewritten
# atomically, so it survives a restart, a rebuild and a closed tab.
# SIXTY SECONDS, NOT THIRTY (PLAN-3319.01). The ledger adds counter DELTAS, so a
# longer beat misses nothing a container burned while it stayed up; what it
# widens is only the window in which a container that restarts loses its
# pre-restart burn — and a bash, a python and two socket calls per container
# every half-minute was a visible share of what an idle DockTor cost.
COST_SAMPLE_SECONDS = 60
COST_FILE = "cost-meter.json"
_cost_lock = threading.Lock()


def _cost_path(quiet=True):
    folder = storage_directory(quiet=quiet)
    return os.path.join(folder, COST_FILE) if folder else ''


def _cost_blank():
    return {"price_per_cpu_minute": 0.0, "currency": "$", "since": time.time(),
            "cpu_ns": 0, "up_seconds": 0.0, "cost": 0.0,
            "containers": {}, "last": {}, "last_sample_at": 0.0}


def read_cost_ledger(quiet=True):
    path = _cost_path(quiet=quiet)
    ledger = _cost_blank()
    if path and os.path.exists(path):
        try:
            with open(path, encoding='utf-8') as handle:
                ledger.update(json.load(handle))
        except (OSError, ValueError) as err:
            emit("COST_LEDGER_READ_FAILED", {"path": path, "error": str(err)})
    return ledger


def _write_cost_ledger(ledger, quiet=True):
    path = _cost_path(quiet=quiet)
    if not path:
        return ''
    temporary = path + ".tmp"
    try:
        with open(temporary, 'w', encoding='utf-8') as handle:
            json.dump(ledger, handle)
        os.replace(temporary, path)
    except OSError as err:
        emit("COST_LEDGER_WRITE_FAILED", {"path": path, "error": str(err)})
        return ''
    return path


def sample_cost(quiet=True):
    """Read every counter once and charge the deltas. Returns the ledger."""
    exit_code, output = run_management_script('cpu-usage.sh', quiet=quiet)
    if exit_code != 0:
        return None
    now = time.time()
    rows = []
    for line in output.splitlines():
        if not line or line.startswith('@EVENT '):
            continue
        parts = (line.split('\t') + [''] * 4)[:4]
        rows.append((parts[0], parts[1], _int(parts[2]), _int(parts[3])))

    with _cost_lock:
        ledger = read_cost_ledger(quiet=quiet)
        previous_at = float(ledger.get("last_sample_at") or 0)
        elapsed = now - previous_at if previous_at else 0.0
        counted_gap = 0.0 < elapsed <= 2 * COST_SAMPLE_SECONDS
        price = float(ledger.get("price_per_cpu_minute") or 0)
        last = ledger.get("last") or {}
        seen = {}
        for name, ident, started, usage in rows:
            before = last.get(name)
            if before and before.get("id") == ident and usage >= before.get("cpu_ns", 0):
                delta = usage - before["cpu_ns"]
            elif previous_at and started >= previous_at:
                # Started (or restarted) since the last reading: all of it is new.
                delta = usage
            else:
                # First sight of a container that was already running when the
                # meter started watching: a baseline, not a charge.
                delta = 0
            seen[name] = {"id": ident, "cpu_ns": usage}
            if delta <= 0 and not counted_gap:
                continue
            row = ledger["containers"].setdefault(name, {"cpu_ns": 0, "up_seconds": 0.0, "cost": 0.0})
            charge = (delta / 60e9) * price
            row["cpu_ns"] += delta
            row["cost"] += charge
            ledger["cpu_ns"] += delta
            ledger["cost"] += charge
            if counted_gap:
                row["up_seconds"] += elapsed
                ledger["up_seconds"] += elapsed
        ledger["last"] = seen
        ledger["last_sample_at"] = now
        _write_cost_ledger(ledger, quiet=quiet)
    return ledger


def cost_summary(ledger):
    """The ledger as the page reads it: no per-id bookkeeping, minutes not ns."""
    containers = {name: {"cpu_minutes": row["cpu_ns"] / 60e9,
                         "up_minutes": row["up_seconds"] / 60.0,
                         "cost": row["cost"]}
                  for name, row in (ledger.get("containers") or {}).items()}
    return {"price_per_cpu_minute": ledger.get("price_per_cpu_minute", 0.0),
            "currency": ledger.get("currency", "$"),
            "since": ledger.get("since"),
            "cpu_minutes": ledger.get("cpu_ns", 0) / 60e9,
            "up_minutes": ledger.get("up_seconds", 0.0) / 60.0,
            "cost": ledger.get("cost", 0.0),
            "last_sample_at": ledger.get("last_sample_at"),
            "sample_seconds": COST_SAMPLE_SECONDS,
            "containers": containers}


def set_cost_price(price=None, currency=None, reset=False, quiet=True):
    """Change the price (from now on), or zero the totals and start again."""
    with _cost_lock:
        ledger = read_cost_ledger(quiet=quiet)
        if reset:
            keep_price, keep_currency = ledger["price_per_cpu_minute"], ledger["currency"]
            baseline, baseline_at = ledger.get("last", {}), ledger.get("last_sample_at", 0.0)
            ledger = _cost_blank()
            ledger.update({"price_per_cpu_minute": keep_price, "currency": keep_currency,
                           "last": baseline, "last_sample_at": baseline_at})
        if price is not None:
            ledger["price_per_cpu_minute"] = max(0.0, float(price))
        if currency:
            ledger["currency"] = str(currency)[:4]
        _write_cost_ledger(ledger, quiet=quiet)
    emit("COST_METER_SET", {"price_per_cpu_minute": ledger["price_per_cpu_minute"],
                            "reset": bool(reset)})
    return ledger


def start_cost_sampler(interval=COST_SAMPLE_SECONDS):
    """Charge the CPU deltas every COST_SAMPLE_SECONDS (a minute), for as long as this runs."""
    def loop():
        while True:
            try:
                sample_cost(quiet=True)
            except Exception as err:                       # pragma: no cover
                emit("COST_SAMPLER_ERROR", {"error": str(err)})
            time.sleep(interval)

    thread = threading.Thread(target=loop, daemon=True, name="cost-sampler")
    thread.start()
    emit("COST_SAMPLER_STARTED", {"interval_seconds": interval, "ledger": _cost_path(quiet=True)})
    return thread
