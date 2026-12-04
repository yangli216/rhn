import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "cleanup-runtime-jars.sh"


class CleanupRuntimeJarsTest(unittest.TestCase):
    def test_removes_only_old_unused_runtime_jars(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            old = root / "rhn-application-old.jar"
            current = root / "rhn-application-current.jar"
            active = root / "rhn-application-active.jar"
            recent = root / "rhn-application-recent.jar"
            unrelated = root / "other.jar"
            for path in (old, current, active, recent, unrelated):
                path.write_text("test")
            past = time.time() - 3 * 24 * 60 * 60
            for path in (old, current, active, unrelated):
                os.utime(path, (past, past))

            holder = subprocess.Popen(
                [sys.executable, "-c", "import sys,time; f=open(sys.argv[1]); print('ready', flush=True); time.sleep(30)", str(active)],
                stdout=subprocess.PIPE,
                text=True,
            )
            try:
                self.assertEqual(holder.stdout.readline().strip(), "ready")
                subprocess.run(["bash", str(SCRIPT), str(root), str(current)], check=True)
                self.assertFalse(old.exists())
                for path in (current, active, recent, unrelated):
                    self.assertTrue(path.exists(), path)
            finally:
                holder.terminate()
                holder.wait()
                holder.stdout.close()


if __name__ == "__main__":
    unittest.main()
