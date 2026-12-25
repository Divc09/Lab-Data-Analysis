"""Exercise SmartFitter in an isolated Chromium browser (optional Playwright dependency).

Usage: python scripts/gui_review_smoke.py --fixtures <directory of reference MATs>
       [--chrome <Chrome executable>] [--screenshots <output directory>]

The fixtures (1740_RoughRabi, 1800_FineRabi, 2018_LargeXYScanFind) are copied,
not modified. The server, marks/settings, export destinations and generated
checkpoint/corrupt data are temporary; external browser requests are blocked.
The save dialog alone is substituted with an isolated destination, while the
actual frontend action and server write execute normally.
"""
from __future__ import annotations

import argparse
import csv
import os
import re
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def synthetic_map(path):
    import numpy as np
    from scipy.io import savemat

    values = np.empty((2, 3, 2), dtype=object)
    for i in np.ndindex(values.shape):
        values[i] = np.array([100., 80.])
    values[1, 2, 0] = np.array([9999., 1.])  # unacquired padding
    iterations = np.ones((2, 3))
    iterations[1, 2], iterations[0, 0] = 0, 2
    retry = np.full(values.shape, 2)
    x, y = np.arange(3.), np.arange(2.)

    def metric(z, label):
        return {"x": x, "y": y, "z": np.full((2, 3), z),
                "xLabel": "Stage X", "yLabel": "Stage Y", "zLabel": label}

    scan = np.empty(2, dtype=object)
    scan[0] = {"bounds": [0., 1.], "stepSize": 1., "nSteps": 2, "parameter": "stage y"}
    scan[1] = {"bounds": [0., 2.], "stepSize": 1., "nSteps": 3, "parameter": "stage x"}
    savemat(path, {"Data": {"values": values, "iteration": iterations, "failedPoints": retry},
                   "scanInfo": scan, "metadata": {"runStatus": "running", "saveType": "checkpoint"},
                   "analysis": {"dimension": 2, "averageContrast": metric(.2, "Contrast"),
                                "averageSignal": metric(80., "Signal"),
                                "averageReference": metric(100., "Reference")}})


def smoke(args, work):
    # Must precede smartfitter's import, which resolves the settings directory.
    os.environ["APPDATA"] = str(work / "appdata")
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    from playwright.sync_api import sync_playwright, expect
    from smartfitter.server import Api, serve

    inputs = []
    for n in ("1740_RoughRabi.mat", "1800_FineRabi.mat", "2018_LargeXYScanFind.mat"):
        inputs.append(work / n)
        shutil.copy2(args.fixtures / n, inputs[-1])
    for d, src in zip(("A", "B"), inputs):
        (work / d).mkdir()
        shutil.copy2(src, work / d / "same.mat")
    corrupt = work / "corrupt.mat"
    corrupt.write_text("not a MAT file")
    checkpoint = work / "map_checkpoint.mat"
    synthetic_map(checkpoint)
    api = Api()
    api.pending_open = list(map(str, (inputs[0], inputs[1])))
    server = serve(api, 0)  # serve() starts its own worker

    def snap(page, name):
        if args.screenshots:
            args.screenshots.mkdir(parents=True, exist_ok=True)
            page.mouse.move(1000, 40)
            page.screenshot(path=str(args.screenshots / (name + ".png")))

    try:
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=args.chrome, headless=True,
                                  args=["--disable-background-networking", "--disable-gpu",
                                        "--renderer-process-limit=2"])
            c = b.new_context(viewport={"width": 1440, "height": 940})
            c.route("**/*", lambda r: r.continue_() if r.request.url.startswith(
                ("http://127.0.0.1:", "blob:", "data:")) else r.abort())
            page = c.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"http://127.0.0.1:{server.server_port}/")
            page.wait_for_selector(".top-logo")

            def button(name):
                return page.get_by_role("button", name=name, exact=True).first

            def text(name):
                return page.get_by_text(name, exact=True).first

            def run(path):
                return page.locator(f'div.run[data-path$="{path}"]')

            def export(name, label):
                dest = work / name
                page.route("**/api/dialog", lambda r: r.fulfill(json={"ok": True, "result": str(dest)}))
                with page.expect_response(lambda r: r.url.endswith("/api/write_text")):
                    button(label).click()
                return list(csv.DictReader(dest.open(encoding="utf-8", newline="")))

            # Existing-instance handoff is the supported open mechanism for the
            # native GUI; here we use the same queue without altering a real instance.
            run("1800_FineRabi.mat").wait_for()
            run("1800_FineRabi.mat").click()
            page.keyboard.press("Control+f")
            expect(text("Rabi frequency")).to_be_visible(timeout=20000)
            button("Compare").click()
            button("Add the other open Rabi run").click()
            button("Fit the other 1").click()
            expect(text("Spread between runs")).to_be_visible(timeout=20000)
            text("Differs").click()
            expect(page.get_by_text("Recorded settings unavailable", exact=True)).to_be_visible(timeout=15000)
            body = page.locator("body").inner_text()
            assert "41 / 41" in body and "101 / 101" in body and "Different grid" in body
            snap(page, "compare-metadata")
            text("Values").click()
            rows = export("counted.csv", "Save as CSV")
            assert len(rows) == 2 and all(q["Included"] == "yes" for q in rows)
            text("One fit").click()
            button("Fit 2 runs together").click()
            expect(text("Sharing fits")).to_be_visible(timeout=20000)
            for n in ("1800_FineRabi.mat", "1740_RoughRabi.mat"):
                run(n).click(button="right")
                text("Leave it out").click()
            expect(text("No runs included")).to_be_visible()
            expect(button("Fit runs together")).to_be_disabled()
            expect(button("Export trend")).to_be_disabled()
            text("Values").click()
            expect(button("Save as CSV")).to_be_disabled()
            rows = export("audit.csv", "Save audit CSV")
            assert len(rows) == 2 and all(q["Included"] == "no" and
                                         q["Exclusion reason"] == "Left out by hand" for q in rows)
            snap(page, "audit-excluded")
            run("1800_FineRabi.mat").click(button="right")
            text("Count it again").click()
            rows = export("one.csv", "Save as CSV")
            assert len(rows) == 1 and rows[0]["Included"] == "yes"
            print("PASS compare metadata and export", flush=True)

            button("Analyze").click()
            api.pending_open = list(map(str, (work / "A" / "same.mat", corrupt,
                                              work / "B" / "same.mat", checkpoint)))
            expect(page.get_by_text("Mat file appears to be truncated", exact=True)).to_be_visible(timeout=20000)
            expect(page.get_by_text("Finite map pixels: 5/6", exact=False)).to_be_visible(timeout=20000)
            expect(page.get_by_text("6 raw points required retries", exact=False)).to_be_visible()
            labels = page.locator(".run").evaluate_all("(els)=>els.map(e=>({path:e.dataset.path,text:e.innerText}))")
            a = next(row for row in labels if row["path"].endswith("A\\same.mat"))
            b_row = next(row for row in labels if row["path"].endswith("B\\same.mat"))
            assert a["text"] != b_row["text"]
            page.locator(".run").nth(labels.index(a)).click(button="right")
            text("Leave it out").click()
            expect(page.locator(".run").nth(labels.index(a))).to_have_class(re.compile("left-out"))
            expect(page.locator(".run").nth(labels.index(b_row))).not_to_have_class(re.compile("left-out"))
            snap(page, "checkpoint-map")
            print("PASS checkpoint acquisition, corrupt input and aliases", flush=True)

            api.pending_open = [str(inputs[2])]
            expect(text("Map · Large find")).to_be_visible(timeout=20000)
            run("2018_LargeXYScanFind.mat").click()
            button("Find spots").click()
            expect(page.get_by_text("of 8 candidates", exact=False).first).to_be_visible(timeout=20000)
            expect(page.get_by_text("8 flagged", exact=False).first).to_be_visible()
            page.get_by_role("switch", name="Show flagged candidates").click()
            expect(text("8 shown")).to_be_visible()
            snap(page, "spot-quality")
            page.set_viewport_size({"width": 800, "height": 560})
            page.wait_for_timeout(350)

            def plot_area():
                return page.locator(".js-plotly-plot").first.evaluate("(e)=>e._fullLayout._size.h")

            before = plot_area()
            button("Focus map").click()
            expect(button("Restore layout")).to_be_visible()
            page.wait_for_timeout(350)
            assert plot_area() > before
            snap(page, "focused-map")
            page.keyboard.press("Escape")
            expect(button("Focus map")).to_be_visible()
            assert not errors, errors
            print("PASS: counted/audit export, recorded metadata/grid, global exclusion, "
                  "same-name labels/marks, corrupt input, retry map, quality screen, map focus")
            b.close()
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixtures", type=Path, required=True)
    parser.add_argument("--chrome")
    parser.add_argument("--screenshots", type=Path)
    with tempfile.TemporaryDirectory(prefix="smartfitter-review-") as temp:
        smoke(parser.parse_args(), Path(temp))
