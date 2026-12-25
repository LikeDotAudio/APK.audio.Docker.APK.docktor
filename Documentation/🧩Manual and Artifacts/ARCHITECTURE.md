# Architecture — MANAGER.Docktor

How to use DockTor and how it works inside. Bus topics and the HTTP surface in full:
[CONTRACTS.md](../%F0%9F%A4%9DStandards%20and%20Protocols/CONTRACTS.md).

← [Wiki home](../README.md)

## Use

```sh
./K8.runner.py                                                    # APK.audio root door: launch
python3 'PODS/POD.manager/MANAGER.Docktor/bin/K8.runner.py' serve --open
PODS/POD.manager/MANAGER.Docktor/K8/manager.sh up|down|restart|logs|status|url
PODS/POD.manager/MANAGER.Docktor/K8/up-stack.sh 'PROTOCOL.DEV.EMBER'
```

Page: `http://localhost:8765/`. `GET /api/routes` lists the API.

## Three layers

1. **Verbs — `K8/*.sh`.** One docker verb per file. `_common.sh` holds the shared rules: compose arrays,
   stack order, `is_protected_container`, `ensure_broker`, `plugin_roles_declared`, `MANAGER_URL`.
   `SRC/docker scripts` is a symlink to `../K8` (the in-image name).
2. **Package — `SRC/manager/`.** Import order `paths` → `bus` → `palette` → `runner` → `brief` →
   `readers` → `diagnose` → `report` → `api` → `serve` → `cli` (module map in `__init__.py`).
   - `paths.py` — the named rungs (`DOCKERS_DIRECTORY`, `DOCKER_SCRIPTS_DIRECTORY`, `REPOSITORY_ROOT`).
   - `bus.py` — `BROKER_HOST`/`BROKER_PORT`, `emit()`; owns publishing.
   - `runner.py` — `run_management_script()`; parses `@EVENT` lines out of script output.
   - `readers/` — every `read_*()` that turns a script's output into data (containers, stacks, volumes,
     cost ledger, page titles…).
   - `diagnose.py` — `diagnose_state()`: a container's state into a colour and a sentence.
   - `report.py` — the retained topic tree; `run_reported()` wraps a script run with bus reporting.
     It publishes to the bench broker only, unless the manager was started with
     `APK_ALLOW_PUBLIC_BROKERS=1` (default `0`, `Docker/docker-compose.manager.yml`) — the opt-in for the
     bench that feeds the apk.audio DataBus PUBLIC pane, which then gets the status first.
   - `bus_watchdog.py` — opens the portal bus as a browser does and reports outages; `ping.py` — asks whether a device
     answers on the wire; `provenance.py` — GitHub links for the files that build a container.
   - `api/` — `action_table()`, `ROUTES`, `run_action()`, `chat()`; `command_queue.py` serialises
     actions.
   - `serve.py` — `ManagerHandler` / `ManagerServer` (stdlib `ThreadingHTTPServer`), `LogStream` (SSE).
   - `cli.py` — terminal verbs, `USAGE`.
   - `docker_bus.py` — answers the discovery engine's Docker calls on `APK.audio/System/ContainerManager/docker/request`
     (the old APK-Docker-Gate allow-list; kept inspects in `<storage>/docker-kept/`), connecting as
     `apkaudio-docktor` (`APK_DOCKTOR_MQTT_*`). Started by `serve()`. Topics in the contracts page.
   - `bus.py` also owns the one paho constructor (`new_client(id, prefix)`, credentials by env prefix),
     `publish()` on the event session (chat uses it), `contract_topic()` and `DOCUMENT_VERSION`.
   - `brokers.py` — the one import site of the broker-candidate module, `apkaudio_contracts.broker_candidates`.
   - `schemas/*.schema.json` — the four retained ContainerManager documents; `test_report_documents.py` validates
     `report.py`'s output against them.
3. **Client — `SRC/manager/web/`.** `index.html`, `manager.css` + `css/`, `js/` + `manager.js`; no framework, no build.
   Served from `WEB_ROOT` (`serve.py`).

## Data flow of one action

Browser `POST /api/action/<key>` → `api.run_action()` → `CommandQueue` (one at a time) →
`report.run_reported()` → `runner.run_management_script()` → `K8/<verb>.sh`. Each output line goes to the
execution log (SSE `/api/stream`) and each `@EVENT` line to `emit()` → `APK.audio/System/ContainerManager`.
The exit code comes back with the text; a refresh re-reads containers and republishes changed retained
state.

Every build verb (`up.sh`, `up-stack.sh`, `rebuild*.sh`) ends a GOOD build in `clean_build_cache`, which
first runs `recreate_stale_builds`: any compose container of this checkout still on an older build of a
`:local` tag — a shared one like `apk-plugins:local`, or an exited `restart: "no"` one-shot nothing else
recreates — is recreated by its own compose files (`--no-build --no-deps`). Never the manager or the broker.
It keeps the run state it found: only a running container or an exited one-shot is started on the new
build; one never started (`created`) or a stopped long-runner is recreated `--no-start` and stays down.

One mount at a time: `up.sh`, `up-stack.sh` and `rebuild-all/-stack/-core.sh` take `hold_mount_lock`
(`_common.sh`), an flock on `mount.lock` in DockTor's storage (`Documentation/STORAGE/DockTor/` on the host,
`/storage` inside — one folder), for the whole run including `recreate_stale_builds`. A second mount waits
(`APKAUDIO_MOUNT_LOCK_WAIT`, default 1800 s) and then refuses; nested verbs pass through on
`APKAUDIO_MOUNT_LOCK_HELD`. The watchdog (`readers.start_watchdog`) skips its beat while
`readers.mount_lock_busy()` sees the lock held — so it no longer remounts a stack a terminal `up.sh` is
recreating — and runs its own `up-stack.sh` with `APKAUDIO_MOUNT_LOCK_WAIT=0`, so it bows out rather than queue.

## The container

`Docker/Dockerfile.manager`: `docker:27-cli` + python3 + compose + mosquitto-clients + paho-mqtt +
`apkaudio_contracts` (pip-installed from `contracts/python`); it COPYs `SRC/manager`, `K8` and `bin/K8.runner.py`
into `/app/APK:DOCKERS/…` and nothing else of any other repo: the brand accent and the broker list come from the
installed package. `CMD` runs `K8.runner.py serve`.

**Two listeners.** The API and the dashboard on `127.0.0.1:8765` (loopback, unauthenticated, can stop the
bench), and a read-only **labels listener** on `APK_MANAGER_LABELS_BIND:APK_MANAGER_LABELS_PORT` (default
`172.17.0.1:8766`, the docker0 gateway; `off` disables it) that serves ONLY `GET`/`HEAD /api/endpoints/labels`
(and `/api/v1/…`) and `/api/stack-containers?stack=<one stack>` (trimmed rows, since 2026-11-05), 404 for every other path and 405 for every other method (`serve.py` `LabelsHandler`, answer
cached 5 s). It exists so bridge containers — Portal-OsApi via `host.docker.internal:8766` — can read the
label-driven endpoint list without the main API leaving loopback. ⚠️ **Host firewall requirement:** the docker
bridges (172.16.0.0/12 by default, including `apk-audio_default`) must be allowed to reach `172.17.0.1:8766`; a
host firewall that drops bridge → host traffic (ufw/nftables default-deny on INPUT) leaves OsApi answering 503
"docktor unreachable". Nothing else of DockTor is reachable on that address. A bind that fails (no docker0, port
taken by another DockTor) is logged and does not stop the main API.

HTTP API: version `api.API_VERSION` (1), served by `/api/health` as `api_version` beside `document_version` and
`contract_version`; every route also answers under `/api/v1/…`.

`Docker/docker-compose.manager.yml` (project `apk-audio`, service `manager`, container `DockTor`):
`network_mode: host`, `init: true`, binds `127.0.0.1:8765`, mounts the Docker socket and the checkout at the
same absolute path (`APKAUDIO_REPO`, set by `K8/manager.sh up`), plus log and storage volumes.
Healthcheck: `/api/health`.

## Files

| Path | Role |
|---|---|
| `bin/K8.runner.py`, `bin/docktor` | front doors (`launch` by default; `docktor` defaults to `serve`) |
| `SRC/manager/` | the package above |
| `K8/` | the verbs |
| `K8/config_helper.py` | config reader for the scripts |
| `SRC/APK.audio.mount.sh`, `SRC/APK.audio.DeleteOldRebuildAndMount.sh` | named front doors into `K8/` |
| `SRC/page-titles.json` | remembered page titles for endpoint cards |
| `SRC/manager/test_*.py` | 14 test files (111 tests); run by `SRC/check.sh` |
| `K8/_common.sh` and `_compose.sh`, `_hardware.sh`, `_manager.sh`, `_mount.sh`, `_paths.sh`, `_plugins.sh`, `_stacks.sh` | the shared rules, sourced in order |
