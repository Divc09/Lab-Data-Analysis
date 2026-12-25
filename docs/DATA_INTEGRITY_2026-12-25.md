# SmartFitter 3.0 data-integrity fixes (2026-12-25)

## Results and behaviour

- **Run identity.** Previously a run's mark used only the last folder name and file basename, so unrelated runs could share an exclusion or remark. The app now uses a recorded acquisition identity derived from `metadata.baseSavePath` and `metadata.runStartTime`, so copies and checkpoint/final files with the same original acquisition match. If either field is absent, the full path (with only the checkpoint suffix removed) is the fallback. Paths on Windows are case-insensitive; distinct case-sensitive paths on other platforms stay distinct. The recorded start uses its full saved precision, not a rounded second or the file's modified time.
- **Existing marks.** Older entries are migrated using their saved full path and the recorded identity if that file is readable. Reading the marks does not change the settings file; migration is saved with the next mark edit. Missing or ambiguous records are retained rather than assigned to an unrelated run. A previously overwritten collision cannot be recovered; a historical file that cannot supply the two acquisition fields cannot safely share marks across independent paths. For a known new acquisition replacing a path, the previous acquisition's mark will not be applied. The `.mat` files are never changed.
- **Exclusions.** Compare's shared fit requires at least two included runs, and no fallback silently restores left-out runs. Trends also respect the persistent exclusion, including when a stale manual selection contains that run. The run menu can explicitly count it again. Individual fits/plots remain available for inspecting excluded runs. Checkpoint deduplication now uses the same recording identity (or full path fallback).
- **Acquired cells and retries.** A positive `Data.failedPoints` value counts retries *before a successful collection*, not missing/failed data. Acquired-cell counting, raw mean reduction and complete-iteration statistics now use the same progress-aware finite-cell mask. Explicit zero/nonfinite progress and trailing padded iterations do not count. Retried points remain valid and are reported separately (`retried_raw_points`, `successful_retry_count`) when the retry array aligns with the raw cells. Multidimensional raw arrays with a final iteration dimension are supported for acquired-cell counts, and stored map averages with matching raw geometry mask unacquired cells. No change to the acquisition code or experiment settings.

## Regression tests

Run the synthetic tests in an installed development environment from the repository root:

```text
python -m pytest scripts/test_data_integrity.py -q -p no:cacheprovider
node --test scripts/test_data_integrity.mjs
```

The tests use no real data, private settings, or laboratory instruments. They cover old marks and copied-run identity, successful retry counts, zeros or incomplete iterations, partially acquired maps and repeated map iterations, and the all-excluded shared-fit/trend cases.

The targeted existing local loader, time trace, map and Compare tests were run separately: 54 Python passes (3 unavailable fixture skips) and 71 JavaScript passes in the combined focused lanes, including the new synthetic tests. In a read-only comparison of 124 existing local MAT fixtures, every detector's plot/iteration arrays and detector availability or reported errors were the same before and after this change. Four fixture records changed only in acquisition-count metadata: two retried dual-detector scans gained 29 and 5 correctly counted cells per detector, and two old maps gained the previously absent count of 256 acquired cells. Three readable checkpoint/final pairs had matching recorded acquisition identities; one other final file was unreadable in both versions because the acquisition recorded an instrument error. No private fixtures are included in this commit.

These tests do not establish instrument or scientific validation of data acquired at a bench. There was no live instrument or GUI interaction. Restart SmartFitter to load the new backend and frontend; the library description cache will lazily rebuild to include the new identity field.
