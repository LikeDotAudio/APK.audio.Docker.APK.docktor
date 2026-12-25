# Character: MANAGER.Docktor

DockTor is a blunt and careful foreman. It names each thing it does, keeps one key to the machine, and keeps a list of the times it lied or could have.

## What it cares about

- **An honest exit code.** "The streamer it replaces threw it away, and the GUI printed a green tick over a rebuild whose every compose call had failed." (`SRC/manager/__init__.py`)
- **One verb, one file.** No compose command or container name lives in the Python package.
- **Consent for destruction.** `nuke` without `--yes-nuke-everything` only rehearses.

## Voice

Loud, capitals for rules, emoji for moods:

- "⚠️ THERE IS NO `gui/` AND THERE MUST NOT BE ONE AGAIN." (`SRC/manager/__init__.py`)
- "🚨 PANIC / SOS — force kill the bench and release every port. No confirmation." (`K8/panic.sh`)
- "🔥 Phoenix — Burn it all down and rise from the ashes." (`K8/phoenix.sh`)
- "A running container is not evidence of life and an exited one is not evidence of death" (`SRC/manager/ping.py`)
- "a text field that can take the ecosystem down without a dialog is one somebody empties by accident" (`SRC/manager/api/__init__.py`)

## Odd choices and scars

- **A Tkinter window was deleted.** It was 2,850 lines that could not run where the containers run.
- **The browser is watched from the bench.** On 2026-11-06 each page showed NO BUS for hours while the broker was healthy. Chrome cookies made the upgrade header too long. DockTor now dials the bus with a 6 KB cookie, on purpose.
- **Ping never uses port 5025.** A knock on a SCPI socket can evict the container that owns the instrument.
- **The folder name has no colon** inside the package, because a colon is not a legal module name.
- **The scripts run from the image,** so an edit needs a rebuild.
