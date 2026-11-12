# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""apps.sh hands its gathered planes to apps_render.py in FILES, never in the
environment (ROAD-3776). The BareMetal roster is ~254 KB; Linux caps one
environment string at 128 KB (MAX_ARG_STRLEN), so an exported plane made every
exec after it fail "Argument list too long" and the app plane came back empty.

    cd PODS/POD.manager/MANAGER.Docktor/SRC && python3 -m unittest manager.test_apps_planes -v
"""

import errno
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

from .paths import K8_SCRIPTS_DIRECTORY

APPS_SH = os.path.join(K8_SCRIPTS_DIRECTORY, "apps.sh")
RENDERER = os.path.join(K8_SCRIPTS_DIRECTORY, "apps_render.py")
PLANE_BYTES = 254 * 1024


def big_roster(agents=8):
    """A /status payload the size of the real one, padded per agent."""
    pad = "x" * (PLANE_BYTES // agents)
    return json.dumps({"agents": [
        {"id": "agent-%d" % n, "enabled": True, "running": True, "pid": 100 + n,
         "padding": pad} for n in range(agents)]})


@unittest.skipUnless(os.path.isfile(APPS_SH), "no K8/ beside SRC/")
class PlanesTravelInFiles(unittest.TestCase):

    def test_apps_sh_exports_no_plane(self):
        with open(APPS_SH, encoding="utf8") as handle:
            source = handle.read()
        self.assertEqual(re.findall(r"^\s*export\s+APK_PLANE_\w+", source, re.M), [],
                         "an exported APK_PLANE_* rides every exec's environment")
        self.assertIn('APK_PLANE_DIR="$_PLANE_DIR"', source)

    def test_renderer_reads_a_254_kb_plane_from_its_file(self):
        payload = big_roster()
        self.assertGreater(len(payload), 128 * 1024)
        with tempfile.TemporaryDirectory() as plane_dir:
            for name, value in (("APK_PLANE_BAREMETAL_URL", "http://node/status"),
                                ("APK_PLANE_BAREMETAL", payload)):
                with open(os.path.join(plane_dir, name), "w", encoding="utf8") as handle:
                    handle.write(value)
            env = {k: v for k, v in os.environ.items() if not k.startswith("APK_PLANE_")}
            env.update(APK_PLANE_DIR=plane_dir, APK_PLANE_MODE="rows", APK_PLANE_WANT="")
            out = subprocess.run([sys.executable, RENDERER], env=env, check=True,
                                 capture_output=True, text=True).stdout
        rows = [line.split("\t") for line in out.splitlines()]
        self.assertEqual(len(rows), 8)
        self.assertTrue(all(r[0] == "Node-BareMetal" and r[2] == "running" for r in rows))

    @unittest.skipUnless(sys.platform.startswith("linux"), "MAX_ARG_STRLEN is Linux")
    def test_the_environment_could_not_have_carried_it(self):
        env = dict(os.environ, APK_PLANE_BAREMETAL=big_roster())
        with self.assertRaises(OSError) as caught:
            subprocess.run(["true"], env=env, check=False)
        self.assertEqual(caught.exception.errno, errno.E2BIG)


if __name__ == "__main__":
    unittest.main()
