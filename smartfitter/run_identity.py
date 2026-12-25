"""Identity of an acquisition, as opposed to a file or a fitted series."""

from datetime import datetime
import hashlib
import json
import re


def path_mark_key(path: str) -> str:
    """Use the full path, grouping checkpoints with their final file."""
    s = str(path).replace("\\", "/")
    s = re.sub(r"\.mat$", "", s, flags=re.I)
    s = re.sub(r"__?checkpoint\d*$", "", s, flags=re.I)
    if re.match(r"^[A-Za-z]:/|^//", s):
        s = s.lower()
    return "path:" + s


def acquisition_mark_key(meta: dict) -> str | None:
    """Copies share the acquisition's original save path and recorded start.

    A timestamp alone is not a run ID. Without both fields, use the actual
    file's full path instead of guessing from a basename or file mtime.
    """
    original, started = meta.get("base_save_path"), meta.get("run_started_at")
    if not isinstance(original, str) or not isinstance(started, str):
        return None
    if not re.match(r"^[A-Za-z]:[\\/]|^[\\/]{2}|^/", original):
        return None
    try:
        start = datetime.fromisoformat(started).isoformat()
    except ValueError:
        return None
    encoded = json.dumps([path_mark_key(original), start], ensure_ascii=False).encode("utf-8")
    return "run:" + hashlib.sha256(encoded).hexdigest()
