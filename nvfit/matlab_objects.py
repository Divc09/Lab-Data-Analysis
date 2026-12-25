"""Read MATLAB datetime, duration and string objects from .mat files without MATLAB.

A .mat variable of these classes holds only an object number; the values sit in a hidden "subsystem" block shared by
the whole file (``__function_workspace__`` in v5-v7 files, ``#subsystem#/MCOS`` in v7.3 ones). MathWorks does not
document that block, so anything that does not match the layout below decodes to ``UNREADABLE``, never to a guess.

* datetime -> ``datetime.datetime``, cut to the microsecond as MATLAB prints it. MATLAB stores milliseconds since 1970
  as a double-double. With no time zone (``datetime('now')``) that is the clock on the PC which saved it, returned
  naive; with one, aware.
* duration -> ``datetime.timedelta``; string -> ``str``. NaT, NaN and <missing> -> None.
* One value comes back bare; more as an object array, squeezed as both .mat readers squeeze numbers.
"""
from __future__ import annotations

import cmath
import datetime as _dt
from functools import lru_cache
from io import BytesIO
import math
import struct
from typing import Any, Callable
from zoneinfo import ZoneInfo

import numpy as np
from scipy.io import loadmat
from scipy.io.matlab import MatlabOpaque, mat_struct

CLASSES = ("datetime", "duration", "string")
_VALUES = ("data", "tz", "millis", "any")  # the properties used here; the display format is not
_NUMBERS = {1: "<i1", 2: "<u1", 3: "<i2", 4: "<u2", 5: "<i4", 6: "<u4", 7: "<f4", 9: "<f8", 12: "<i8", 13: "<u8"}
_ARRAYS = {6: "<f8", 9: "<u1", 15: "<u8"}  # MATLAB class numbers: double, uint8, uint64
UNREADABLE = type("Unreadable", (), {"__repr__": lambda self: "UNREADABLE", "__bool__": lambda self: False})()
_EPOCH = _dt.datetime(1970, 1, 1)
# The head of one complex double, as every single datetime is saved: flags, 1 x 1, no name, then 8 bytes of the real part.
_ONE_TIME = struct.pack("<12I", 6, 8, 0x0806, 0, 5, 8, 1, 1, 1, 0, 9, 8)
_MAGIC = 0xDD000000


class ObjectStore:
    """The objects of one .mat file. ``cells`` lists the subsystem's cells; ``cell(i)`` returns one as an array."""

    def __init__(self, count: int, cell: Callable[[int], Any]) -> None:
        self._count, self._cell = count, cell
        meta = np.asarray(cell(0), np.uint8).tobytes(order="F")
        head = np.frombuffer(meta, "<u4", 8)
        if not 2 <= head[0] <= 4:
            raise ValueError(f"unknown MATLAB object layout {head[0]}")
        # Header: version, name count, then the byte offsets of the class, saved-property, object and property tables.
        names_at = 8 + 4 * {2: 6, 3: 7, 4: 8}[int(head[0])]
        self._names = [n.decode() for n in meta[names_at:head[2]].split(b"\0")[:head[1]]]
        words = lambda a, b: np.frombuffer(meta[head[a]:head[b]], "<u4")
        self._classes = words(2, 3).reshape(-1, 4)
        self._objects = words(4, 5).reshape(-1, 6).tolist()  # plain numbers: a file holds hundreds of objects
        self._blocks = self._property_blocks(words(3, 4)), self._property_blocks(words(5, 6))

    @staticmethod
    def _property_blocks(words: np.ndarray) -> list[list[list[int]]]:
        """One (name, kind, value) table per entry: a count, that many triplets, then padding to 8 bytes."""
        blocks, i = [], 0
        while i < len(words):
            n = int(words[i])
            blocks.append(words[i + 1:i + 1 + 3 * n].reshape(n, 3).tolist())
            i += 1 + 3 * n
            i += i % 2
        return blocks

    def _properties(self, object_id: int) -> tuple[str, dict[str, Any]]:
        class_id, _, _, saved, normal, _ = self._objects[object_id]
        block = self._blocks[0][saved] if saved else self._blocks[1][normal]
        found = {}
        for name, kind, value in block:
            if kind == 1 and self._names[name - 1] in _VALUES:  # kind 1: a cell number, after 2 others
                found[self._names[name - 1]] = self._cell(value + 2)
        return self._names[int(self._classes[class_id][1]) - 1], found

    def decode(self, reference: Any) -> Any:
        """The value behind an object variable's uint32 reference, or UNREADABLE."""
        try:
            ref = np.asarray(reference).ravel(order="F").astype(np.uint32)
            if ref[0] != _MAGIC:
                return UNREADABLE
            ids = ref[2 + int(ref[1]):-1]
            if len(ids) != 1:  # these classes keep a whole array in one object
                return UNREADABLE
            name, props = self._properties(int(ids[0]))
            if name == "datetime":
                return _datetimes(props)
            if name == "duration":
                return _shaped(props["millis"], lambda v: _dt.timedelta(milliseconds=v))
            if name == "string":
                return _strings(props["any"])
        except (ArithmeticError, AttributeError, LookupError, TypeError, ValueError, OSError):
            pass
        return UNREADABLE


def _shaped(values: Any, convert: Callable[[Any], Any]) -> Any:
    values = np.asarray(values)
    if values.size == 1:
        only = values.item()
        return convert(only) if cmath.isfinite(only) else None
    found = [convert(v) if cmath.isfinite(v) else None for v in values.ravel().tolist()]
    out = np.empty(len(found), dtype=object)
    out[:] = found
    return np.squeeze(out.reshape(values.shape))


def _text(value: Any) -> str:
    return "".join(str(v) for v in np.asarray(value).ravel())


def _datetimes(props: dict[str, Any]) -> Any:
    tz_name = props.get("tz", "")
    zone = _text(tz_name) if np.size(tz_name) else ""
    if zone == "UTCLeapSeconds":
        return UNREADABLE  # counts leap seconds, which Python's datetime cannot represent
    tz = ZoneInfo(zone) if zone else None

    def convert(ms: complex | float) -> _dt.datetime:
        hi, lo = (ms.real, ms.imag) if isinstance(ms, complex) else (ms, 0.0)
        whole = math.floor(hi)
        when = _EPOCH + _dt.timedelta(milliseconds=whole, microseconds=math.floor(((hi - whole) + lo) * 1000))
        return when.replace(tzinfo=_dt.timezone.utc).astimezone(tz) if tz else when

    return _shaped(props["data"], convert)


def _strings(packed: Any) -> Any:
    """uint64 words: version, dimension count, dimensions, each length (all ones = <missing>), then UTF-16 text."""
    words = np.asarray(packed).ravel(order="F").astype(np.uint64)
    if words[0] != 1:
        return UNREADABLE
    ndim = int(words[1])
    shape = tuple(int(n) for n in words[2:2 + ndim])
    count = math.prod(shape)
    lengths = words[2 + ndim:2 + ndim + count]
    text, at = words[2 + ndim + count:].astype("<u8").tobytes(), 0
    out = np.empty(count, dtype=object)
    for i, n in enumerate(lengths):
        if n != np.iinfo(np.uint64).max:
            out[i] = text[at:at + 2 * int(n)].decode("utf-16-le")
            at += 2 * int(n)
    return out[0] if count == 1 else np.squeeze(out.reshape(shape, order="F"))


def _elements(raw: bytes, at: int, end: int) -> list[tuple[int, int, int]]:
    """The (start, data start, data end) of each v5 data element in raw[at:end]."""
    out = []
    while at + 8 <= end:
        kind, size = struct.unpack_from("<II", raw, at)
        if kind >> 16:  # small element: size and data share the 8-byte tag
            out.append((at, at + 4, at + 4 + (kind >> 16)))
            at += 8
        else:
            out.append((at, at + 8, at + 8 + size))
            at += 8 + size + -size % 8
    return out


def _plain_array(raw: bytes, start: int, end: int) -> np.ndarray | None:
    """A numeric v5 matrix element, or None if it is anything else. scipy reads these too, but at 50 times the cost."""
    if end - start == 72 and raw[start:start + 48] == _ONE_TIME and raw[start + 56:start + 64] == _ONE_TIME[40:]:
        return np.array([[complex(*struct.unpack_from("<d8xd", raw, start + 48))]])
    parts = _elements(raw, start, end)
    flags = struct.unpack_from("<I", raw, parts[0][1])[0]
    if flags & 0xFF not in _ARRAYS:
        return None
    dims = np.frombuffer(raw[parts[1][1]:parts[1][2]], "<i4")
    numbers = []
    for at, a, b in parts[3:5] if flags & 0x800 else parts[3:4]:  # 0x800: complex, so an imaginary part follows
        kind = struct.unpack_from("<I", raw, at)[0] & 0xFFFF
        numbers.append(np.frombuffer(raw[a:b], _NUMBERS[kind]).astype(_ARRAYS[flags & 0xFF]))
    return (numbers[0] + 1j * numbers[1] if len(numbers) == 2 else numbers[0]).reshape(dims, order="F")


def store_from_workspace(workspace: Any) -> ObjectStore | None:
    """The object store of a v5-v7 file, from scipy's ``__function_workspace__`` (None if there is none)."""
    if workspace is None:
        return None
    try:
        raw = np.asarray(workspace, np.uint8).tobytes()
        if raw[2:4] != b"IM":  # little-endian, as every current MATLAB writes
            return None
        # A struct whose MCOS field is a FileWrapper__ object around one cell array. Only the cells in use are decoded:
        # scipy cannot read some of the others (function handle workspaces).
        _, *struct = _elements(raw, 8, len(raw))[0]
        _, *wrapper = _elements(raw, *struct)[5]
        _, *cell_array = _elements(raw, *wrapper)[4]
        cells = _elements(raw, *cell_array)[3:]
    except (IndexError, TypeError, ValueError):
        return None
    head = b" " * 116 + b"\0" * 8 + raw[:4]

    @lru_cache(maxsize=None)  # every datetime of a file usually shares one (empty) time zone
    def cell(i: int) -> Any:
        start, inside, end = cells[i]
        found = _plain_array(raw, inside, end)
        if found is not None:
            return found
        return loadmat(BytesIO(head + raw[start:end]))["__function_workspace__"]

    try:
        return ObjectStore(len(cells), cell)
    except (IndexError, KeyError, TypeError, ValueError, OSError):
        return None


def store_from_hdf5(file: Any) -> ObjectStore | None:
    """The object store of an open v7.3 file (h5py.File); usable while the file is open."""
    def cell(i: int) -> Any:
        d = file[refs[i]]
        if d.attrs.get("MATLAB_empty", 0):
            return "" if d.attrs.get("MATLAB_class") == b"char" else np.empty(tuple(int(n) for n in d[()]))
        a = d[()].T
        if a.dtype.names == ("real", "imag"):
            return a["real"] + 1j * a["imag"]
        return "".join(map(chr, a.ravel(order="F"))) if d.attrs.get("MATLAB_class") == b"char" else a

    try:
        refs = file["#subsystem#/MCOS"][()].ravel()
        return ObjectStore(len(refs), cell)
    except (IndexError, KeyError, TypeError, ValueError):
        return None


def decode_loaded(raw: dict[str, Any]) -> dict[str, Any]:
    """Replace the readable objects in a ``loadmat(..., struct_as_record=False)`` result, in place; others stay opaque.

    scipy itself names a top-level object variable ``None``, so only objects inside structs and cells keep their names.
    """
    store: ObjectStore | None | bool = False  # not looked for yet

    def visit(value: Any) -> Any:
        nonlocal store
        if type(value) is MatlabOpaque:
            rec = value.ravel()[0]
            cls = rec["s2"].decode(errors="replace") if isinstance(rec["s2"], bytes) else str(rec["s2"])
            if cls not in CLASSES:
                return value
            if store is False:
                store = store_from_workspace(raw.get("__function_workspace__"))
            found = store.decode(rec["arr"]) if store else UNREADABLE
            return value if found is UNREADABLE else found
        if type(value) is mat_struct:
            for name in value._fieldnames:
                old = getattr(value, name)
                if type(old) in nested and (new := visit(old)) is not old:
                    setattr(value, name, new)
        elif value.dtype == object:
            for i, old in enumerate(value.flat):
                if type(old) in nested and (new := visit(old)) is not old:
                    value[np.unravel_index(i, value.shape)] = new
        return value

    nested = (mat_struct, MatlabOpaque, np.ndarray)  # anything else holds no objects
    for key in raw:
        if type(raw[key]) in nested and not key.startswith("__"):
            raw[key] = visit(raw[key])
    return raw
