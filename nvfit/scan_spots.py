from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

import numpy as np
from scipy.ndimage import binary_closing, binary_dilation, binary_fill_holes, distance_transform_edt, gaussian_filter, label, median_filter
from scipy.optimize import curve_fit, linear_sum_assignment
from scipy.stats import f as f_distribution


MAX_FIT_STEPS = 200  # a spot that needs more is not a Gaussian; good ones converge in 5 to 30


@dataclass
class SpotFit:
    """Characterization of one fluorescent feature on a physical XY grid."""

    spot_id: int
    polarity: str
    center_x: float
    center_y: float
    sigma_major: float
    sigma_minor: float
    angle_deg: float
    amplitude: float
    background: float
    contrast_percent: float
    snr: float
    r_squared: float
    integrated_signal: float
    component_pixels: int
    fit_success: bool
    fit_message: str = ""
    source: str = "Current observable"
    # 1-sigma, see _parameter_errors; None when the fit did not determine them.
    center_x_err: float | None = None
    center_y_err: float | None = None
    sigma_major_err: float | None = None
    sigma_minor_err: float | None = None
    amplitude_err: float | None = None
    warning: str = ""

    @property
    def fwhm_major(self) -> float:
        return 2.0 * np.sqrt(2.0 * np.log(2.0)) * self.sigma_major

    @property
    def fwhm_minor(self) -> float:
        return 2.0 * np.sqrt(2.0 * np.log(2.0)) * self.sigma_minor

    @property
    def half_max_radius_major(self) -> float:
        return 0.5 * self.fwhm_major

    @property
    def half_max_radius_minor(self) -> float:
        return 0.5 * self.fwhm_minor

    @property
    def equivalent_half_max_radius(self) -> float:
        return float(np.sqrt(self.half_max_radius_major * self.half_max_radius_minor))

    @property
    def axis_ratio(self) -> float:
        return float(self.sigma_major / self.sigma_minor) if self.sigma_minor > 0 else float("nan")

    def to_dict(self) -> dict[str, Any]:
        values = asdict(self)
        values.update(
            {
                "fwhm_major": self.fwhm_major,
                "fwhm_minor": self.fwhm_minor,
                "half_max_radius_major": self.half_max_radius_major,
                "half_max_radius_minor": self.half_max_radius_minor,
                "equivalent_half_max_radius": self.equivalent_half_max_radius,
                "axis_ratio": self.axis_ratio,
            }
        )
        return values

    @classmethod
    def from_dict(cls, values: dict[str, Any]) -> "SpotFit":
        fields = cls.__dataclass_fields__
        return cls(**{key: values[key] for key in fields if key in values})


@dataclass
class SpotDetectionResult:
    spots: list[SpotFit]
    noise_sigma: float
    background_window_pixels: int
    tested_polarities: tuple[str, ...]
    skipped: int = 0  # components above threshold that max_spots left out


def _odd_window(requested: int, shape: tuple[int, int]) -> int:
    limit = max(3, min(shape))
    if requested <= 0:
        requested = max(3, int(round(limit / 5.0)))
    requested = max(3, min(int(requested), limit))
    if requested % 2 == 0:
        requested = requested - 1 if requested == limit else requested + 1
    return max(3, requested)


def _robust_sigma(values: np.ndarray) -> float:
    finite = np.asarray(values, dtype=float)
    finite = finite[np.isfinite(finite)]
    if not finite.size:
        return float("nan")
    median = float(np.median(finite))
    sigma = 1.4826 * float(np.median(np.abs(finite - median)))
    if not np.isfinite(sigma) or sigma <= np.finfo(float).eps:
        sigma = float(np.std(finite))
    return max(sigma, np.finfo(float).eps)


def _gaussian_plane(
    coordinates: tuple[np.ndarray, np.ndarray],
    offset: float,
    slope_x: float,
    slope_y: float,
    amplitude: float,
    center_x: float,
    center_y: float,
    sigma_x: float,
    sigma_y: float,
    theta: float,
) -> np.ndarray:
    x, y = coordinates
    cos_t, sin_t = np.cos(theta), np.sin(theta)
    dx, dy = x - center_x, y - center_y
    xr = cos_t * dx + sin_t * dy
    yr = -sin_t * dx + cos_t * dy
    gaussian = amplitude * np.exp(-0.5 * ((xr / sigma_x) ** 2 + (yr / sigma_y) ** 2))
    return offset + slope_x * dx + slope_y * dy + gaussian


def pixel_noise(trace, values) -> dict[str, Any]:
    """What is known about the noise of the map ``values`` of ``trace``, as arguments of detect_fluorescent_spots."""
    counted = (getattr(trace, "signal2d", None), getattr(trace, "reference2d", None))
    meta = getattr(trace, "metadata", None) or {}
    return {"counting": any(m is not None and np.array_equal(np.asarray(m, float), values, equal_nan=True) for m in counted),
            "smoothing": float(meta.get("fly_smoothing") or 1.0)}


def _parameter_errors(coordinates, z, params, others, counting: bool, smoothing: float) -> np.ndarray:
    """1-sigma of a fit in which every pixel had the same weight although the pixels on the spot are the noisier ones.

    Taking the scatter as equal everywhere (the usual covariance) makes the errors of the centre and the widths two to
    three times too small. Counted light: the variance follows the fitted level (``others``: light of the neighbours),
    scaled to the scatter that is there, so extra noise counts too. Other maps: each pixel's own misfit (White, HC3)."""
    model = _gaussian_plane(coordinates, *params)
    columns = []
    for k, value in enumerate(params):
        step = np.zeros(len(params))
        step[k] = 1e-3 * abs(params[k + 2]) if k in (4, 5) else 1e-5 * max(abs(value), 1e-3)  # a centre: in widths, not in stage position
        columns.append((_gaussian_plane(coordinates, *(params + step)) - _gaussian_plane(coordinates, *(params - step))) / (2 * step[k]))
    jacobian = np.stack(columns, axis=1)
    size = np.linalg.norm(jacobian, axis=0)
    dof = len(z) - len(params)
    if dof < 1 or not np.all(np.isfinite(size) & (size > 0)):
        return np.full(len(params), np.nan)
    jacobian = jacobian / size
    try:
        inverse = np.linalg.inv(jacobian.T @ jacobian)
    except np.linalg.LinAlgError:
        return np.full(len(params), np.nan)
    residual = z - model
    if counting:
        level = np.maximum(model + others, 0.02 * float(np.max(model + others)))
        variance = level * float(np.sum(residual**2 / level)) / dof
    else:
        leverage = np.einsum("ij,jk,ik->i", jacobian, inverse, jacobian)
        variance = (residual / np.maximum(1.0 - leverage, 0.05)) ** 2
    covariance = inverse @ (jacobian.T * (variance * smoothing)) @ jacobian @ inverse
    return np.sqrt(np.clip(np.diag(covariance), 0.0, None)) / size


def _component_seed(
    x_grid: np.ndarray,
    y_grid: np.ndarray,
    signed_residual: np.ndarray,
    component: np.ndarray,
    dx: float,
    dy: float,
) -> tuple[float, float, float, float, float]:
    weights = np.where(component, np.clip(signed_residual, 0.0, None), 0.0)
    total = float(np.sum(weights))
    if total <= 0:
        weights = component.astype(float)
        total = float(np.sum(weights))
    center_x = float(np.sum(weights * x_grid) / total)
    center_y = float(np.sum(weights * y_grid) / total)
    x_delta, y_delta = x_grid - center_x, y_grid - center_y
    covariance = np.array(
        [
            [np.sum(weights * x_delta * x_delta), np.sum(weights * x_delta * y_delta)],
            [np.sum(weights * x_delta * y_delta), np.sum(weights * y_delta * y_delta)],
        ],
        dtype=float,
    ) / total
    try:
        eigenvalues, eigenvectors = np.linalg.eigh(covariance)
        order = np.argsort(eigenvalues)[::-1]
        eigenvalues = np.maximum(eigenvalues[order], [dx * dx * 0.25, dy * dy * 0.25])
        vector = eigenvectors[:, order[0]]
        angle = float(np.arctan2(vector[1], vector[0]))
        major, minor = float(np.sqrt(eigenvalues[0])), float(np.sqrt(eigenvalues[1]))
    except np.linalg.LinAlgError:
        major, minor, angle = max(dx, dy), min(dx, dy), 0.0
    return center_x, center_y, max(major, dx * 0.5), max(minor, dy * 0.5), angle


def _fit_component(
    spot_id: int,
    sign: float,
    x: np.ndarray,
    y: np.ndarray,
    z: np.ndarray,
    residual: np.ndarray,
    component: np.ndarray,
    noise_sigma: float,
    ignore: np.ndarray | None = None,
    start: SpotFit | None = None,
    counting: bool = False,
    smoothing: float = 1.0,
    tails: np.ndarray | None = None,
) -> tuple[SpotFit, float]:
    """The fitted spot and its rms misfit inside the thresholded area. ``tails``: light of neighbours already taken off ``z``."""
    rows, cols = np.where(component)
    dx = float(np.median(np.abs(np.diff(x)))) if len(x) > 1 else 1.0
    dy = float(np.median(np.abs(np.diff(y)))) if len(y) > 1 else 1.0
    dx, dy = max(dx, np.finfo(float).eps), max(dy, np.finfo(float).eps)
    x_grid, y_grid = np.meshgrid(x, y)
    cx, cy, sigma_major, sigma_minor, theta = _component_seed(
        x_grid, y_grid, sign * residual, component, dx, dy
    )
    pad = max(3, int(np.ceil(2.5 * max(sigma_major / dx, sigma_minor / dy))))
    row0, row1 = max(0, int(rows.min()) - pad), min(z.shape[0], int(rows.max()) + pad + 1)
    col0, col1 = max(0, int(cols.min()) - pad), min(z.shape[1], int(cols.max()) + pad + 1)
    roi_x, roi_y = x_grid[row0:row1, col0:col1], y_grid[row0:row1, col0:col1]
    roi_z = z[row0:row1, col0:col1]
    valid = np.isfinite(roi_z)
    if ignore is not None:
        keep = valid & ~ignore[row0:row1, col0:col1]
        # A neighbour's pixels are left out as long as enough of the surroundings remains to fix the background.
        if np.count_nonzero(keep) >= 20:
            valid = keep
    fit_x, fit_y, fit_z = roi_x[valid], roi_y[valid], roi_z[valid]
    background = float(np.median(fit_z))
    amplitude = sign * max(float(np.max(sign * residual[component])), noise_sigma)
    x_span = max(float(np.ptp(x[col0:col1])), dx)
    y_span = max(float(np.ptp(y[row0:row1])), dy)
    scale = max(float(np.ptp(fit_z)), abs(amplitude), noise_sigma, np.finfo(float).eps)
    amp_bounds = (0.0, 5.0 * scale) if sign > 0 else (-5.0 * scale, 0.0)
    lower = [-np.inf, -np.inf, -np.inf, amp_bounds[0], float(np.min(fit_x)), float(np.min(fit_y)), dx * 0.30, dy * 0.30, -np.pi]
    upper = [np.inf, np.inf, np.inf, amp_bounds[1], float(np.max(fit_x)), float(np.max(fit_y)), x_span * 1.5, y_span * 1.5, np.pi]
    initial = [background, 0.0, 0.0, amplitude, cx, cy, sigma_major, sigma_minor, theta]
    if start is not None:
        initial = [start.background, 0.0, 0.0, start.amplitude, start.center_x, start.center_y, start.sigma_major, start.sigma_minor, np.radians(start.angle_deg)]
    success = True
    message = ""
    errors = np.full(9, np.nan)
    inside = component[row0:row1, col0:col1][valid]
    misfit = float("inf")
    try:
        params, covariance = curve_fit(
            _gaussian_plane,
            (fit_x, fit_y),
            fit_z,
            p0=np.clip(initial, np.asarray(lower) + 1e-12, np.asarray(upper) - 1e-12),
            bounds=(lower, upper),
            x_scale="jac",
            max_nfev=MAX_FIT_STEPS,
        )
        predicted = _gaussian_plane((fit_x, fit_y), *params)
        if np.all(np.isfinite(covariance)):  # curve_fit's own errors would take every pixel as equally noisy
            others = 0.0 if tails is None else tails[row0:row1, col0:col1][valid]
            errors = _parameter_errors((fit_x, fit_y), fit_z, params, others, counting, smoothing)
    except Exception as exc:
        params = np.asarray(initial, dtype=float)
        predicted = _gaussian_plane((fit_x, fit_y), *params)
        success = False
        message = str(exc)
    offset, slope_x, slope_y, amplitude, cx, cy, sigma_x, sigma_y, theta = [float(v) for v in params]
    notes = []
    if success:
        if not (cx - fit_x.min() > 0.5 * dx and fit_x.max() - cx > 0.5 * dx and cy - fit_y.min() > 0.5 * dy and fit_y.max() - cy > 0.5 * dy):
            notes.append("centre at the edge of the measured area, so only part of the spot was seen")
        if sigma_x > 1.49 * x_span or sigma_y > 1.49 * y_span:
            notes.append("wider than the area it was fitted in")
        elif min(sigma_x / dx, sigma_y / dy) < 0.5:
            notes.append("narrower than about one pixel, so its width is not resolved")
        misfit = float(np.sqrt(np.mean((fit_z - predicted)[inside] ** 2))) if np.any(inside) else 0.0
        if misfit > 2.0 * noise_sigma and misfit > 0.08 * abs(amplitude):
            notes.append("not a single Gaussian: possibly two close spots, or drift during the scan")
    else:
        notes.append("fit did not converge: starting guess shown")
    errors = [float(v) if np.isfinite(v) else None for v in errors]
    if sigma_y > sigma_x:
        sigma_x, sigma_y = sigma_y, sigma_x
        errors[6], errors[7] = errors[7], errors[6]
        theta += np.pi / 2.0
    theta_deg = float(((np.degrees(theta) + 90.0) % 180.0) - 90.0)
    background_at_center = offset
    total_variation = float(np.sum((fit_z - np.mean(fit_z)) ** 2))
    residual_variation = float(np.sum((fit_z - predicted) ** 2))
    r_squared = 1.0 - residual_variation / total_variation if total_variation > 0 else float("nan")
    contrast = 100.0 * amplitude / abs(background_at_center) if abs(background_at_center) > np.finfo(float).eps else float("nan")
    spot = SpotFit(
        spot_id=spot_id,
        polarity="bright" if sign > 0 else "dark",
        center_x=cx,
        center_y=cy,
        sigma_major=abs(sigma_x),
        sigma_minor=abs(sigma_y),
        angle_deg=theta_deg,
        amplitude=amplitude,
        background=background_at_center,
        contrast_percent=contrast,
        snr=abs(amplitude) / noise_sigma,
        r_squared=r_squared,
        integrated_signal=2.0 * np.pi * amplitude * abs(sigma_x) * abs(sigma_y),
        component_pixels=int(np.count_nonzero(component)),
        fit_success=success,
        fit_message=message,
        center_x_err=errors[4],
        center_y_err=errors[5],
        sigma_major_err=errors[6],
        sigma_minor_err=errors[7],
        amplitude_err=errors[3],
        warning="; ".join(notes),
    )
    return spot, misfit


def _spot_shape(spot: SpotFit, grid) -> np.ndarray:
    """The Gaussian of one fitted spot without its background."""
    return _gaussian_plane(tuple(grid), 0.0, 0.0, 0.0, spot.amplitude, spot.center_x, spot.center_y,
                           max(spot.sigma_major, 1e-300), max(spot.sigma_minor, 1e-300), np.radians(spot.angle_deg))


def _neighbour_near(spot: SpotFit, spots: list[SpotFit], index: int) -> bool:
    return any(np.hypot(spot.center_x - other.center_x, spot.center_y - other.center_y) < 4 * (spot.sigma_major + other.sigma_major)
               for k, other in enumerate(spots) if k != index)


def _split(component, height, noise_sigma, min_pixels) -> list[np.ndarray]:
    """Separate touching spots: raise the level until the area falls apart, and accept the parts when each rises at
    least three noise units (of single pixels, on a lightly smoothed map) above the valley between them."""
    smooth = gaussian_filter(height, 1.0)
    inside = smooth[component]
    for level in np.linspace(float(inside.min()), float(inside.max()) - 3.0 * noise_sigma, 24)[1:]:
        labels, count = label(component & (smooth >= level), structure=np.ones((3, 3), dtype=bool))
        if count < 2:
            continue
        parts = [k for k in range(1, count + 1) if np.count_nonzero(labels == k) >= max(1, int(min_pixels))
                 and float(smooth[labels == k].max()) >= level + 3.0 * noise_sigma]
        if len(parts) < 2:
            continue
        # Every pixel of the area goes to the part it lies closest to.
        distance = np.stack([distance_transform_edt(labels != k) for k in parts])
        owner = np.argmin(distance, axis=0)
        return [piece for k in range(len(parts)) for piece in _split(component & (owner == k), height, noise_sigma, min_pixels)]
    return [component]


def _components(clean, finite, window, polarity, threshold_sigma, min_pixels):
    """Connected areas standing out from a median background: (candidates by peak height, residual, noise, signs)."""
    background_map = median_filter(clean, size=(window, window), mode="nearest")
    residual = clean - background_map
    noise_sigma = _robust_sigma(residual[finite])
    if not np.isfinite(noise_sigma):
        raise ValueError("The scan noise level could not be estimated.")

    requested = polarity.strip().lower()
    if requested == "auto":
        positive_score = float(np.nanmax(residual)) / noise_sigma
        negative_score = abs(float(np.nanmin(residual))) / noise_sigma
        signs = (1.0,) if positive_score >= negative_score else (-1.0,)
    elif requested in {"bright and dark", "both"}:
        signs = (1.0, -1.0)
    elif requested == "dark":
        signs = (-1.0,)
    else:
        signs = (1.0,)

    candidates: list[tuple[float, float, np.ndarray]] = []
    structure = np.ones((3, 3), dtype=bool)
    for sign in signs:
        signed_peak = float(np.nanmax(sign * residual[finite]))
        # A perfectly smooth synthetic or heavily averaged scan can have a MAD
        # noise estimate near machine precision. Keep the threshold above a
        # small fraction of the feature itself so its infinite Gaussian tail
        # does not turn the entire map into one rejected component.
        threshold = max(
            max(0.5, float(threshold_sigma)) * noise_sigma,
            0.01 * max(0.0, signed_peak),
        )
        mask = finite & ((sign * residual) >= threshold)
        mask = binary_fill_holes(binary_closing(mask, structure=structure))
        labels, count = label(mask, structure=structure)
        for component_id in range(1, count + 1):
            component = labels == component_id
            pixels = int(np.count_nonzero(component))
            if pixels < max(1, int(min_pixels)) or pixels > int(0.45 * clean.size):
                continue
            for piece in _split(component, sign * residual, noise_sigma, min_pixels):
                candidates.append((float(np.nanmax(sign * residual[piece])), sign, piece))

    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates, residual, noise_sigma, signs


def detect_fluorescent_spots(
    x: np.ndarray,
    y: np.ndarray,
    z: np.ndarray,
    *,
    polarity: str = "auto",
    threshold_sigma: float = 3.0,
    min_pixels: int = 4,
    max_spots: int = 12,
    background_window_pixels: int = 0,
    counting: bool = False,
    smoothing: float = 1.0,
) -> SpotDetectionResult:
    """Detect and fit fluorescent spots on a rectangular physical XY grid.

    A median background model removes slow illumination and scan offsets. Each
    thresholded component is then fitted with a rotated elliptical Gaussian on
    a local planar background. Radii are reported in the units of ``x`` and
    ``y`` rather than in pixels.

    ``counting`` (the map is counted light) and ``smoothing`` (the variance lost
    when pixels were interpolated onto the grid, >= 1) only affect the errors;
    see ``pixel_noise``.
    """

    x = np.asarray(x, dtype=float).ravel()
    y = np.asarray(y, dtype=float).ravel()
    z = np.asarray(z, dtype=float)
    if z.ndim != 2 or z.shape != (len(y), len(x)) or min(z.shape) < 3:
        raise ValueError("Spot detection requires a 2D map matching one-dimensional X and Y axes.")
    finite = np.isfinite(z)
    if np.count_nonzero(finite) < 9:
        raise ValueError("The map does not contain enough finite samples for spot detection.")
    fill = float(np.nanmedian(z))
    clean = np.where(finite, z, fill)
    if not finite.all():
        # Unmeasured pixels take the nearest measured value for the background filter only; the fits leave them out.
        nearest_pixel = distance_transform_edt(~finite, return_distances=False, return_indices=True)
        clean = z[tuple(nearest_pixel)]
    window = _odd_window(background_window_pixels, z.shape)
    found = _components(clean, finite, window, polarity, threshold_sigma, min_pixels)
    # A spot as wide as the filter is taken for background. Automatic windows widen when nothing was found.
    # Only areas of that width count, so a layer or an uneven background does not break up into small "spots".
    narrow = window
    while background_window_pixels <= 0 and not found[0] and window < max(3, min(z.shape)) - 1:
        window = _odd_window(2 * window, z.shape)
        wide, *rest = _components(clean, finite, window, polarity, threshold_sigma, min_pixels)
        found = ([c for c in wide if min(np.ptp(axis) + 1 for axis in np.nonzero(c[2])) >= max(3, narrow / 3)], *rest)
    candidates, residual, noise_sigma, signs = found
    limit = max(1, int(max_spots))
    skipped = max(0, len(candidates) - limit)
    everything = np.zeros(z.shape, dtype=bool)
    for _score, _sign, component in candidates:
        everything |= component
    grid = np.meshgrid(x, y)
    noise = {"counting": counting, "smoothing": max(1.0, float(smoothing))}
    spots: list[SpotFit] = []
    misfits: list[float] = []
    for _score, sign, component in candidates[:limit]:
        others = binary_dilation(everything & ~component, structure=np.ones((3, 3), dtype=bool)) & ~component
        spot, misfit = _fit_component(len(spots) + 1, sign, x, y, z, residual, component, noise_sigma, ignore=others, **noise)
        if others.any():
            # Leaving pixels out can cost more than the neighbour does, e.g. on the flank of a very large spot.
            whole, whole_misfit = _fit_component(spot.spot_id, sign, x, y, z, residual, component, noise_sigma, **noise)
            if whole.fit_success and whole_misfit < 0.8 * misfit:
                spot, misfit = whole, whole_misfit
        spots.append(spot)
        misfits.append(misfit)
    # Second look at spots with company: subtract the fitted neighbours and use every pixel again.
    if len(spots) > 1:
        shapes = [_spot_shape(spot, grid) if spot.fit_success else 0.0 for spot in spots]
        for index, (spot, (_score, sign, component)) in enumerate(zip(list(spots), candidates)):
            tails = sum(shape for other, shape in enumerate(shapes) if other != index)
            if not np.any(np.abs(tails)[component] > 0.25 * noise_sigma) and not _neighbour_near(spot, spots, index):
                continue
            again, misfit = _fit_component(spot.spot_id, sign, x, y, z - tails, residual, component, noise_sigma, start=spot, tails=tails, **noise)
            # A neighbour that is not a clean Gaussian leaves its error behind; then the first fit was better.
            if again.fit_success and misfit <= 1.05 * misfits[index]:
                spots[index], shapes[index] = again, _spot_shape(again, grid)
    spots.sort(key=lambda spot: abs(spot.amplitude), reverse=True)
    for index, spot in enumerate(spots, start=1):
        spot.spot_id = index
    return SpotDetectionResult(
        spots=spots,
        noise_sigma=noise_sigma,
        background_window_pixels=window,
        tested_polarities=tuple("bright" if sign > 0 else "dark" for sign in signs),
        skipped=skipped,
    )


def match_offset(first, second, reach: float | None = None) -> dict | None:
    """The one shift (second minus first) that lines up the most spots of two maps of the same area.

    Every pair of spots proposes a shift; the shift under which most spots find a partner wins (the smaller one on a
    tie). The result is the error-weighted mean over those partners. Its uncertainty grows with their scatter when
    they disagree by more than their fit errors, so a stretch or rotation between the maps shows up as a larger one.
    Spots cut by the map edge and fits without errors are left out. None when fewer than two spots remain in a map.
    ``reach`` limits the shift; by default twice the median spot width.
    """
    def usable(spots):
        return [s for s in spots if s.fit_success and "edge" not in s.warning and "Gaussian" not in s.warning
                and s.center_x_err and s.center_y_err and max(s.center_x_err, s.center_y_err) < 0.5 * s.fwhm_major]

    a, b = usable(first), usable(second)
    if len(a) < 2 or len(b) < 2:
        return None
    width = float(np.median([np.sqrt(s.fwhm_major * s.fwhm_minor) for s in a + b]))
    reach = 2.0 * width if reach is None else float(reach)
    A, B = (np.array([[s.center_x, s.center_y] for s in group]) for group in (a, b))
    EA, EB = (np.array([[s.center_x_err, s.center_y_err] for s in group]) for group in (a, b))
    shifts = B[None, :, :] - A[:, None, :]
    size = np.hypot(shifts[..., 0], shifts[..., 1])
    tolerance = 0.35 * width

    def partners(shift, tolerance=tolerance):
        off = np.hypot(*(shifts - shift).transpose(2, 0, 1))
        rows, cols = linear_sum_assignment(np.minimum(off, tolerance))
        keep = off[rows, cols] < tolerance
        return rows[keep], cols[keep], float(np.sum(off[rows, cols][keep]))

    best, votes = None, []
    for i, j in zip(*np.nonzero(size <= reach)):
        rows, cols, spread = partners(shifts[i, j])
        key = (-len(rows), spread / max(len(rows), 1) + 0.25 * size[i, j])
        votes.append((key, shifts[i, j]))
        if best is None or key < best[0]:
            best = (key, rows, cols)
    if best is None or len(best[1]) < 2:
        return None
    def combine(rows, cols):
        d, e2 = shifts[rows, cols], EA[rows] ** 2 + EB[cols] ** 2
        # The scatter between pairs joins the fit errors, so one very bright spot does not decide alone.
        extra = np.maximum(0.0, np.var(d, axis=0, ddof=1) - np.mean(e2, axis=0))
        w = 1.0 / (e2 + extra)
        return np.sum(w * d, axis=0) / np.sum(w, axis=0), np.sqrt(1.0 / np.sum(w, axis=0)), extra

    def refine(rows, cols, change=None):
        """Match again around the current solution until the partners settle."""
        for _ in range(6):
            shift = combine(rows, cols)[0] if change is None else change["at"](A)[:, None, :]
            new = partners(shift)[:2]
            if len(new[0]) < 2:
                return rows, cols, change
            settled = len(new[0]) == len(rows) and np.all(new[0] == rows) and np.all(new[1] == cols)
            rows, cols = new
            if change is not None:
                change = _shift_change(A[rows], shifts[rows, cols], change["axis"]) or change
            if settled:
                break
        return rows, cols, change

    rows, cols, _ = refine(best[1], best[2])
    # The shift may differ from one side of the map to the other (drift during the scan, or a tilt between the images).
    change = None
    loose = partners(combine(rows, cols)[0], 0.7 * width)[:2]
    for axis in (0, 1):
        trial = _shift_change(A[loose[0]], shifts[loose], axis)
        if trial is not None:
            r, c, trial = refine(*loose, trial)
            if trial["p"] < 0.01 and len(r) >= len(rows) and (change is None or trial["p"] < change[2]["p"]):
                change = r, c, trial
    if change is not None:
        rows, cols = change[0], change[1]
    mean, error, extra = combine(rows, cols)
    # Another shift that lines up as many spots means the match is a guess.
    rival = max((-key[0] for key, shift in votes if np.hypot(*(shift - mean)) > 2 * tolerance + 2 * np.hypot(*np.sqrt(extra))), default=0)
    out = {"dx": float(mean[0]), "dy": float(mean[1]), "dx_err": float(error[0]), "dy_err": float(error[1]),
           "scatter_x": float(np.sqrt(extra[0])), "scatter_y": float(np.sqrt(extra[1])),
           "pairs": [[a[i].spot_id, b[j].spot_id] for i, j in zip(rows, cols)], "usable": [len(a), len(b)], "rival": int(rival)}
    if change is not None:
        t = change[2]
        out["change"] = {"along": "xy"[t["axis"]], "p": t["p"], "dx": float(t["slope"][0]), "dy": float(t["slope"][1]),
                         "dx_err": float(t["slope_err"][0]), "dy_err": float(t["slope_err"][1]),
                         "from": [float(v) for v in t["ends"][0]], "to": [float(v) for v in t["ends"][1]],
                         "range": [float(v) for v in t["range"]]}
    return out


def _shift_change(where, d, axis) -> dict | None:
    """Straight-line change of the shift along one axis, and the chance of seeing it with a constant shift (F test)."""
    n = len(where)
    if n < 5 or np.ptp(where[:, axis]) <= 0:
        return None
    centre = float(np.mean(where[:, axis]))
    u = where[:, axis] - centre
    level, slope = np.mean(d, axis=0), u @ (d - np.mean(d, axis=0)) / float(u @ u)
    left = d - level - np.outer(u, slope)
    before, after = np.sum((d - level) ** 2, axis=0), np.sum(left ** 2, axis=0)
    variance = after / (n - 2)
    F = float(np.max((before - after) / np.maximum(variance, 1e-300)))
    p = min(1.0, 4.0 * float(f_distribution.sf(F, 1, n - 2)))  # two axes times two components were tried
    at = lambda r: level + np.outer(np.atleast_2d(r)[:, axis] - centre, slope)
    ends = np.array([where[np.argmin(u)], where[np.argmax(u)]])
    return {"axis": axis, "slope": slope, "slope_err": np.sqrt(variance / float(u @ u)), "p": p, "at": at, "ends": at(ends), "range": ends[:, axis]}
