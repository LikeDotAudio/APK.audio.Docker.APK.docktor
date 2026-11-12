# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""🔌 api: the volumes tab and the cost meter.

Part of the api package (api/__init__.py re-exports every name).
"""

from ..readers import (read_volumes, read_volume_history, record_volume_sample,
                       storage_directory, VOLUME_SAMPLE_SECONDS)


# ---------------------------------------------------------------------------
# THE MANAGER OWN ROUTE TABLE, AS DATA.
def volumes(quiet=True, hours=24, fast=False, with_history=True):
    """WHAT IS ON THE DISK, AND WHAT IT HAS BEEN DOING — /api/volumes.

    THREE ANSWERS IN ONE PAYLOAD because they are one question asked three
    ways, and a tab that fetched them separately would draw a graph of one
    moment against a table of another:
      · `disk` + `usage` — the totals. What docker is holding, split four ways,
        against the size of the filesystem holding it.
      · `volumes` — every volume, biggest first, with the size docker will
        admit to and how it was measured.
      · `history` — the same numbers every five minutes, back as far as the
        series goes. THE ONLY PART THAT ANSWERS "IS IT GROWING", which is the
        question a size cannot be read for.
    EVERY READ IS ALSO A SAMPLE, rate-limited: opening the tab on a bench whose
    sampler has not run yet writes the first point rather than showing an empty
    graph and an explanation.
    """
    reading = read_volumes(quiet=quiet, fast=fast)
    if reading.get("ok"):
        # A FIFTH of the sampler beat: enough that a person pressing refresh
        # sees their own point land, far too little to bend the series.
        record_volume_sample(reading, quiet=quiet, min_gap=VOLUME_SAMPLE_SECONDS / 5)
    reading["history"] = (read_volume_history(hours=hours, quiet=quiet)
                          if with_history else {"points": [], "path": "", "total": 0})
    reading["sample_seconds"] = VOLUME_SAMPLE_SECONDS
    # The pointer the tab draws even when docker is down: it is a folder and a
    # volume NAME, and the folder half is true whether or not a daemon answers.
    reading["storage"].setdefault("writing_to", storage_directory(quiet=quiet))
    return reading


def cost(quiet=True):
    """💲 WHAT THE BENCH HAS COST IN CPU — /api/cost. The ledger, summarised."""
    from ..readers import read_cost_ledger, cost_summary
    return cost_summary(read_cost_ledger(quiet=quiet))


def set_cost(body, quiet=True):
    """POST /api/cost — {price_per_cpu_minute, currency} and/or {reset: true}."""
    from ..readers import set_cost_price, cost_summary
    price = body.get("price_per_cpu_minute")
    try:
        price = None if price in (None, "") else float(price)
    except (TypeError, ValueError):
        return {"ok": False, "error": "price_per_cpu_minute must be a number."}
    ledger = set_cost_price(price=price, currency=body.get("currency"),
                            reset=bool(body.get("reset")), quiet=quiet)
    return {"ok": True, **cost_summary(ledger)}
