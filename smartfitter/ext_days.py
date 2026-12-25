"""On which days was measured: the runs of the folders in use and of their neighbours, counted by day. Opens no file."""

from __future__ import annotations

import os
import re
from datetime import datetime
from pathlib import Path

from . import core

FOLDERS_MAX = 150
FULL = re.compile(r"(?:^|\D)(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})(?!\d)")
SHORT = re.compile(r"^(\d{2})(\d{2})_(\d{2})(\d{2})(?!\d)")
CHECKPOINT = re.compile(r"__?checkpoint\d*$", re.IGNORECASE)


def day_of(name: str, st: os.stat_result, started: float | None) -> str:
    """Recorded start, else the time in the file name, else the time it was saved (the order the page uses too)."""
    saved = datetime.fromtimestamp(st.st_mtime)
    if started:
        return datetime.fromtimestamp(started).date().isoformat()
    full, short = FULL.search(name), SHORT.match(name)
    try:
        if full:
            return datetime(*map(int, full.groups())).date().isoformat()
        if short:
            return datetime(saved.year, *map(int, short.groups())).date().isoformat()
    except ValueError:
        pass
    return saved.date().isoformat()


def neighbours(folder: Path) -> list[Path]:
    """The folder and those beside it: experiments mostly stand next to each other. Not in a home folder or on a drive."""
    parent, home = folder.parent, Path.home()
    if len(parent.parts) < 4 or parent in (home, *home.parents) or parent.parent == home:
        return [folder]
    try:
        beside = [Path(e.path) for e in os.scandir(parent) if e.is_dir() and not e.name.startswith((".", "__"))]
    except OSError:
        beside = []
    return [folder, *beside]


@core.plain_endpoint
def measuring_days(ws, folders):
    """[{day, n, folders: [{path, name, n}]}], oldest day first; a checkpoint whose finished run is there does not count."""
    wanted: dict[str, Path] = {}
    for folder in folders[:12]:
        for p in neighbours(Path(folder)):
            wanted.setdefault(os.path.normcase(str(p)), p)
    days: dict[str, dict[str, int]] = {}
    names: dict[str, str] = {}
    for folder in list(wanted.values())[:FOLDERS_MAX]:
        try:
            found = [e for e in os.scandir(folder) if e.is_file() and e.name.lower().endswith(".mat")]
        except OSError:
            continue
        stems = {e.name[:-4].lower() for e in found}
        for e in found:
            stem = e.name[:-4]
            if CHECKPOINT.search(stem) and CHECKPOINT.sub("", stem).lower() in stems:
                continue
            try:
                st = e.stat()
            except OSError:
                continue
            here = days.setdefault(day_of(e.name, st, ws.known_start(e.path, st)), {})
            here[str(folder)] = here.get(str(folder), 0) + 1
            names[str(folder)] = folder.name
    return [{"day": day, "n": sum(at.values()), "folders": [{"path": p, "name": names[p], "n": n} for p, n in sorted(at.items(), key=lambda q: -q[1])]} for day, at in sorted(days.items())]


ENDPOINTS = {"measuring_days": measuring_days}
