# SPDX-License-Identifier: GPL-3.0-or-later
"""Lays the test set of texts out in the system's WebKitGTK and writes the JSON.

The measurement of docs/adr/0032-same-text-everywhere.md in the engine of the
Linux desktop app: bench/text-layout.html lays every text of
bench/src/text-samples.ts out with the renderer's browser layout, and this
writes what it reports to the file given as the first argument (default
webkitgtk.json), for bench/src/text-compare.ts. Run it without a visible
window, from the repository root:

    env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \\
        python3 tests/e2e/webkitgtk/text_layout_measure.py out/webkitgtk.json

It starts the bench's Vite server on E2E_BENCH_PORT (default 5199) unless
one is running there.
"""

import json
import os
import socket
import subprocess
import sys
import time

# Importing editor_check would otherwise leave a __pycache__ folder here.
sys.dont_write_bytecode = True
import editor_check as base  # noqa: E402

PORT = int(os.environ.get("E2E_BENCH_PORT", "5199"))
OUT = sys.argv[1] if len(sys.argv) > 1 else "webkitgtk.json"
base.PORT = PORT
base.URL = f"http://localhost:{PORT}/text-layout.html"
base.TITLE = "Galatsa text layout"
base.PROBE = """
(() => {
  const r = window.galatsaTextLayout;
  if (r === undefined) return JSON.stringify(null);
  if (r.error) return JSON.stringify({ error: r.error });
  return JSON.stringify({ ...r, engine: r.engine + " WebKitGTK" });
})()
"""


def start_server():
    def open_() -> bool:
        try:
            socket.create_connection(("localhost", PORT), timeout=0.2).close()
            return True
        except OSError:
            return False

    if open_():
        return None
    server = subprocess.Popen(
        ["pnpm", "--filter", "@galatsa/bench", "exec", "vite", "--port", str(PORT), "--strictPort"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 60
    while not open_():
        if time.time() > deadline or server.poll() is not None:
            server.kill()
            raise SystemExit("the bench's server did not start")
        time.sleep(0.2)
    return server


base.start_server = start_server


def scenario():
    report = None
    while report is None:
        yield ("wait", 250)
        report = yield ("probe",)
    assert "error" not in report, report
    assert report["provisional"] == 0, report["provisional"]
    with open(OUT, "w", encoding="utf-8") as out:
        json.dump(report, out)
    print(f"{len(report['cases'])} cases in {report['ms']} ms -> {OUT}", flush=True)


base.scenario = scenario

if __name__ == "__main__":
    sys.exit(base.main())
