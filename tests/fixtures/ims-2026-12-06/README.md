# Radar fixtures: 6 December 2026, 16:20–16:50 (Israel time)

Seven consecutive IMS rain-radar frames from a rainy afternoon, used by
[`tests/golden.test.ts`](../../golden.test.ts) to run the whole pipeline offline.

| File | What it is |
|---|---|
| `IMSRadar4GIS_*.png` | Radar frames exactly as published by the Israel Meteorological Service (940×940 palette PNGs, one every 5 minutes). |
| `manifest.json` | The matching entries of the IMS frame list, trimmed to these seven frames. |
| `expected.json` | Reference forecasts for five locations at 16:54:20. |

`expected.json` was produced by the project's original Python/OpenCV prototype, which the
TypeScript engine in `src/engine/` was ported from. That prototype is no longer in the
repository, so this file is what keeps the port honest: the test fails if the engine drifts
from it by more than one percentage point of rain probability.

If you change the forecast algorithm on purpose, regenerate `expected.json` from the new
engine output and explain the change in your pull request.

The radar images are IMS data and are not covered by this project's MIT License.
