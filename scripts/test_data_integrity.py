"""Synthetic regressions for run marks and acquisition validity; no lab data."""
import json
from types import SimpleNamespace

import numpy as np
import pytest
from scipy.io import savemat

from nvfit.io_mat import (
    _extract_complete_iteration_contrast_stats,
    _reduce_new_format_values,
    _snapshot_acquired_cell_count,
    load_experiment_dataset,
)
from smartfitter import core, ext_marks
from smartfitter.run_identity import acquisition_mark_key, path_mark_key


def test_acquisition_identity_is_not_a_basename_or_clock_alone():
    meta = {"base_save_path": r"D:\A\Day\run", "run_started_at": "2026-01-01T02:03:04.123"}
    key = acquisition_mark_key(meta)
    assert key == acquisition_mark_key({**meta, "base_save_path": "d:/a/day/run.mat"})
    assert key != acquisition_mark_key({**meta, "base_save_path": "D:/B/Day/run"})
    assert key != acquisition_mark_key({**meta, "run_started_at": "2026-01-01T02:03:04.124"})
    assert acquisition_mark_key({"run_started_at": meta["run_started_at"]}) is None
    assert acquisition_mark_key({**meta, "base_save_path": "Day/run"}) is None
    assert path_mark_key("D:/A/Day/run__checkpoint2.mat") == path_mark_key(r"d:\a\day\RUN.mat")
    assert path_mark_key("D:/A/Day/run.mat") != path_mark_key("D:/B/Day/run.mat")
    assert path_mark_key("/A/Day/run.mat") != path_mark_key("/a/Day/run.mat")


def test_legacy_marks_migrate_by_saved_path_and_recover_copy_identity(tmp_path, monkeypatch):
    monkeypatch.setattr(core, "SETTINGS_DIR", tmp_path)
    path = tmp_path / "marks.json"
    original = "D:/A/Day/run_checkpoint.mat"
    copy = "E:/B/Day/run.mat"
    unrelated = "D:/C/Day/run.mat"
    key = acquisition_mark_key({"base_save_path": "D:/A/Day/run", "run_started_at": "2026-01-01T02:03:04"})
    old = {"day/run": {"mark": "out", "remark": "keep this", "path": original, "at": 1},
           "lost/run": {"mark": "star", "path": "", "at": 2}}
    path.write_text(json.dumps(old), encoding="utf-8")
    ws = SimpleNamespace(peek=lambda p: {"mark_identity": key} if p == original else {})
    migrated = ext_marks.marks_read(ws)
    assert migrated[key]["remark"] == "keep this"
    assert migrated["legacy:lost/run"]["mark"] == "star"
    assert path.read_text(encoding="utf-8") == json.dumps(old)  # read alone never changes settings
    out = ext_marks.marks_set(ws, [{"key": key, "path": copy, "mark": "star"},
                                  {"key": path_mark_key(unrelated), "path": unrelated, "mark": "out"}])
    assert out[key]["mark"] == "star" and out[key]["remark"] == "keep this"
    assert out[path_mark_key(unrelated)]["mark"] == "out"
    assert ext_marks.marks_read(ws) == out
    out = ext_marks.marks_set(ws, [{"key": key, "path": copy, "mark": "", "remark": ""}])
    assert key not in out and path_mark_key(unrelated) in out


def test_path_only_mark_promotes_without_losing_its_remark(tmp_path, monkeypatch):
    monkeypatch.setattr(core, "SETTINGS_DIR", tmp_path)
    original = "D:/A/Day/run.mat"
    path_key = path_mark_key(original)
    key = acquisition_mark_key({"base_save_path": "D:/A/Day/run", "run_started_at": "2026-01-01T02:03:04"})
    ext_marks.marks_set(None, [{"key": path_key, "path": original, "remark": "important"}])
    out = ext_marks.marks_set(None, [{"key": key, "path": original, "mark": "out"}])
    assert out[key]["remark"] == "important" and path_key not in out


def test_server_resolves_identity_when_browser_has_not_loaded_it(tmp_path, monkeypatch):
    monkeypatch.setattr(core, "SETTINGS_DIR", tmp_path)
    path = "D:/A/Day/run.mat"
    key = acquisition_mark_key({"base_save_path": path, "run_started_at": "2026-01-01T02:03:04"})
    ws = SimpleNamespace(peek=lambda p: {"mark_identity": key})
    result = ext_marks.marks_set(ws, [{"key": path_mark_key(path), "path": path, "mark": "out"}])
    assert key in result and path_mark_key(path) not in result
    with pytest.raises(ValueError, match="different acquisition"):
        ext_marks.marks_set(ws, [{"key": "run:" + "f" * 64, "path": path, "mark": "star"}])
    assert ext_marks.marks_read(ws) == result


def _raw_cells(shape):
    raw = np.empty(shape, dtype=object)
    for i in np.ndindex(shape):
        raw[i] = np.array([100.0, 80.0])
    return raw


def test_successful_retries_and_partial_iterations_share_the_same_mask():
    raw = _raw_cells((3, 3))
    raw[0, 2] = [9999.0, 1.0]  # unacquired padding must not contribute
    data = SimpleNamespace(values=raw, iteration=np.array([2, 2, 1]), failedPoints=np.ones((3, 3)))
    assert _snapshot_acquired_cell_count(data) == 5
    signal, reference, _ = _reduce_new_format_values(data, 3)
    np.testing.assert_array_equal(reference, [100, 100, 100])
    np.testing.assert_array_equal(signal, [80, 80, 80])
    mean, _, _, _, _, _, meta = _extract_complete_iteration_contrast_stats(data, 3)
    assert meta["complete_iteration_indices"] == [1]
    np.testing.assert_allclose(mean, [0.2, 0.2, 0.2])
    data.iteration = np.array([0, 2, np.nan])
    assert _snapshot_acquired_cell_count(data) == 2
    _, reference, _ = _reduce_new_format_values(data, 3)
    assert np.isnan(reference[[0, 2]]).all() and reference[1] == 100
    mean, _, _, _, ref, valid, meta = _extract_complete_iteration_contrast_stats(data, 3)
    assert mean is None and meta["complete_iterations"] == 0
    assert valid.sum() == 2 and np.isnan(ref[0]).all()


@pytest.mark.parametrize("shape", [(2, 3), (2, 3, 2)])
def test_retried_map_loads_and_excludes_unacquired_cells(tmp_path, shape):
    raw = _raw_cells(shape)
    iterations = np.ones((2, 3))
    iterations[1, 2] = 0
    if len(shape) == 3:
        iterations[0, 0] = 2
    retry = np.full(shape, 2)
    x, y = np.arange(3.0), np.arange(2.0)
    def metric(z, label):
        return {"x": x, "y": y, "z": np.full((2, 3), z), "xLabel": "Stage X", "yLabel": "Stage Y", "zLabel": label}
    scan = np.empty(2, dtype=object)
    scan[0] = {"bounds": [0., 1.], "stepSize": 1., "nSteps": 2, "parameter": "stage y"}
    scan[1] = {"bounds": [0., 2.], "stepSize": 1., "nSteps": 3, "parameter": "stage x"}
    path = tmp_path / "map_checkpoint.mat"
    savemat(path, {"Data": {"values": raw, "iteration": iterations, "failedPoints": retry}, "scanInfo": scan,
                   "metadata": {"runStatus": "running", "saveType": "checkpoint"},
                   "analysis": {"dimension": 2, "averageContrast": metric(.2, "Contrast"),
                                "averageSignal": metric(80., "Signal"), "averageReference": metric(100., "Reference")}})
    ds = load_experiment_dataset(path, mode="reference")
    tr = ds.detectors["detector1"]
    assert tr.z2d.shape == (2, 3)
    assert np.isfinite(tr.z2d).sum() == 5 and np.isnan(tr.z2d[1, 2])
    assert tr.metadata["acquired_raw_points"] == int(iterations.sum())
    assert tr.metadata["retried_raw_points"] == int(iterations.sum())
    assert tr.metadata["successful_retry_count"] == int(2 * iterations.sum())
