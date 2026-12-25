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

## Command line

`bin/K8.runner.py <action>` (`SRC/manager/cli.py:33`, `:48`). The actions are `launch` (default), `serve`, `status`, `up`, `down`, `rebuild`, `test`, `gates`, `verify`, `endpoints`, `apps`, `disk`, `prune`, `volumes`, `storage`, `clean-cache`, `clear-dead`, `logs`, `restart`, `rebuild-one`, `exec`, `inspect`, `config-path`, `purpose`, `clear-logs`, `log-rates`, `ports`, `fetch-and-run`, `panic`, `nuke`, `phoenix`, `open`, `watch`, `resources`.

## Environment

| Name | Default | Use |
|---|---|---|
| `APKAUDIO_REPO` | required by the compose file | checkout path, the same inside and outside |
| `TOPIC_ROOT`, `MQTT_HOST` / `APK_MQTT_HOST`, `MQTT_PORT` / `APK_MQTT_PORT` | `APK.audio/System`, `127.0.0.1`, 1883 | bus |
| `APK_MQTT_USERNAME`, `APK_MQTT_PASSWORD`, `APK_DOCKTOR_MQTT_*` | blank (anonymous) | bus identities |
| `APK_STATUS_HEARTBEAT_SECONDS` | 60 | status refresh (`report.py:230`) |
| `APK_BUS_WATCHDOG_SECONDS`, `_REPEAT_SECONDS`, `_TIMEOUT`, `_COOKIE_BYTES`, `_URL` | 60, 600, 5, 6144, portal `/mqtt` | `bus_watchdog.py:37-46` |
| `APK_INSTRUMENT_IMAGE`, `APK_INSTRUMENT_BIND_ROOTS`, `APK_DOCKER_KEPT_DIR` | see below | Docker bus |
| `APK_ALLOW_PUBLIC_BROKERS` | 0 | opt in to publish status to public brokers |
| `APKAUDIO_MOUNT_LOCK_WAIT` | 1800 | seconds a mount waits for the lock |
| `APKAUDIO_BUILD_CACHE_CLEAN` | dangling only | `off` or `all` |

## Compose labels DockTor reads

`audio.apk.purpose`, `audio.apk.purpose.what`, `.why`, `audio.apk.endpoint.<n>` = `<open|copy> <uri> <label>` (`K8/purpose.sh`, `K8/endpoints.sh`), `apk.audio.protected`, `apk.audio.role=instrument`. Compose extension keys `x-apk-plugin`, `x-apk-standalone` (`K8/plugin-includes.sh`).

## Script protocol

`runner.run_management_script(name, args, on_line)` → `(exit_code, text)`. A line matching
`^@EVENT\s+([A-Z_]+)\s*(\{.*\})?\s*$` is lifted onto the bus; every line also goes to the screen / SSE log.

## Validation

The contracts validator runs from the repository root: `npm --prefix contracts run validate`.
