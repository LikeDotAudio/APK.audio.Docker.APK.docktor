# Manual: MANAGER.Docktor

This manual is in Simplified Technical English (ASD-STE100).

## Purpose

DockTor runs the bench. It starts, stops, builds, checks and reports the APK.audio containers. It has a web page, an HTTP API, a command line and messages on the bus.

## Before you start

- You need Docker with Compose, and Python 3.
- You need the APK.audio checkout.
- DockTor holds the Docker socket. Do not give it to another container.

WARNING: The API has no login. It can stop the bench. Keep it on 127.0.0.1.

## Start DockTor

1. Go to the APK.audio root folder.
2. Run `python3 'PODS/POD.manager/MANAGER.Docktor/bin/K8.runner.py'`.
3. Wait until the browser opens.

This command starts DockTor, opens the page and asks it to start the bench. The terminal is free after that.

The page is at `http://localhost:8765/`.

## Use the web page

The page has these areas.

| Area | Function |
|---|---|
| Cards | one card for each container, with its state and meters |
| Pod pane | the stacks of each pod |
| Detail pane | one container: ports, networks, routes, bus topics, logs |
| Execution log | the output of each action, for all browser tabs |
| Volumes and cost views | volume sizes and the CPU cost meter |

1. Select a card to see its detail.
2. Press an action button on the card or the bar.
3. Confirm the action.
4. Watch the execution log.

One action runs at a time. The other actions wait in a queue. You can cancel a waiting action.

## Use the command line

![First part of the command line usage](../%F0%9F%93%B8Shots/cli-usage.png)

*Real output: the usage text of `python3 bin/K8.runner.py`.*

| Task | Command |
|---|---|
| State of the bench | `status` |
| Start or stop the bench | `up`, `down` |
| Start one stack | `K8/up-stack.sh '<stack name>'` |
| Read a container log | `logs <container> [n]` |
| Find the addresses | `endpoints` |
| Disk use | `disk`, `volumes` |
| Manage DockTor | `K8/manager.sh up`, `down`, `restart`, `logs`, `status`, `url` |

## After a change to a script

1. Edit the script in `K8/`.
2. Run `K8/up-stack.sh docktor`.
3. Run `curl -s localhost:8765/api/endpoints` to check.

The container runs the scripts that the image holds, not your files.

## Stop in an emergency

WARNING: PANIC kills the containers on the computer, including containers of other projects. It asks no question.

1. Run `K8/panic.sh --dry-run` to see what it removes.
2. Press PANIC on the page, or run `K8/panic.sh`.

DANGER: `nuke` with `--yes-nuke-everything` deletes all containers, images and volumes. The volumes hold the data. `phoenix` does the same and then builds again.

## Check the code

1. Run `SRC/check.sh`.

The script starts and stops no container.

![Result of SRC/check.sh](../%F0%9F%93%B8Shots/check.png)

*Real output of `SRC/check.sh`.*

## Troubleshooting

| Problem | Cause | Action |
|---|---|---|
| A button does the old thing | The image holds old scripts | Rebuild DockTor |
| The page does not open | Port 8765 is in use or DockTor is down | Run `K8/manager.sh status` and `logs` |
| `manager.sh up` fails with a message about `APKAUDIO_REPO` | You ran Compose by hand | Use `K8/manager.sh up` |
| Portal shows "docktor unreachable" | The firewall blocks port 8766 from the Docker bridges | Allow the bridges to reach `172.17.0.1:8766` |
| The bus watchdog reports DOWN | The page cannot make a round trip through the portal | Look at the step that the message names |
| A second start waits | Another mount holds the lock | Wait, or stop the first mount |

## Limits

- DockTor binds to the loopback address only.
- One action runs at a time.
- DockTor protects the broker and itself from routine actions.
