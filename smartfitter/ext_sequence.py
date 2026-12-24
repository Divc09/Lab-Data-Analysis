"""The pulse sequence saved with a scan, as it was loaded into the PulseBlaster."""

from __future__ import annotations

from nvfit.pulse_sequence import describe_sequence, read_sequence

from . import core


@core.plain_endpoint
def pulse_sequence(ws, path):
    pulses = read_sequence(ws.parsed(path))
    return core.clean({"pulses": pulses, **describe_sequence(pulses)}) if pulses else {"pulses": []}


ENDPOINTS = {"pulse_sequence": pulse_sequence}
