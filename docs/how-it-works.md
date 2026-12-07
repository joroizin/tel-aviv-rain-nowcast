# How the nowcast works

This page follows one forecast from radar image to the numbers on screen, and points at the
code that does each step. Everything here runs in the visitor's browser, inside a Web Worker.

## The pipeline at a glance

```
IMS frame list ──► last 7 radar frames ──► rain-rate grids ──► storm motion field
                                                                      │
        minute-by-minute probabilities  ◄── 25-member ensemble ◄──────┤
        predicted radar frames (+5…+30) ◄── advect latest frame ◄─────┘
```

| Step | Module |
|---|---|
| Fetch, cache, assemble the response | [`service.ts`](../src/engine/service.ts) |
| Decode PNG → rain rate | [`png.ts`](../src/engine/png.ts), [`decoder.ts`](../src/engine/decoder.ts) |
| Estimate storm motion | [`motion.ts`](../src/engine/motion.ts), [`cv.ts`](../src/engine/cv.ts) |
| Forecast a point, advect the radar image | [`forecast.ts`](../src/engine/forecast.ts) |
| Map coordinates ↔ image pixels | [`geo.ts`](../src/engine/geo.ts) |
| Israel-time parsing and formatting | [`time.ts`](../src/engine/time.ts) |
| Constants: bounds, colorbar, presets | [`config.ts`](../src/engine/config.ts) |

## 1. Getting the radar frames

IMS publishes a JSON list of recent radar images and one new 940×940 PNG every 5 minutes
(about 0.6 km per pixel). The engine takes the latest 7 frames, roughly the last half hour.
Frames whose file name ends in a status code other than `_0` are skipped. If the GIS rain
radar has fewer than two valid frames, for example during maintenance, the engine falls back
to the IMS composite radar product.

`ims.gov.il` sends no CORS headers, so the browser fetches both the list and the images
through the same-origin proxy in [`functions/api/[[path]].ts`](../functions/api/%5B%5Bpath%5D%5D.ts).

## 2. From colours to rain rates

IMS radar frames are palette PNGs in which colour encodes intensity. The engine reads the
PNG itself rather than drawing it to a canvas, which keeps the colours bit-exact (no colour
management, no alpha premultiplication).

Each colour is projected onto IMS's official 16-stop colorbar, treated as a piecewise-linear
path through RGB space, and the rate is interpolated logarithmically between the two nearest
stops (0.1–200 mm/h). Colours far from the colorbar count as "no rain". Because a palette has
at most 256 entries, this is done once per palette entry, not per pixel.

Isolated single pixels are then removed: a rain pixel is kept only if at least one of its
eight neighbours is also rain. This drops static ground clutter and keeps real drizzle bands.

## 3. Estimating storm motion

Motion is estimated between each pair of consecutive frames, on a half-resolution,
log-compressed copy of the rain field so that drizzle and downpours both carry contrast.
Two estimators are combined:

- **Phase correlation** gives one robust translation for the whole image. It handles large
  shifts well and is immune to the aperture problem.
- **Farnebäck dense optical flow** gives a vector per pixel, so different parts of the map
  can move differently.

Flow vectors are only trusted where there is rain. Elsewhere the field is filled in by
normalised Gaussian convolution (σ = 26 px on the half-resolution grid), with a weak prior
toward the pair's consensus vector, so clear sky just ahead of a storm inherits the storm's
velocity. Speeds above 135 km/h are clamped as unphysical.

The per-pair fields are averaged with exponentially decaying weights, so the newest pair
counts most. How much the pairs disagree becomes the velocity uncertainty used in the next
step, floored at about 7 km/h and capped at about 32 km/h.

## 4. The point forecast

For each minute from now to +30, the engine asks: *which air will be over this point then,
and is it raining there now?*

It traces the point **backward** through the motion field (a two-stage Runge–Kutta
trajectory, in steps of at most 5 minutes) for the lead time plus the age of the latest
radar frame, and samples the rain field at the arrival position under a Gaussian kernel. The
kernel widens with lead time, from about 1 px to about 5–7 px at +30 minutes, to reflect
growing position error.

This is repeated for a 5×5 grid of perturbed velocities (±1.65σ in each direction, weighted
like a Gaussian), giving a 25-member ensemble. Its weighted results give, per minute:

- the probability of rain (≥ 0.1 mm/h), of moderate rain (≥ 2 mm/h) and of heavy rain
  (≥ 10 mm/h);
- the expected rain rate, and a high-end "core potential" rate.

Confidence is scaled down slightly with lead time, so the forecast never claims 100% at
+30 minutes. The headline ("rain starting in 12 min", "dry", …) is derived from this
sequence with fixed thresholds: 35% counts as rain, and rain is considered over once the
probability drops below 25%.

## 5. Predicted radar frames

The +5 to +30 minute map overlays are the latest radar frame pushed forward along the motion
field (a semi-Lagrangian backward warp with a midpoint step), blurred slightly more at
longer leads, re-coloured with the IMS colorbar and encoded as PNGs inside the Web Worker.

## Fidelity and performance

The image-processing kernels in `cv.ts` are ports of the OpenCV routines the original Python
prototype used. On real radar frames the port reproduces the prototype's optical flow to
about 1e-5 px and its phase correlation to about 1e-6 px.

One deliberate difference: the wide Gaussian in step 3 is computed on a 2× coarser grid,
which is about 8× cheaper and changed the motion field by at most about 2×10⁻⁴ px/min on
the test frames. End to end, forecasts stay within one percentage point of the prototype's;
[`tests/golden.test.ts`](../tests/golden.test.ts) enforces that.

On a recent laptop a full recompute takes about 1.2 s: 0.8 s for motion analysis, 0.3 s for
the six overlays, and the rest for decoding and the point forecast. It happens once per new
radar frame. Moving the pin reuses the cached motion field and takes well under 0.1 s.

## Known limitations

- **Extrapolation only.** Rain that forms or dies out within the next half hour is not
  predicted; existing echoes are simply moved.
- **Heuristic probabilities.** The ensemble spread and thresholds were chosen by hand and
  have not been calibrated against rain-gauge observations.
- **Radar latency.** IMS frames are published some minutes after the scan (the latest frame
  was 7–15 minutes old whenever we checked). The engine accounts for that age, up to
  15 minutes.
- **The visitor's clock.** Lead times are measured from the device's clock, so a badly wrong
  clock shifts the forecast.
- **The weakest echoes.** Pixels at exactly the lowest colorbar stop decode to just under
  0.1 mm/h and are not counted as rain, a rounding behaviour kept from the prototype.
