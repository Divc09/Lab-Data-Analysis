"""Start SmartFitter:  python -m smartfitter [files...] [--browser] [--port N]

Opens a native desktop window (pywebview / WebView2). If that is unavailable it
falls back to a chromeless Microsoft Edge app window, or else the default browser
(the reason is written to startup.log in the settings folder). A second launch
hands its files to the running window instead of starting another copy.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path

from . import core
from .server import Api, serve

LOCK = core.SETTINGS_DIR / "instance.json"


def _starts_light() -> bool:
    """The window is filled with this before the page is drawn, so that it does not flash."""
    theme = core.load_settings().get("theme")
    if theme != "auto":
        return theme == "light"
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as key:
            return bool(winreg.QueryValueEx(key, "AppsUseLightTheme")[0])
    except (ImportError, OSError):
        return True


def _unblock_own_dlls() -> None:
    """Windows marks every file of a downloaded zip as "from the internet", and .NET refuses to load marked DLLs, so the
    window could not open. The person has already allowed the app itself; this clears the mark of the DLLs it ships."""
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    for dll in Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent)).rglob("*.dll"):
        try:
            os.remove(f"{dll}:Zone.Identifier")
        except OSError:
            pass  # not marked, or a read-only folder: SmartFitter.exe.config allows marked files as well


def _need_webview2() -> None:
    """Without WebView2, pywebview would use the Internet Explorer engine, which cannot show this interface."""
    if sys.platform == "win32":
        from webview.platforms import winforms

        if not winforms.is_chromium:
            raise RuntimeError("The Microsoft Edge WebView2 runtime is not installed.")


def _log_failure() -> None:
    try:
        (core.SETTINGS_DIR / "startup.log").write_text(
            f"SmartFitter {core.APP_VERSION}: the app window could not open, so a browser window is used.\n\n{traceback.format_exc()}",
            encoding="utf-8")
    except OSError:
        pass


def _open_in_browser(url: str) -> None:
    edge = _edge()
    if edge:
        profile = Path(tempfile.gettempdir()) / "SmartFitterEdgeProfile"
        subprocess.Popen([edge, f"--app={url}", f"--user-data-dir={profile}", "--window-size=1500,940", "--no-first-run"])
    else:
        webbrowser.open(url)


def _serve_while_open(api: Api, step: float = 1.0) -> None:
    """Keep the server running until the browser window is closed.

    The browser process cannot be waited for: Edge often hands the page to another process and ends at once. The page calls
    the server every 1.5 s while it can be seen, and usually says goodbye when it closes. A hidden page may be silent for long.
    Steps are counted instead of the clock, so that a computer that slept does not look like a closed window.
    """
    seen, quiet = api.page_calls, 0
    while quiet < (5 if api.left else 7200 if api.hidden else 30):
        time.sleep(step)
        seen, quiet = (api.page_calls, 0) if api.page_calls != seen else (seen, quiet + 1)


def _existing_instance() -> int | None:
    try:
        record = json.loads(LOCK.read_text())
        port = int(record["port"])
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/ping",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        if not json.loads(urllib.request.urlopen(request, timeout=0.7).read()).get("ok"):
            return None
        return port
    except Exception:
        return None


def _post(port: int, name: str, payload: dict):
    record = json.loads(LOCK.read_text())
    if int(record["port"]) != port:
        raise ValueError("SmartFitter instance changed; retry the launch.")
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}/api/{name}",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    return json.loads(urllib.request.urlopen(req, timeout=3).read()).get("result")


def _edge() -> str | None:
    for candidate in (
        shutil.which("msedge"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ):
        if candidate and Path(candidate).exists():
            return candidate
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="SmartFitter")
    parser.add_argument("files", nargs="*")
    parser.add_argument("--browser", action="store_true", help="Serve only and open the default browser (development).")
    parser.add_argument("--serve", action="store_true", help="Serve only, do not open any window.")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    files = [str(Path(f).resolve()) for f in args.files if Path(f).exists()]

    if not (args.browser or args.serve):
        port = _existing_instance()
        if port:
            _post(port, "queue_open", {"paths": files})
            if json.loads(LOCK.read_text()).get("browser") and _post(port, "page_is_gone", {}):
                _open_in_browser(f"http://127.0.0.1:{port}/")
            return

    api = Api()
    api.pending_open = files
    server = serve(api, args.port)
    port = server.server_address[1]
    url = f"http://127.0.0.1:{port}/"
    core.SETTINGS_DIR.mkdir(parents=True, exist_ok=True)

    if args.serve or args.browser:
        print(f"SmartFitter serving at {url}", flush=True)
        if args.browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        return

    LOCK.write_text(json.dumps({"port": port, "pid": os.getpid()}))
    try:
        _unblock_own_dlls()
        import webview

        _need_webview2()
        icon = Path(__file__).with_name("static") / "icon.ico"
        api.window = webview.create_window(
            "SmartFitter",
            url,
            width=1500,
            height=940,
            min_size=(720, 520),
            background_color="#D5DEE3" if _starts_light() else "#161D21",
            text_select=True,
        )

        def bind_drop(window):
            # A Python-side listener is what makes pywebview attach real paths to dropped files; the page then asks
            # Api.drop_paths, so dropped files open from where they live instead of as temporary copies.
            try:
                from webview.dom import DOMEventHandler

                def on_drop(event):
                    files = (event.get("dataTransfer") or {}).get("files") or []
                    api.record_drop([f.get("pywebviewFullPath") for f in files])

                def attach():  # DOM listeners live in the page, so re-attach after every (re)load
                    try:
                        window.dom.document.events.drop += DOMEventHandler(
                            on_drop, prevent_default=False, stop_propagation=False
                        )
                    except Exception:
                        pass

                window.events.loaded += attach
                attach()
            except Exception:
                pass  # older pywebview: uploads remain the fallback

        # Windows: WebView2 (edgechromium). macOS/Linux: pywebview's native backend (WebKit / GTK / Qt).
        gui = "edgechromium" if sys.platform == "win32" else None
        webview.start(bind_drop, (api.window,), gui=gui, icon=str(icon) if icon.exists() else None)
    except Exception:  # pywebview missing or WebView2 unavailable: use Edge in app mode
        _log_failure()
        api.window = None
        LOCK.write_text(json.dumps({"port": port, "pid": os.getpid(), "browser": True}))
        _open_in_browser(url)
        _serve_while_open(api)
    finally:
        try:
            if json.loads(LOCK.read_text()).get("pid") == os.getpid():
                LOCK.unlink()
        except Exception:
            pass
        server.shutdown()


if __name__ == "__main__":
    main()
