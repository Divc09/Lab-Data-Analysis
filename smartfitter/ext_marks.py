"""What you think of a run: a star, "leave it out", and a remark. Kept with the app's settings; data files are never touched.

A recorded acquisition identity survives copies and checkpoint/final saves. Older files use their full path family;
never identify two runs merely because their folder and file names happen to match."""

from __future__ import annotations

import json
import re
import threading
import time

from . import core
from .run_identity import path_mark_key

MARKS = ("", "star", "out")
REMARK_MAX = 2000
_LOCK = threading.Lock()


def _path():
    return core.SETTINGS_DIR / "marks.json"


def _identity_from_file(ws, path):
    if ws is not None and path:
        try:
            return ws.peek(path).get("mark_identity")
        except (OSError, ValueError, AttributeError):
            pass  # unavailable source: retain the exact path, no guess
    return None


def _load(ws=None, before_saving: bool = False) -> dict[str, dict]:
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
    # v1 keys were folder/file basenames. Anchor every old mark to its saved
    # full path, and recover the stronger identity only from that actual file.
    # If the path is unavailable, do not guess from another file's basename.
    migrated = {k: v for k, v in data.items() if isinstance(v, dict) and k.startswith(("path:", "run:", "legacy:"))}
    for key, value in data.items():
        if not isinstance(value, dict) or key.startswith(("path:", "run:", "legacy:")):
            continue
        anchor = value.get("path")
        full_key = path_mark_key(anchor) if anchor else "legacy:" + key
        full_key = _identity_from_file(ws, anchor) or full_key
        if full_key in migrated and migrated[full_key] != value:
            # Keep both old records for recovery instead of silently discarding one.
            full_key = "legacy:" + key
        migrated[full_key] = value
    return migrated


@core.plain_endpoint
def marks_read(ws):
    return _load(ws)


@core.plain_endpoint
def marks_set(ws, runs):
    """runs: [{key, path, mark?, remark?}]; what is not named stays as it is. Gives all marks back."""
    with _LOCK:
        data = _load(ws, before_saving=True)
        for run in runs:
            key = str(run["key"])
            path = str(run.get("path") or data.get(key, {}).get("path") or "")
            path_key = path_mark_key(path) if path else None
            # Old open browser tabs may still send a v1 basename key. Do not
            # honor the basename, but use the accompanying exact path.
            if path_key and not key.startswith(("path:", "run:")):
                key = path_key
            if key != path_key and not re.fullmatch(r"run:[0-9a-f]{64}", key):
                raise ValueError("Run mark needs its full path or recorded acquisition identity.")
            # A user's mark can arrive before the folder peek completes. Read
            # the current identity rather than attaching the mark to a copy's
            # path, or to a replaced run whose older identity the client held.
            actual = _identity_from_file(ws, path)
            if actual:
                if key.startswith("run:") and key != actual:
                    raise ValueError("The file now belongs to a different acquisition. Refresh before changing its mark.")
                key = actual
            # A file previously marked before its metadata loaded can now be
            # promoted to its acquisition key. Retain the original remark/star.
            previous = data.get(key)
            if key.startswith("run:") and path_key and path_key in data:
                fallback = data.pop(path_key)
                if previous is None:
                    previous = fallback
                elif previous != fallback:
                    data.setdefault("legacy:" + path_key, fallback)
            now = dict(previous or {})
            if "mark" in run:
                if run["mark"] not in MARKS:
                    raise ValueError(f"Unknown mark: {run['mark']}")
                now["mark"] = run["mark"]
            if "remark" in run:
                now["remark"] = str(run["remark"] or "").strip()[:REMARK_MAX]
            if now.get("mark") or now.get("remark"):
                data[key] = {"mark": now.get("mark", ""), "remark": now.get("remark", ""), "path": path, "at": round(time.time())}
            else:
                data.pop(key, None)
        core.SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
        core.write_own(_path(), json.dumps(data, indent=1, ensure_ascii=False))
        return data


ENDPOINTS = {"marks_read": marks_read, "marks_set": marks_set}
