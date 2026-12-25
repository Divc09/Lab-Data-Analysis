"""Reads files for the run list in helper processes, so that a new folder fills quickly and the window stays free.

A helper is ``python -m smartfitter.reader``: a path per line in, one line of JSON out (the description of the file and
its small picture). It ends when its input closes, so none outlives the app. Everything still works without helpers.
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path

HELPERS = max(1, min(4, (os.cpu_count() or 2) // 3))
WORTH = 12  # so many unread files at once before helpers are started
IDLE_S = 40.0  # they go again after this long without work: each holds about 100 MB


class Readers:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._all: list[subprocess.Popen] = []
        self._free: queue.Queue = queue.Queue()
        self._ready = 0
        self._idle: threading.Timer | None = None

    def start(self) -> None:
        """Returns at once; the helpers join as soon as they have loaded."""
        with self._lock:
            if self._all:
                return
            for _ in range(HELPERS):
                try:
                    self._all.append(subprocess.Popen(
                        [sys.executable, "-m", "smartfitter.reader"], cwd=Path(__file__).resolve().parents[1], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL, text=True, encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)))
                except OSError:
                    break
            helpers = list(self._all)
        for helper in helpers:
            threading.Thread(target=self._join, args=(helper,), daemon=True).start()
        self._rest()

    def _join(self, helper: subprocess.Popen) -> None:
        if helper.stdout.readline().strip() == "ready":
            with self._lock:
                if helper in self._all:
                    self._ready += 1
                    self._free.put(helper)

    def read(self, path: str) -> dict | None:
        """The answer of a helper, or None when there is none to ask: then the caller reads the file itself."""
        while self._ready:
            try:
                helper = self._free.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                helper.stdin.write(json.dumps(path) + "\n")
                helper.stdin.flush()
                answer = json.loads(helper.stdout.readline())
            except (OSError, ValueError):
                self._drop(helper)
                return None
            self._free.put(helper)
            self._rest()
            return answer
        return None

    def _drop(self, helper: subprocess.Popen) -> None:
        with self._lock:
            if helper in self._all:
                self._all.remove(helper)
                self._ready -= 1
        helper.kill()

    def _rest(self) -> None:
        with self._lock:
            if self._idle:
                self._idle.cancel()
            self._idle = threading.Timer(IDLE_S, self.stop)
            self._idle.daemon = True
            self._idle.start()

    def stop(self) -> None:
        with self._lock:
            helpers, self._all, self._ready, self._free = self._all, [], 0, queue.Queue()
        for helper in helpers:
            try:
                helper.stdin.close()
            except OSError:
                helper.kill()


def main() -> None:
    from . import core, ext_preview

    ws, out = core.Workspace(), sys.stdout
    out.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    print("ready", file=out, flush=True)
    for line in sys.stdin:
        path = json.loads(line)
        try:
            info = ws.read_info(Path(path))
            try:
                picture = ext_preview.picture(ws, path)
            except Exception:
                picture = {"kind": "none"}
            answer = {"info": info, "picture": picture}
        except Exception as exc:  # the app reads it again itself and says what is wrong
            answer = {"error": str(exc)}
        print(json.dumps(core.clean(answer)), file=out, flush=True)


if __name__ == "__main__":
    main()
