"""Synthetic tests for comparing recorded parameters; no production files."""
from scipy.io import savemat
from smartfitter.ext_matparams import settings_apart

def test_settings_apart_reports_unknown_and_differences(tmp_path):
    a, b, missing, corrupt = (tmp_path / f"{n}.mat" for n in ("a", "b", "missing", "corrupt"))
    savemat(a, {"params": {"RFFrequency": 2.3, "scanNSteps": 41, "RFAmplitude": 10}})
    savemat(b, {"params": {"RFFrequency": 2.3, "scanNSteps": 101}})
    savemat(missing, {"dummy": 1})
    corrupt.write_bytes(b"not a MATLAB file")
    r = settings_apart(None, [str(a), str(b)], detailed=True)
    assert r["matched"] == 1
    rows = {q["key"]: q for q in r["rows"]}
    assert rows["scanNSteps"]["values"] == [41,101]
    assert rows["RFAmplitude"]["present"] == [True,False]
    assert r["coverage"][0]["known"] == 3
    r = settings_apart(None, [str(a), str(missing), str(corrupt)], detailed=True)
    assert r["matched"] == 0
    assert r["coverage"][1]["state"] == "no comparable saved parameters"
    assert r["coverage"][2]["state"] == "unreadable"
