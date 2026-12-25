"""How SmartFitter is set up, as one file: to keep it safe, or to have another computer look and work the same."""

from __future__ import annotations

import json
from pathlib import Path

from . import core

FORMAT = "smartfitter-settings"
# Only how the app looks and draws. Folders, recent files and the size of the window belong to one computer.
KEPT = ("ui", "theme", "library_nav", "auto_refit", "plot_style", "plot_layers", "style_templates", "fit_presets", "colormap",
        "pixel_geometry", "swap_2d_axes", "detector_labels")
KINDS = {"theme": str, "colormap": str, "pixel_geometry": str, "swap_2d_axes": bool, "auto_refit": bool}


@core.plain_endpoint
def settings_export(ws, path):
    target = Path(path if str(path).lower().endswith(".json") else f"{path}.json")
    now = core.load_settings()
    doc = {"format": FORMAT, "settings": {k: now[k] for k in KEPT if k in now}}
    core.write_file(target, json.dumps(core.clean(doc), indent=2, ensure_ascii=False))
    return str(target)


@core.plain_endpoint
def settings_import(ws, path):
    try:
        doc = json.loads(Path(path).read_text(encoding="utf-8"))
    except ValueError as exc:
        raise ValueError(f"{Path(path).name} is not a settings file.") from exc
    if not isinstance(doc, dict) or doc.get("format") != FORMAT or not isinstance(doc.get("settings"), dict):
        raise ValueError(f"{Path(path).name} is not a SmartFitter settings file.")
    patch = {k: v for k, v in doc["settings"].items() if k in KEPT and isinstance(v, KINDS.get(k, dict))}
    return core.save_settings(patch)


ENDPOINTS = {"settings_export": settings_export, "settings_import": settings_import}
