# Contracts: MANAGER.Docktor

Part of the **APK.audio** contracts framework (`contracts/` at the APK.audio repository root:
`@apkaudio/contracts` for TypeScript, `apkaudio-contracts` for Rust, `apkaudio_contracts` for Python).
DockTor's image pip-installs `apkaudio_contracts` from `contracts/python`. `SRC/manager/bus.py` takes the root and
`broker_auth` from it, `docker_bus.py` the `containerManagerDockerRequest`/`…Reply` families, and
`test_bus_identity.py` holds every DockTor topic equal to the contracts' spelling (a host `--cli` run without the
package uses the same literals).

---

## Bus — `APK.audio/System/ContainerManager` (no `System/Protocols/…` mailbox)

`TOPIC_ROOT` defaults to `APK.audio/System` (env `TOPIC_ROOT`). Broker: `MQTT_HOST` / `APK_MQTT_HOST`, else
`127.0.0.1`; port `MQTT_PORT` / `APK_MQTT_PORT`, else `1883`.

| Topic | Retain | Published by | What |
|---|---|---|---|
| `…/ContainerManager` | no | `bus.emit()` | every event as it happens: `{servername, pid, root, topic, timestamp, event, details}`. Scripts raise them by printing `@EVENT NAME {json}` |
| `…/ContainerManager/status` | yes | `report.py` | the whole bench in one document |
| `…/ContainerManager/Manager` | yes | `report.py` | the publisher itself |
| `…/ContainerManager/containers/<Stack>/<Name>` | yes | `report.py` | one container, in full |
| `…/ContainerManager/containers/<Stack>/<Name>/apps/<App>` | yes | `report.py` | one app inside it |
| `APK.audio/System/Chat` (`CHAT_TOPIC` in `api/__init__.py`, not under `TOPIC_ROOT`) | no | `POST /api/chat`, every action start/result | one human-readable line; published on `bus.py`'s event session (same broker, same credentials) |

**Every retained document carries `doc_version` (`bus.DOCUMENT_VERSION`, now 1)** and has a JSON Schema in
`SRC/manager/schemas/` — `status.schema.json`, `manager.schema.json`, `container.schema.json`, `app.schema.json`.
`SRC/manager/test_report_documents.py` builds each with `report.py`'s own builders and validates it. A field
removed or changing meaning bumps `DOCUMENT_VERSION`; a field added does not.

Credentials: `APK_MQTT_USERNAME`/`APK_MQTT_PASSWORD` for the event session and the retained status (sent to our
brokers only, never a public one); blank is anonymous.

Retained topics are published only when the container's **state** fingerprint changes, and a topic whose subject
disappears is tombstoned with a zero-length retained payload.

### Docker for the discovery engine — `SRC/manager/docker_bus.py`

DockTor is the only holder of the Docker socket (Dockers golden rule, law 9), so the discovery engine asks here.
Started by `serve()` (the long-running process), on its own session (built by `bus.new_client`) under its own
broker identity: `APK_DOCKTOR_MQTT_USERNAME`/`APK_DOCKTOR_MQTT_PASSWORD` (`apkaudio-docktor`).

**Who may ask is decided at the broker.** MQTT 3.1.1 does not tell a subscriber who published. Under
DATABUS.Broker.MQTT's operator ACL (`SRC/acl.local`) only `apkaudio-docker-engine` may publish the request and only
`apkaudio-docktor` may hear it or write a reply; anonymous clients and the operator are denied both. On the plain
anonymous broker this session connects anonymously and says so (`DOCKER_BUS_SERVING` `"authenticated": false`).

| Topic | Retain | Direction | What |
|---|---|---|---|
| `APK.audio/System/ContainerManager/docker/request` | no | engine → DockTor | `{id, reply, method, path}`; never a body |
| `APK.audio/System/ContainerManager/docker/reply/<client>` | no | DockTor → engine | `{id, status, body}` — the daemon's status and body, or DockTor's 403 |

Allowed (the old `APK-Docker-Gate` list): `GET /containers/<n>/json`, `POST /containers/<n>/start`,
`…/stop?t=<digits>`, `…/kill?signal=<SIG>`, `DELETE /containers/<n>?force=&v=` (the inspect is kept first in
`<storage>/docker-kept/<n>.json`, or `APK_DOCKER_KEPT_DIR`), `POST /apk/recreate/<n>` (create + start from that kept
inspect; 404 when none), `GET /apk/health` (the daemon's `/_ping`) — for `^(Plugin-|APK-|apk-)[A-Za-z0-9_.-]+$`
names only. Anything else is a 403 without asking the daemon; a `reply` outside `…/docker/reply/` gets no answer.

**The instrument launcher's three** (NODE.BareMetal `docktor_client.py`, identity `apkaudio-baremetal-launcher`;
BM-11 — the node holds no socket):

| Call | Admitted when |
|---|---|
| `GET /containers/json?all=<bool>&filters={"label":["apk.audio.role=instrument"]}` | exactly that filter (no other key); DockTor re-encodes it before forwarding |
| `GET /images/<image>/json` | `<image>` (URL-decoded) is an instrument image: `APK_INSTRUMENT_IMAGE` (comma-separated), default `apk-plugins:local` |
| `POST /apk/instrument/<name>` + `"body"`: the create document | `docker_bus.instrument_problems()` is empty: name `^apk-[a-z0-9_.-]+$`; keys only `Image Env Labels Cmd HostConfig`; the instrument image; `Labels["apk.audio.role"] == "instrument"` and no `com.docker.compose.*` / `apk.audio.protected` label; `HostConfig` keys only `NetworkMode` (= `host`), `RestartPolicy`, `Mounts`, `Binds` — so no `Privileged`, `CapAdd`, `Devices`, `PidMode`…; every mount a `bind` (keys `Type Source Target ReadOnly`) whose source is under the INSTRUMENTS or PLUGINS host tree (`APK_INSTRUMENT_BIND_ROOTS`, default `<APKAUDIO_REPO>/PODS/POD.THICK/{INSTRUMENTS,PLUGINS}`), no `..`. Answers the daemon's `201 {"Id"}` (or 409); the inspect is kept so `/apk/recreate/<name>` works |

`"body"` on any other call is a 403. Tests: `SRC/manager/test_instrument_calls.py`.
Tests: `SRC/manager/test_docker_bus.py`.

## HTTP — `127.0.0.1:8765`

**`GET /api/endpoints/labels`** (also `/api/v1/endpoints/labels`), read-only: the label-driven endpoint list,
a bare JSON array, one element per `audio.apk.endpoint.<n>` label of any container that carries
`audio.apk.purpose` (via `K8/endpoints.sh --labels`, no probing):
`{"container", "stack", "kind": "open"|"copy", "url", "label", "purpose", "running"}` — `stack` is the compose
stack folder (parent of the working_dir's `Docker/`). `GET /api/endpoints` (the dashboard's richer list with
probe state and page titles) is unchanged. Also served — and NOTHING else — by the labels listener on `172.17.0.1:8766` (`APK_MANAGER_LABELS_*`) for
bridge containers; Portal-OsApi relays it at its own `GET /api/endpoints`. The listener's only other read is
`GET /api/stack-containers?stack=<stack>` (owner decision 2026-11-05, root ROAD-3512): one declared stack's
containers as `{name, stack, group, leaf, status, tone, dead, running}` — `stack` required, any other key 400;
Portal-OsApi relays it at `GET /api/stack-containers`. The main API stays loopback-only
(PLAN-3361.01).


The route table is `ROUTES` in `SRC/manager/api/__init__.py:115` and is served at `GET /api/routes`. No authentication; the
loopback bind is the control.

## Route table (`SRC/manager/api/__init__.py:115`)

Every route also answers under `/api/v<API_VERSION>/`.

| Method and path | What | Line |
|---|---|---|
| `GET /api/health` | the manager's own account of itself — answers before docker is asked | 116 |
| `GET /api/routes` | this table | 118 |
| `GET /api/palette` | the status colours and role emoji | 119 |
| `GET /api/actions` | every verb the client may offer, with its label and its confirm text | 120 |
| `GET /api/containers` | every container with its meters and app plane (&apps=0 for the fast scan) | 122 |
| `GET /api/resources` | one docker stats sample, and the host core count and total RAM its percentages and byte totals are a share of | 124 |
| `GET /api/stacks` | every stack the compose files DECLARE, whether its containers are here, which of them exited and were not restarted, whether any verb on this page can bring it back, and how full the disk under them is | 127 |
| `GET /api/staleness` | whether each stack's image was built after the files its Dockerfile COPYs were last written -- a container can be ok and stale at once | 131 |
| `GET /api/endpoints` | every address the ecosystem answers on | 134 |
| `GET /api/endpoints/labels` | the label-driven endpoint list: [{container, stack, kind, url, label, purpose, running}] | 135 |
| `GET /api/volumes` | every volume with its size, the four docker totals, the disk under them and the sampled history of all of it (&hours=, &fast=1) | 137 |
| `GET /api/cost` | the CPU cost meter: CPU-minutes and container up-minutes since it started, charged at the price per CPU-minute in force when burned | 140 |
| `GET /api/log` | the execution log's tail (&n=) | 143 |
| `GET /api/stream` | the execution log as Server-Sent Events | 144 |
| `GET /api/container/<name>` | one container in full — diagnosis, ports, networks, app plane, inspect | 145 |
| `GET /api/surface/<name>` | one container's HTTP routes and the bus topics it is publishing | 147 |
| `GET /api/ping/<name>` | locate the device behind a card and knock on the wire: alive, dead or unknown | 149 |
| `GET /api/config-script/<name>` | the compose file or Dockerfile that built it, and its text | 151 |
| `GET /api/queue` | the command queue: what is running, what is waiting in line and the last orders that finished, with who ordered each | 153 |
| `POST /api/queue/cancel` | take one waiting order ({id}) out of the line before it runs | 156 |
| `POST /api/chat` | one line onto the bus | 158 |
| `POST /api/cost` | set the price per CPU-minute from now on ({price_per_cpu_minute}), or zero the meter ({reset: true}) | 159 |
| `POST /api/log/clear` | clear the execution log | 162 |
| `POST /api/action/<key>` | run one verb from ACTIONS, from CONTAINER_ACTIONS when a container is named, or from STACK_ACTIONS when a stack is. ONE AT A TIME — a verb that cannot run now is queued and runs when the bench is free | 163 |

## Ports

| Port | Bind | What | Kept at |
|---|---|---|---|
| 8765 (`APK_MANAGER_PORT`) | `127.0.0.1` | main API and web page | `Docker/docker-compose.manager.yml:102-103`, `SRC/manager/serve.py:844` |
| 8766 (`APK_MANAGER_LABELS_PORT`) | `172.17.0.1` (`APK_MANAGER_LABELS_BIND`, `off` disables) | read-only labels listener | `SRC/manager/serve.py:771` |

## Other bus topics

| Topic | Who | Kept at |
|---|---|---|
| `APK.audio/System/Panic` | `K8/panic.sh` broadcasts before it kills | `K8/panic.sh:175` |

The bus watchdog sends `BUS_WATCHDOG_DOWN` and `BUS_WATCHDOG_OK` events on the ContainerManager topic (`SRC/manager/bus_watchdog.py`).

## Addresses that `api.sh` lists for other services

DockTor does not serve or publish these. `K8/api.sh` reports them as the surface of a container.

| Address | Listed for | Kept at |
|---|---|---|
| `PUB APK.audio/Discovery/{proto}/#` (broker `127.0.0.1:1883`) | each `Plugin-<proto>` container | `K8/api.sh:310` |
| `GET http://localhost:8080/api/instrument/gui?protocol=&resource=&model=&family=` | each instrument container with a protocol and resource label | `K8/api.sh:349` |

## Command line

`bin/K8.runner.py <action>` (`SRC/manager/cli.py:33`, `:48`). The actions are `launch` (default), `serve`, `status`, `up`, `down`, `rebuild`, `test`, `gates`, `verify`, `endpoints`, `apps`, `disk`, `prune`, `volumes`, `storage`, `clean-cache`, `clear-dead`, `logs`, `restart`, `rebuild-one`, `exec`, `inspect`, `config-path`, `purpose`, `clear-logs`, `log-rates`, `ports`, `fetch-and-run`, `panic`, `nuke`, `phoenix`, `open`, `watch`, `resources`.

## Environment

| Name | Default | Use |
|---|---|---|
| `APKAUDIO_REPO` | required by the compose file | checkout path, the same inside and outside |
| `TOPIC_ROOT`, `MQTT_HOST` / `APK_MQTT_HOST`, `MQTT_PORT` / `APK_MQTT_PORT` | `APK.audio/System`, `127.0.0.1`, 1883 | bus |
| `APK_MQTT_USERNAME`, `APK_MQTT_PASSWORD`, `APK_DOCKTOR_MQTT_*` | blank (anonymous) | bus identities |
| `APK_STATUS_HEARTBEAT_SECONDS` | 60 | status refresh (`report.py:230`) |
| `APK_BUS_WATCHDOG_SECONDS`, `APK_BUS_WATCHDOG_REPEAT_SECONDS`, `APK_BUS_WATCHDOG_TIMEOUT`, `APK_BUS_WATCHDOG_COOKIE_BYTES`, `APK_BUS_WATCHDOG_URL` | 60, 600, 5, 6144, portal `/mqtt` | `bus_watchdog.py:37-46` |
| `APK_INSTRUMENT_IMAGE`, `APK_INSTRUMENT_BIND_ROOTS`, `APK_DOCKER_KEPT_DIR` | see below | Docker bus |
| `APK_ALLOW_PUBLIC_BROKERS` | 0 | opt in to publish status to public brokers |
| `APKAUDIO_MOUNT_LOCK_WAIT` | 1800 | seconds a mount waits for the lock |
| `APKAUDIO_BUILD_CACHE_CLEAN` | dangling only | `off` or `all` |
| `APKAUDIO_MANAGER_CONTAINER`, `APKAUDIO_BROKER_CONTAINER` | `DockTor`, `Broker-Mosquitto` | protected containers (`SRC/manager/api/actions.py:288-289`, `K8/_common.sh:55`) |
| `APKAUDIO_BROKER_SERVICE`, `APKAUDIO_BROKER_STACK` | `mosquitto`, `DATABUS.Broker.MQTT` | which service is the broker (`K8/_common.sh:56-57`) |
| `APKAUDIO_UNMANAGED_LABEL` | `apk.audio.managed_by=BareMetal-Manager` | containers that another manager owns (`SRC/manager/readers/watchdog.py:30`) |
| `APKAUDIO_ORDERED_BY` | a terminal | who gave the order; recorded in events (`K8/kill-pid.sh:103`, `K8/launch.sh:86`) |
| `APKAUDIO_NO_KABOOM` | 0 | leave a held port alone (`K8/up-stack.sh:82`) |
| `APKAUDIO_NO_OPEN`, `APKAUDIO_NO_GATES`, `APKAUDIO_SKIP_STACKS` | 0, 0, empty | no browser, no gates, stacks to skip |
| `APKAUDIO_SITE_OPENED` | unset | `1` = the dashboard tab is already open; the scripts and the CLI set it for each other (`K8/_manager.sh:142-144`, `SRC/manager/cli.py:237-242`) |
| `WAYLAND_DISPLAY` | from the desktop | with `DISPLAY`, tells the CLI that a browser can open (`SRC/manager/cli.py:212`) |
| `APKAUDIO_REPOS_DIR` | the parent of the checkout | `fetch-and-run.sh:12` |
| `APKAUDIO_PLUGIN_ROLES`, `APKAUDIO_UID`, `APKAUDIO_GID` | declared roles, 1000, 1000 | compose profiles and file owner |
| `APKAUDIO_MOUNT_LOCK_FILE`, `APKAUDIO_WEDGED_RECORD` | under the storage folder | state files |
| `APK_NODE_HARDWARE` | `auto` | `on`, `off` or probe (`K8/_hardware.sh:43`) |
| `APK_STATUS_PORT`, `APK_DISCOVERY_HTTP_PORT` | 8100, 8120 | ports that `endpoints.sh` lists (`:127`, `:171`) |
| `NETBOX_API_TOKEN` | unset | the NetBox header for `api.sh` and `apps.sh` (`K8/_compose.sh:28`) |
| `APK_TOPICS_SETTLE` | 4 | seconds `topics.sh` listens (`K8/topics.sh:59`) |
| `APK_DOCKER_UPSTREAM`, `DOCKER_HOST` | `/var/run/docker.sock` | the daemon socket (`SRC/manager/docker_bus.py:71`, `K8/cpu-usage.sh:30`) |
| `SERVER_NAME` | host name | `servername` in events (`SRC/manager/bus.py:42`) |
| `APK_MANAGER_BIND` | `127.0.0.1` | main API bind (`Docker/docker-compose.manager.yml`) |
| `APK_DOCKER_BUS_MQTT_*`, `APK_LAUNCHER_MQTT_*`, `APK_MACHINE_MQTT_*`, `APK_MQTT_OPERATOR_*` | blank | broker identities that the compose file passes through |

Names that one script sets only for its own embedded Python (for example `MODE`, `LISTING`, `APK_URL`) are not settings.

## Bus listener `K8/topics.sh`

It subscribes to `#` for `APK_TOPICS_SETTLE` seconds (`K8/topics.sh:158`). It names the publisher from the `source` field of `APK.audio/System/Protocols/*/config`, the `agent` field of `APK.audio/System/Agents/BareMetal_MQTT_Exchange`, and the `sender` field of `…/ContainerManager/status` (`K8/topics.sh:66-80`).

## Compose labels DockTor reads

`audio.apk.purpose`, `audio.apk.purpose.what`, `.why`, `audio.apk.endpoint.<n>` = `<open|copy> <uri> <label>` (`K8/purpose.sh`, `K8/endpoints.sh`), `apk.audio.protected`, `apk.audio.role=instrument`. Compose extension keys `x-apk-plugin`, `x-apk-standalone` (`K8/plugin-includes.sh`).

## Script protocol

`runner.run_management_script(name, args, on_line)` → `(exit_code, text)`. A line matching
`^@EVENT\s+([A-Z_]+)\s*(\{.*\})?\s*$` is lifted onto the bus; every line also goes to the screen / SSE log.

## Validation

The contracts validator runs from the repository root: `npm --prefix contracts run validate`.

## Names in the source that are not contracts

The source holds these names. Each one is not a contract, for the reason given.

| Name | File and line | Why |
|---|---|---|
| `APK_HEALTH_URL` | `K8/_manager.sh:114` | script-internal variable: `_manager.sh` sets it for its own embedded Python |
| `APK_HEALTH_WAIT` | `K8/_manager.sh:115` | script-internal variable: `_manager.sh` sets it for its own embedded Python |
| `WANT` | `K8/api.sh:57` | script-internal variable: the script sets it from its first argument for its embedded Python |
| `APK_RUNNING` | `K8/api.sh:58` | script-internal variable: `api.sh` and `topics.sh` fill it from `docker ps` for their embedded Python |
| `APK_ENDPOINTS` | `K8/api.sh:62` | script-internal variable: `api.sh` fills it from `endpoints.sh` for its embedded Python |
| `APK_NETBOX_HEADER` | `K8/api.sh:238` | script-internal variable: `api.sh` builds it from `netbox_auth_header`; the setting is `NETBOX_API_TOKEN` |
| `APK_NMOS_QUERY` | `K8/apps.sh:250` | script-internal variable: `apps.sh` sets it for its embedded Python |
| `APK_NMOS_REGISTRATION` | `K8/apps.sh:251` | script-internal variable: `apps.sh` sets it for its embedded Python |
| `APK_NMOS_SETTINGS` | `K8/apps.sh:252` | script-internal variable: `apps.sh` sets it for its embedded Python |
| `APK_PLANE_MODE` | `K8/apps_render.py:16` | script-internal variable: `apps.sh` passes it to `apps_render.py` |
| `APK_PLANE_DIR` | `K8/apps_render.py:20` | script-internal variable: `apps.sh` passes it to `apps_render.py` |
| `ONLY_STACK_FILE` | `K8/free-ports.sh:298` | script-internal variable: `free-ports.sh` sets it for its embedded Python |
| `COMPOSE_FILE` | `K8/free-ports.sh:407` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `BAREMETAL_COMPOSE_FILE` | `K8/free-ports.sh:408` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `MQTT_COMPOSE_FILE` | `K8/free-ports.sh:409` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `PORTAL_COMPOSE_FILE` | `K8/free-ports.sh:410` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `NMOS_COMPOSE_FILE` | `K8/free-ports.sh:411` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `AES70_COMPOSE_FILE` | `K8/free-ports.sh:412` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `NETBOX_COMPOSE_FILE` | `K8/free-ports.sh:413` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `EMBER_COMPOSE_FILE` | `K8/free-ports.sh:414` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `LOGGER_COMPOSE_FILE` | `K8/free-ports.sh:415` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `SQLCLUSTER_COMPOSE_FILE` | `K8/free-ports.sh:416` | script-internal variable: `_paths.sh` computes it (outside values are overwritten); `free-ports.sh` passes it to its embedded Python |
| `APK_ACTION` | `K8/launch.sh:93` | script-internal variable: `launch.sh` sets it for its embedded Python |
| `APK_ORIGIN` | `K8/launch.sh:94` | script-internal variable: `launch.sh` sets it from `APKAUDIO_ORDERED_BY`; that is the setting |
| `APK_WAIT` | `K8/launch.sh:98` | script-internal variable: `launch.sh` sets it for its embedded Python |
| `SPARE_MANAGER` | `K8/nuke.sh:134` | script-internal variable: `nuke.sh` sets it for its embedded Python |
| `PS_ALL` | `K8/nuke.sh:137` | script-internal variable: `nuke.sh` and `panic.sh` fill it from `docker ps` for their embedded Python |
| `STACKS_JSON` | `K8/nuke.sh:144` | script-internal variable: `nuke.sh` and `panic.sh` fill it from `stacks.sh --json` |
| `PANIC_MODE` | `K8/panic.sh:107` | script-internal variable: `panic.sh` sets it for its embedded Python |
| `MODES` | `K8/ps.sh:36` | script-internal variable: `ps.sh` sets it for its embedded Python |
| `DOCKERS_DIR` | `K8/purpose.sh:59` | script-internal variable: `_paths.sh` always computes it from the script folder; `purpose.sh` passes it to its embedded Python |
| `APK_PURPOSE_INSPECT` | `K8/purpose.sh:560` | script-internal variable: `purpose.sh` fills it from `docker inspect` |
| `APK_PURPOSE_RUNNING` | `K8/purpose.sh:574` | script-internal variable: `purpose.sh` fills it from `docker ps` |
| `DOCKERS` | `K8/stacks.sh:60` | script-internal variable: `stacks.sh` and `staleness.sh` set it from `DOCKERS_DIR` for their embedded Python |
| `PRESENT` | `K8/stacks.sh:61` | script-internal variable: `stacks.sh` sets it for its embedded Python |
| `RUNNING` | `K8/stacks.sh:62` | script-internal variable: `stacks.sh` sets it for its embedded Python |
| `DRIVEN` | `K8/stacks.sh:63` | script-internal variable: `stacks.sh` sets it for its embedded Python |
| `K8DIR` | `K8/stacks.sh:177` | script-internal variable: `stacks.sh` and `staleness.sh` set it to the script folder for their embedded Python |
| `IMAGES` | `K8/staleness.sh:78` | script-internal variable: `staleness.sh` sets it for its embedded Python |
| `APK_BROKER_URI` | `K8/topics.sh:54` | script-internal variable: `topics.sh` fills it from `endpoints.sh` and overwrites any outside value |
| `/api/frames` | `K8/purpose.sh:389` | prose only: part of the description text of the `Node-FramesRelay` container |

## Audit coverage

Line-by-line audit, 2026-12-24.

Files read: no source file was read in full in this audit. Checked only: the route table of `SRC/manager/api/__init__.py:115-163` against this page, the lines that this page cites with `file:line`, and the list of environment names read by the Python files.

First-party files not read: all of `SRC/manager/` (Python, JavaScript, CSS, HTML, schemas, tests), all of `K8/`, `Docker/`, `bin/` and the root scripts, and `README.md`. Entries of this page were not re-checked line by line.
