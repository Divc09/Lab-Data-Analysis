"""Writing results so that a failure never damages a file that was already there."""

from __future__ import annotations

import os
import shutil
import time
import uuid
from pathlib import Path


class FileInUse(OSError):
    """A target exists but another program holds it (Excel locks an open CSV on Windows)."""


def _check_writable(target: Path) -> None:
    if not target.exists():
        return
    if target.is_dir():
        raise IsADirectoryError(f"{target} is a folder; choose another name.")
    try:
        with target.open("r+b"):
            pass
    except PermissionError as exc:
        raise FileInUse(
            f"{target.name} cannot be replaced: it is open in another program (such as Excel) or read-only. "
            "Close it and save again. Nothing was changed."
        ) from exc


def _temporary(target: Path) -> Path:
    return target.with_name(f"{target.name}.{uuid.uuid4().hex[:8]}.tmp")


def publish(staged: list[Path], folder: Path) -> list[Path]:
    """Move finished files into ``folder``, replacing old versions. Checks every target before touching any."""
    folder.mkdir(parents=True, exist_ok=True)
    targets = [folder / path.name for path in staged]
    for target in targets:
        _check_writable(target)
    copies: list[Path] = []
    try:
        for source, target in zip(staged, targets):  # the slow part, and where a full disk shows
            copies.append(_temporary(target))
            shutil.copyfile(source, copies[-1])
        for copy, target in zip(copies, targets):
            os.replace(copy, target)
    finally:
        for copy in copies:
            copy.unlink(missing_ok=True)
    return targets


def write_file(path: str | Path, data: bytes | str) -> Path:
    """Write one whole file, or leave the old one as it was."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    _check_writable(target)
    temporary = _temporary(target)
    try:
        if isinstance(data, str):
            temporary.write_text(data, encoding="utf-8")
        else:
            temporary.write_bytes(data)
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return target


def patiently(do, seconds: float = 1.0):
    """Do it again for a moment while Windows says another program has the file: a second SmartFitter window, or a sync."""
    until = time.monotonic() + seconds
    while True:
        try:
            return do()
        except OSError as exc:
            if not isinstance(exc, (PermissionError, FileInUse)):
                raise
        if time.monotonic() >= until:
            return do()
        time.sleep(0.02)


def write_own(path: Path, text: str) -> None:
    """The app's own small files (settings, kept pictures), which two open windows may write at the same time."""
    patiently(lambda: write_file(path, text))
