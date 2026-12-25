"""What you think of a run: a star, "leave it out", and a remark. Kept with the app's settings; data files are never touched.

A run is known by "<folder name>/<file name>" in lower case, without the checkpoint ending: that stays the same on every
drive a folder is copied to, and when the finished file takes the place of its checkpoint."""

from __future__ import annotations

import json
import threading
import time

from . import core

MARKS = ("", "star", "out")
REMARK_MAX = 2000
_LOCK = threading.Lock()


def _path():
    return core.SETTINGS_DIR / "marks.json"


def _load(before_saving: bool = False) -> dict[str, dict]:
    path = _path()
    try:
        data = json.loads(core.patiently(lambda: path.read_text(encoding="utf-8")))
        if not isinstance(data, dict):
            raise ValueError("not a table of runs")
    except FileNotFoundError:
        return {}
    except OSError:
        if before_saving:
            raise  # saving now would drop every mark because the file was held for a moment
        return {}
    except ValueError:  # damaged: start fresh, but keep what was there
        if before_saving:
            core.patiently(lambda: path.replace(path.with_name("marks.damaged.json")))
        return {}
    return {k: v for k, v in data.items() if isinstance(v, dict)}


@core.plain_endpoint
def marks_read(ws):
    return _load()


@core.plain_endpoint
def marks_set(ws, runs):
    """runs: [{key, path, mark?, remark?}]; what is not named stays as it is. Gives all marks back."""
    with _LOCK:
        data = _load(before_saving=True)
        for run in runs:
            key, now = str(run["key"]).lower(), dict(data.get(str(run["key"]).lower(), {}))
            if "mark" in run:
                if run["mark"] not in MARKS:
                    raise ValueError(f"Unknown mark: {run['mark']}")
                now["mark"] = run["mark"]
            if "remark" in run:
                now["remark"] = str(run["remark"] or "").strip()[:REMARK_MAX]
            if now.get("mark") or now.get("remark"):
                data[key] = {"mark": now.get("mark", ""), "remark": now.get("remark", ""), "path": str(run.get("path") or now.get("path") or ""), "at": round(time.time())}
            else:
                data.pop(key, None)
        core.SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
        core.write_own(_path(), json.dumps(data, indent=1, ensure_ascii=False))
        return data


ENDPOINTS = {"marks_read": marks_read, "marks_set": marks_set}
