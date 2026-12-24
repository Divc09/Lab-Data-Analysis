"""The 488 light each scan's place had received before it, summed over the files of its folder."""

from __future__ import annotations

import os
import re
from pathlib import Path

from nvfit.light_dose import light_before

from . import core

LIT_MAP = re.compile(r"\b488 on\b", re.IGNORECASE)  # maps do not record the 488; only their notes say so


def folder_light(ws, folder: str) -> dict[str, dict]:
    """light_before for every .mat file of one folder; one folder holds one sample."""
    paths = [e.path for e in os.scandir(folder) if e.is_file() and e.name.lower().endswith(".mat") and not core.RUN_LOG_RE.match(e.name)]
    files = []
    for info in ws.peek_many(paths):
        flat = info.get("dim") in ("scan1d", "scan2d")
        files.append({"path": info["path"], "started": info.get("started"), "stage": info.get("stage"), "light": info.get("light"),
                      "map": flat, "lit_map": flat and bool(LIT_MAP.search(info.get("notes") or ""))})
    return light_before(files)


@core.plain_endpoint
def light_dose(ws, paths):
    """{path: what light_before says of it}; files without a recorded place are left out."""
    folders: dict[str, dict] = {}
    out = {}
    for path in paths:
        if path.startswith("combined:"):
            continue
        folder = str(Path(path).parent)
        if folder not in folders:
            folders[folder] = {os.path.normcase(p): v for p, v in folder_light(ws, folder).items()}
        found = folders[folder].get(os.path.normcase(str(Path(path))))
        if found:
            out[path] = found
    return core.clean(out)


ENDPOINTS = {"light_dose": light_dose}
