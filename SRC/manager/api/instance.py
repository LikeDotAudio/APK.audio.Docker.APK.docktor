# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""🔌 api: who is answering — the HTTP API's version and this process's identity.

Part of the api package (api/__init__.py re-exports every name).
"""

import os
import socket


# ---------------------------------------------------------------------------
# WHO IS ANSWERING — a different question from whether anything is.
# network_mode: host puts the containerised manager and a terminal manager on
# the SAME 127.0.0.1:8765, and the compose file binds the checkout at its host
# path on both sides, so `repository_root` is identical by construction. Three
# probes asked only "does /api/health answer" and all three called a container
# healthy while it restart-looped, because a terminal manager answered for it.
# COMPUTED ONCE AT IMPORT: `containerised` is the /.dockerenv test, and the pid
# is the pid owning the socket — resolvable from inside this container only.
# THE HTTP API'S VERSION (2026-10-30 audit, DockTor #7). Served by
# /api/health as `api_version`, and every route answers under /api/v1/… as well
# as /api/… (serve.py), so a client can pin the version it was written for.
# Bump on a removed route or a changed meaning; a new route is not a bump.
API_VERSION = 1

INSTANCE = {
    "pid": os.getpid(),
    "hostname": socket.gethostname(),
    "containerised": os.path.exists("/.dockerenv"),
}
