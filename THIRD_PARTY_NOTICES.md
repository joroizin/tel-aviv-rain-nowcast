# Third-party notices

This project is released under the MIT License (see [LICENSE](LICENSE)). Parts of it build on
other people's work, listed here.

## OpenCV (Apache License 2.0)

[`src/engine/cv.ts`](src/engine/cv.ts) contains TypeScript ports of image-processing routines
from [OpenCV](https://opencv.org) — Gaussian and box filtering, area and bilinear resizing,
phase correlation, and Farnebäck dense optical flow. OpenCV is Copyright (C) 2000-2026 the
OpenCV contributors and is licensed under the Apache License, Version 2.0. A copy of that
license is in [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).

The ports were rewritten for typed arrays and changed where the browser needed it (for
example, per-frame caching of spectra and flow pyramids, and a coarse-grid variant of the
wide Gaussian blur).

## Runtime dependencies

Installed from npm and bundled into the built app; each keeps its own license:

| Package | License |
|---|---|
| [React](https://react.dev) and React DOM | MIT |
| [Leaflet](https://leafletjs.com) | BSD-2-Clause |
| [Lucide](https://lucide.dev) icons (`lucide-react`) | ISC |

## Data and services

These are used at runtime and are **not** covered by this project's MIT License:

- **Radar imagery** — Israel Meteorological Service ([ims.gov.il](https://ims.gov.il)). The
  radar frames under [`tests/fixtures/`](tests/fixtures/) are IMS data too, included only so
  the tests can run offline.
- **Base map** — © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors,
  served from OpenStreetMap's public tile server.
- **Address search** — [Nominatim](https://nominatim.org), operated by the OpenStreetMap
  Foundation; results are © OpenStreetMap contributors.
- **Fonts** — Overpass and Rubik, loaded from Google Fonts.
