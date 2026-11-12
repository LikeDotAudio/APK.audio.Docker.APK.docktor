# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""📖 readers: containers, stacks, stale images, the app plane and the script-JSON readers.

Part of the readers package (readers/__init__.py re-exports every name).
"""

import os
import time
import json
import threading

from ..bus import emit
from ..runner import run_management_script
from .resources import RESOURCE_SAMPLE_SECONDS, sample_resources


def read_containers(quiet=False):
    """Every container: identity, health, ports, image, network mode, project.

    `quiet` IS THE AUTO-REFRESH TICK: suppress the two bus events, keep the exit
    code. A scan an operator asked for is news; the same scan on a clock is a
    repaint.
    Returns (containers, rows) — the dicts, and the raw lines the inventory
    event is deduplicated on. Raw lines are the comparison key on purpose: this
    function own padding can make two dicts equal when the output changed.
    """
    exit_code, output = run_management_script('ps.sh', quiet=quiet)
    if exit_code != 0:
        return [], []
    rows = [line for line in output.strip().splitlines()
            if line and not line.startswith('@EVENT ')]
    containers = []
    for row in rows:
        # SIX, and the padding is what makes the sixth safe to add: a docker
        # without the compose label yields '' rather than an IndexError.
        fields = (row.split('\t') + [''] * 6)[:6]
        containers.append({"name": fields[0], "status": fields[1],
                           "ports": fields[2], "image": fields[3],
                           "network_mode": fields[4], "project": fields[5]})
    return containers, rows


def read_stacks(quiet=True):
    """Every stack this repository declares, and whether it is on this host.

    THE ONE READER HERE THAT REPORTS ABSENCE. Every other function describes
    containers that exist, so a stack entirely gone renders as nothing at all —
    indistinguishable from a stack this repository never had.
    Returns [{"stack", "compose_file", "project", "driven", "declared",
    "present", "running", "absent", "stopped", "dark", "restorable"}] where
    `dark` is "not one of its declared containers exists" and `restorable` is
    `driven`, named for what it MEANS: whether a button here can bring it back.
    `stopped` IS NOT THE COMPLEMENT OF `running`: it is the declared containers
    that EXIST, are not running, and carry a restart: policy other than `no`.
    stacks.sh owns that rule.
    An empty list on failure, like every reader here.
    """
    exit_code, output = run_management_script('stacks.sh', quiet=quiet)
    if exit_code != 0:
        return []
    stacks = []
    seen = set()
    for line in output.strip().splitlines():
        if not line or line.startswith('@EVENT '):
            continue
        # NINE, padded, in stacks.sh header order. Same tolerance as every
        # parser here, which is also what lets a manager from this tree read an
        # older stacks.sh without the ninth column. TEN since `idle`.
        f = (line.split('\t') + [''] * 10)[:10]
        # ONE COMPOSE FILE UNDER TWO NAMES IS ONE STACK. stacks.sh walks
        # PODS/; the old root carried compatibility symlinks (APK:docktor ->
        # Docktor, Server:Broker:MQTT -> POD.databus/…) beside the folders they
        # named, so a file arrived twice and the watchdog remounted it twice.
        # Those links are gone, but any symlink left in a pod would do the
        # same, so the realpath guard stays. First wins.
        real = os.path.realpath(f[1])
        if real in seen:
            continue
        seen.add(real)
        declared, present, running = (int(n) if n.isdigit() else 0 for n in f[4:7])
        absent = [name for name in f[7].split(',') if name]
        stopped = [name for name in f[8].split(',') if name]
        # name:role|role — declared under a plugin role this node does not run.
        idle = [{"container": item.split(':', 1)[0],
                 "roles": item.split(':', 1)[1].split('|') if ':' in item else []}
                for item in f[9].split(',') if item]
        stacks.append({"stack": f[0], "compose_file": f[1], "project": f[2],
                       "driven": f[3] == 'yes', "restorable": f[3] == 'yes',
                       "declared": declared, "present": present,
                       "running": running, "absent": absent, "stopped": stopped,
                       "idle": idle,
                       "dark": bool(declared) and present == 0,
                       "manager": os.path.basename(f[1]) == 'docker-compose.manager.yml'})
    return stacks


def read_stale_images(quiet=False):
    """Every declared build, and whether its image predates the code behind it.

    read_stacks() finds a stack that is GONE; this finds one that is HERE and
    wrong — up, healthy, metered and green while running code that has since
    been edited. Nothing else here compares a build time to a source tree.
    Returns [{"stack", "service", "container", "image", "stale", "built",
    "changed", "behind", "newest"}]; `stale` is yes/no/unbuilt/unknown, `behind`
    is seconds of code the image is missing, `newest` the one path that decided
    it, repository-relative.
    An empty list on failure.
    """
    exit_code, output = run_management_script('staleness.sh', quiet=quiet)
    if exit_code != 0:
        return []
    rows = []
    for line in output.strip().splitlines():
        if not line or line.startswith('@EVENT '):
            continue
        # NINE, padded, in staleness.sh header order — a field that stops being
        # printed costs a blank, not an IndexError mid-repaint.
        f = (line.split('\t') + [''] * 9)[:9]
        rows.append({"stack": f[0], "service": f[1], "container": f[2],
                     "image": f[3], "stale": f[4], "built": f[5],
                     "changed": f[6],
                     "behind": int(f[7]) if f[7].lstrip('-').isdigit() else 0,
                     "newest": f[8]})
    return rows


def read_container_apps(container_name=None, quiet=False):
    """What is running INSIDE each container, keyed by container name.

    Returns {container: [{"app", "state", "detail"}, ...]}; `state` is
    running / idle / stopped / disabled / down, defined in apps.sh header, and
    `idle` exists because a periodic agent is SUPPOSED to be not-running most of
    the time.
    An empty dict on failure: this decorates cards.
    """
    exit_code, output = run_management_script('apps.sh',
                                              [container_name] if container_name else [],
                                              quiet=quiet)
    if exit_code != 0:
        return {}
    apps = {}
    for line in output.strip().splitlines():
        if not line or line.startswith('@EVENT '):
            continue
        fields = (line.split('\t') + [''] * 4)[:4]
        apps.setdefault(fields[0], []).append(
            {"app": fields[1], "state": fields[2], "detail": fields[3]})
    return apps


def read_app_plane(container_name=None, quiet=False):
    """The WHOLE of what each app plane said, keyed by container name.

    read_container_apps() is the same fetch rendered down to four fields for a
    card; this is the document behind it — every agent argv, pid, restartPolicy
    and lastExitAt, every $SYS counter, every tree URL and build stamp. Two
    readers over one script rather than two scripts.
    An empty dict on failure.
    """
    exit_code, output = run_management_script(
        'apps.sh', ['--json'] + ([container_name] if container_name else []),
        quiet=quiet)
    if exit_code != 0:
        return {}
    # `@EVENT ` lines are the runner own announcements interleaved with stdout,
    # and a JSON parser given one reports a syntax error at line 1.
    body = "\n".join(line for line in output.splitlines()
                     if not line.startswith('@EVENT '))
    try:
        return json.loads(body) if body.strip() else {}
    except ValueError:
        return {}


def read_container_api(container_name=None, quiet=True):
    """The ROUTES each container answers on, keyed by container name.

    api.sh --json in full: every route with its method, absolute URI and what it
    does, plus `how` — declared table, read out of a 404, or walked from a
    self-describing base path. A container with no HTTP surface comes back with
    an empty `routes` and a `reason`, and the pane prints the reason: "nothing
    here" and "nothing asked" look identical on a page.
    An empty dict on failure.
    """
    return _script_json('api.sh', container_name, quiet=quiet)


# The census holds a subscription open for a settle window, so it is the one
# read here that costs seconds — and it reads the WHOLE bus whatever container
# was asked about, because one subscription answers for every card. Caching is
# therefore the correct scope for the measurement, not an optimisation.
# SHORT, because a topic that went live twenty seconds ago must not still be
# drawn as retained. Long enough that clicking five cards runs one census.
BUS_CENSUS_SECONDS = 20
_bus_cache = {"at": 0.0, "document": None}
_bus_lock = threading.Lock()


def read_bus_topics(container_name=None, quiet=True):
    """What each container is PUBLISHING on the bus, keyed by container name.

    Returns {container: {"topics": [...], "broker", "observedSeconds", ...}}.
    Every row is a topic that arrived during the census, with the payload field
    that named its publisher beside it as evidence — MQTT cannot tell a
    subscriber who published, so a row with no identity is filed under the
    broker and nothing else.
    THE CONTAINER ARGUMENT SLICES, IT DOES NOT NARROW THE MEASUREMENT: the
    script takes the same four seconds for one container as for twelve.
    """
    with _bus_lock:
        fresh = (_bus_cache["document"] is not None
                 and time.time() - _bus_cache["at"] < BUS_CENSUS_SECONDS)
        if not fresh:
            _bus_cache["document"] = _script_json('topics.sh', None, quiet=quiet)
            _bus_cache["at"] = time.time()
        document = _bus_cache["document"]
    if container_name is None:
        return document
    return {container_name: document[container_name]} if container_name in document else {}


def read_container_purpose(container_name=None, quiet=True):
    """What each container IS and why the bench needs it, keyed by name.

    Mostly a written table, because a reason is not a probeable fact, plus the
    plugins' own `audio.apk.purpose` labels: purpose.sh makes two `docker ps`
    and one `docker inspect`, and dials the broker (mosquitto_sub -W 1, about a
    second) only for a running container a compose file declares that neither
    the table nor a label describes — none while `purpose.sh --check` passes.
    Cheap enough to fetch per pane.
    """
    return _script_json('purpose.sh', container_name, quiet=quiet)


def _script_json(script, container_name=None, quiet=True):
    """One `--json` reader script, parsed. {} on any failure.

    `@EVENT ` lines are the runner own announcements interleaved with stdout,
    and a JSON parser given one reports a syntax error at line 1.
    """
    exit_code, output = run_management_script(
        script, ['--json'] + ([container_name] if container_name else []),
        quiet=quiet)
    if exit_code != 0:
        return {}
    body = "\n".join(line for line in output.splitlines()
                      if not line.startswith('@EVENT '))
    try:
        return json.loads(body) if body.strip() else {}
    except ValueError:
        return {}


def read_build_services(quiet=True):
    """Every declared build with what goes into it, from staleness.sh --json.

    [{"stack", "service", "container", "image", "compose_file", "context",
    "dockerfile", "target", "sources", ...}] — `sources` context-relative, the
    COPY/ADD paths of the stage that is built. An empty list on failure.
    """
    services = _script_json('staleness.sh', quiet=quiet).get("services")
    return services if isinstance(services, list) else []


def read_page_titles(uris, remembered_only=False):
    """The name each address answers with, keyed by the URI asked about.

    Returns {uri: {"title", "source", "fetched_at"}} with a key for every URI
    passed in — page-titles.sh prints a row whatever happened, so a caller never
    tests for absence, only for an empty title.
    `remembered_only` TOUCHES NO NETWORK: the cache answers in a millisecond so
    launchers are drawn with names immediately, while the live probe runs on the
    worker that was already fetching the app plane.
    """
    if not uris:
        return {}
    args = (['--remembered'] if remembered_only else []) + list(uris)
    exit_code, output = run_management_script('page-titles.sh', args, quiet=True)
    if exit_code != 0:
        return {}
    titles = {}
    for line in output.strip().splitlines():
        if not line or line.startswith('@EVENT '):
            continue
        fields = (line.split('\t') + [''] * 4)[:4]
        titles[fields[0]] = {"title": fields[1], "source": fields[2],
                             "fetched_at": fields[3]}
    return titles


def inspect_container_json(container_name, quiet=False):
    """`docker inspect` one container, decoded. None if it is not known.

    `quiet` for the auto-refresh repaint of a pane already open on it.
    """
    exit_code, output = run_management_script('inspect.sh', [container_name],
                                              quiet=quiet)
    if exit_code != 0 or not output.strip():
        return None
    try:
        return json.loads(output)
    except ValueError:
        return None


def start_resource_sampler(interval=RESOURCE_SAMPLE_SECONDS):
    """Publish a full resource sample every minute, for as long as this runs.

    Deliberately NOT the five-second repaint: that exists because a person is
    watching a screen, and a screen refresh must never become bus traffic. This
    is the record — it keeps going when nobody is looking and publishes every
    sample whether or not the numbers moved, because a flat CPU reading IS the
    news and a gap has to read as the sampler having stopped.
    The sample is taken quiet: one event per beat, not three saying the same.
    """
    def loop():
        while True:
            rows = sample_resources(quiet=True)
            # `running_count`, not `container_count`: these are docker stats
            # rows, and docker stats reports only running containers.
            emit("RESOURCES", {"interval_seconds": interval,
                               "running_count": len(rows),
                               "containers": rows})
            time.sleep(interval)
    thread = threading.Thread(target=loop, daemon=True, name="resource-sampler")
    thread.start()
    emit("RESOURCE_SAMPLER_STARTED", {"interval_seconds": interval})
    return thread


def run_prebuild_test_gates(on_line_callback=None):
    """The refusal law. False means the build must not proceed.

    up.sh, rebuild-all.sh and rebuild-core.sh run these gates themselves, so a
    caller about to run one of THOSE must not run this first — it would double
    every gate. This is for the callers that are not: the CLI bare `test`
    action, and the GUI button.
    """
    exit_code, _ = run_management_script('test-gates.sh',
                                         on_line_callback=on_line_callback)
    return exit_code == 0


def run_container_tests(on_line_callback=None):
    """The post-mount verification suite. False if anything FAILED (not warned)."""
    exit_code, _ = run_management_script('verify.sh',
                                         on_line_callback=on_line_callback)
    return exit_code == 0
