# SmartFitter GUI review improvements (2026-12-25)

These changes follow an actual isolated-browser review of 8f92362 using copies of the existing TestData files and synthetic acquisition data. They improve the presentation and workflow; they do not change the acquisition code, run identity, fitted data, or experiment controls.

## What changed

1. **Trend export:** Copy, Save as CSV and the toolbar's Export trend use precisely the points counted in the displayed mean/trend. They are disabled or refused when none are included. **Save audit CSV** enumerates all comparison analyses, including excluded, hidden and unavailable/unplottable runs; it records the original path, analysis ID, detector, observable, fit status, inclusion and exclusion reason. Excluded points can still be viewed as hollow points in the plot. Existing manual selection and checkpoint/failed-fit rules are unchanged.
2. **Differs:** reports actual raw and processed coordinate count, x range, full-grid comparison, finite measured coverage, detector/observable and processing configuration. This is separate from the saved acquisition-parameter comparison. Unknown, absent, unreadable or over-limit parameter records are identified as unavailable, never as equal. Comparable bounded nested saved values retain their values and shapes; opaque/large fields are unavailable rather than summarized as if equivalent. Agreement is limited to the recorded fields compared, not proof of identical acquisition conditions.
3. **Spot quality:** candidate generation and fitting are unchanged. Default adjustable screening is successful convergence, SNR >= 5, R² >= 0.90, finite center and nonnegative centroid uncertainties, positive widths and finite angle, and no fitter warning. These are conservative UI screening defaults (R² 0.90 was already highlighted as caution), **not a scientific criterion for identifying an NV or validating the physical model**. Flagged candidates remain stored. Toggle Show flagged candidates to inspect them and their reasons; accepted/flagged/manually hidden counts are separate. The same screening label, reasons and thresholds accompany exported spot rows. Automatic detector offset matching uses accepted fits.
4. **Acquisition summary:** map finite displayed cells versus grid size and missing/invalid cells, and 1D finite plotted values versus the processed coordinate grid are shown separately from raw acquired cells (which include repeated iterations), number of retried raw points and retries on acquired points. Known checkpoint/stopped/partial iteration and iteration progress are visible in the result and Info. Absent counters are unavailable, not zero. These are coverage and recorded retry indicators, not proof of an accurate physical measurement.
5. **Run labels:** collisions are disambiguated by distinguishing folder suffix, recorded/file time, checkpoint, file name or full path. This is presentation only; neither saved acquisition identity nor marks change.
6. **Focus map:** a Focus map / Restore layout control, Ctrl+. and Escape expand the map temporarily without overwriting saved panel arrangement. Compact height (<620 px) collapses secondary pictures by default; their control restores them temporarily. The native pixel geometry and map axes remain unchanged.

## Verification

Synthetic Python and Node tests:
```text
python -m pytest scripts/test_data_integrity.py scripts/test_gui_review.py -q -p no:cacheprovider
node --test scripts/test_data_integrity.mjs scripts/test_gui_review.mjs scripts/test_spot_acquisition_quality.mjs scripts/test_gui_labels_focus.mjs
```

Optional actual-browser smoke with Playwright installed and a reference fixture directory (the MAT data are not in this commit):
```text
python scripts/gui_review_smoke.py --fixtures <TestData> --chrome <Chrome executable>
```

The smoke uses temporary settings, a private local server, blocked external browser requests, copied files, synthetic partial-acquisition data and an injected save-dialog destination. It exercises real frontend controls and backend rendering/export, not just API stubs.

Observed in the review:
- 41- and 101-sample Rabi scans show different actual grids and unavailable saved parameters; the old false "same settings" claim is gone.
- Default trend export contains two counted rows; after excluding both, global/default trend export controls are disabled. Audit export contains both marked-out rows with reasons; restoring one produces precisely one counted row.
- Two legacy files with the same name in folders A and B are distinguished; excluding A leaves B unmarked.
- Synthetic 3 x 2 checkpoint: 5 finite cells, 6 acquired raw cells including repeats, 6 retried raw points and 12 successful retries. Padding value 9999 never leaks into the displayed reference peak of 100.
- Large 101 x 101 map: all 8 old poorly fitted candidates are flagged, 0 accepted by the default screen. Show flagged reveals them with quality reasons and orange overlays rather than pretending they are accepted.
- At 800 x 560, compact mode removes the secondary plots and Focus expands the available Plotly area from approximately 520 x 326 to 687 x 360; Escape restores the layout.
- A corrupt MAT produces a readable retryable error; later valid files still load.

Final validation: 19 Node regression tests, 16 focused Python tests (including the previous settings endpoint, comparison export and settings tests), and the integrated actual Chromium smoke passed. The legacy settings-apart response is retained for existing callers; the GUI explicitly requests the detailed availability report.

No original experimental data or production SmartFitter preferences were modified. Browser requests stayed local; all isolated test instances were stopped. These checks do not establish scientific accuracy, instrument behavior, native WebView2 interaction, or a complete test of every specialized view. Restart the application to load the updated frontend/backend. No new release has been made.
