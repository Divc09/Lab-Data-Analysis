"""Files that hold no measurement themselves but name the runs that belong together, such as the summary of a power sweep."""

from __future__ import annotations

from pathlib import Path, PureWindowsPath
from typing import Any

import numpy as np

DEEPEST = 7


class NoMeasurement(ValueError):
    """The file can be read, but there is no scan in it. ``content`` keeps what was read."""

    def __init__(self, content: dict[str, Any]):
        names = [k for k in content if not k.startswith("_") and k != "None"]
        shown = ", ".join(names[:6]) + (" and more" if len(names) > 6 else "")
        super().__init__(f"This file holds no measurement{f'. Saved in it: {shown}' if names else ''}.")
        self.content = content


def _texts(value: Any, depth: int = 0):
    if depth > DEEPEST:
        return
    if isinstance(value, str):
        yield value
    elif hasattr(value, "_fieldnames"):
        for name in value._fieldnames:
            yield from _texts(getattr(value, name), depth + 1)
    elif isinstance(value, dict):
        for item in value.values():
            yield from _texts(item, depth + 1)
    elif isinstance(value, np.ndarray) and value.dtype.kind in "OU":
        for item in value.ravel():
            yield from _texts(item if value.dtype.kind == "O" else str(item), depth + 1)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _texts(item, depth + 1)


def runs_named_in(path: str | Path, content: dict[str, Any]) -> list[str]:
    """The .mat files named anywhere in ``content`` that lie beside ``path``, in the order they are named.

    Saved paths belong to the PC that measured, so only the file name counts, looked up in the file's own folder."""
    here = Path(path)
    beside = {p.stem.lower(): p for p in here.parent.glob("*.mat")}
    found: dict[str, None] = {}
    for key, value in content.items():
        if key.startswith("_"):
            continue
        for text in _texts(value):
            name = PureWindowsPath(text.strip()).name.lower().removesuffix(".mat") if 0 < len(text) < 400 else ""
            run = beside.get(name)
            if run is not None and run != here:
                found[str(run)] = None
    return list(found)
