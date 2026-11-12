# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Full text in LICENSE at the root.
"""Every DockTor event is also an SDK LogLine on System/Log/docktor/{level} (ROAD-3695)."""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
CONTRACTS = os.path.normpath(os.path.join(HERE, *[".."] * 6, "contracts", "python"))
if os.path.isdir(CONTRACTS) and CONTRACTS not in sys.path:
    sys.path.append(CONTRACTS)

from manager import bus  # noqa: E402


class EveryEventIsALogLine(unittest.TestCase):
    def test_the_level_is_the_events_own_word(self):
        self.assertEqual(bus.log_level("RESOURCES_FAILED"), "error")
        self.assertEqual(bus.log_level("WATCHDOG_ERROR"), "error")
        self.assertEqual(bus.log_level("MANAGER_PORT_TAKEN"), "warn")
        self.assertEqual(bus.log_level("SCRIPT_RESULT", {"exit_code": 1}), "warn")
        self.assertEqual(bus.log_level("SCRIPT_RESULT", {"exit_code": 0}), "info")
        self.assertEqual(bus.log_level("RESOURCES"), "debug")
        self.assertEqual(bus.log_level("STACK_REBUILT"), "info")

    def test_the_line_is_a_contract_log_line_naming_what_it_is_about(self):
        try:
            from apkaudio_contracts import report  # noqa: F401
        except ImportError:
            self.skipTest("apkaudio_contracts is not importable here")
        m = bus.log_line("STACK_NEEDS_REBUILD", {"stack": "WEB.OsApi", "why": "image older than source"})
        self.assertEqual(m["topic"], "APK.audio/System/Log/docktor/warn")
        self.assertFalse(m["retain"])
        line = json.loads(m["payload"])
        self.assertEqual((line["source"], line["subject"]), ("docktor", "WEB.OsApi"))
        self.assertIn("image older than source", line["detail"])


if __name__ == "__main__":
    unittest.main()
