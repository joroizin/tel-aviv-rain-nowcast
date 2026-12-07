# Tel Aviv Rain Nowcast

**Will it rain on me in the next half hour?** A minute-by-minute rain forecast for Tel Aviv, or any address in Israel, computed in your browser from live [Israel Meteorological Service](https://ims.gov.il) (IMS) radar.

**Live at [rain.roizin.app](https://rain.roizin.app)**

![The app on a desktop browser: headline forecast, minute-by-minute chart and radar map](docs/screenshot-desktop.png)

## Features

- **Minute-by-minute forecast** for the next 30 minutes: chance of rain, expected intensity, and when it starts or stops.
- **Any location in Israel.** Search for an address, use your device's location, or tap the map. Quick picks cover well-known Tel Aviv spots, and your last location is remembered for the next visit.
- **Radar player.** The last hour of observed radar plus predicted frames up to +30 minutes, with the path incoming rain will take.
- **English and Hebrew**, with a full right-to-left layout.
- **No backend to run.** The forecast is computed in the visitor's browser, so the whole site fits in Cloudflare's free plan.

<img src="docs/screenshot-mobile.png" alt="The app on a phone: the chart sits directly under the headline" width="300">

## How it works

1. **Radar in.** The browser downloads the last 7 IMS radar frames (one every 5 minutes, about 0.6 km per pixel) and converts each pixel's colour to a rain rate using IMS's official colour scale.
2. **Storm motion.** It measures how the rain moved between frames, combining Farnebäck dense optical flow with phase correlation into a smooth velocity field.
3. **Forecast.** For each of the next 30 minutes it traces your location backward along that motion to find the rain heading your way. It repeats this for 25 slightly different velocities to turn the answer into a probability.
4. **Predicted radar.** The latest frame is pushed forward along the same motion to draw the +5 to +30 minute map overlays.

[docs/how-it-works.md](docs/how-it-works.md) explains each step in detail and points to the code.

## Architecture

```
Browser                                   Cloudflare Pages (free plan)      IMS
┌──────────────────────────────┐          ┌──────────────────────┐         ┌────────────┐
│ React UI (src/)              │  static  │ Static files         │         │            │
│   └─ Web Worker: forecast    │◄─────────│   dist/              │         │            │
│      engine (src/engine/)    │          │                      │         │ ims.gov.il │
│      decode → optical flow   │ /api/ims │ Pages Function       │  fetch  │            │
│      → ensemble → overlays   │─────────►│   functions/api/     │────────►│            │
└──────────────────────────────┘          └──────────────────────┘         └────────────┘
```

The only server-side code is a small [Cloudflare Pages Function](functions/api/%5B%5Bpath%5D%5D.ts). It exists because `ims.gov.il` sends no CORS headers, so a web page cannot read the radar data directly. The function relays two things and refuses everything else:

| Route | Returns |
|---|---|
| `GET /api/ims/manifest` | The IMS list of recent radar frames (JSON). |
| `GET /api/ims/file/<path>` | One radar image from IMS's `map_images` folder. |

It does no computation, so it stays far below the free plan's 10 ms CPU limit, and it caches responses at the edge so IMS sees few requests however many people visit.

Address search does not go through the function: the browser asks OpenStreetMap's [Nominatim](https://nominatim.org) geocoder directly, which needs no API key.

## Getting started

You need [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/joroizin/tel-aviv-rain-nowcast.git
cd tel-aviv-rain-nowcast
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). In development the Vite server relays the two `/api/ims` routes to IMS itself, so you don't need a Cloudflare account.

| Command | What it does |
|---|---|
| `npm run dev` | Development server with hot reload. |
| `npm test` | Unit tests plus the golden test on real radar frames. |
| `npm run typecheck` | Type-checks the app, the proxy function and the tests. |
| `npm run build` | Type-checks, then builds the production site into `dist/`. |
| `npm run preview:cf` | Builds and serves the site in Cloudflare's local runtime at [http://localhost:8788](http://localhost:8788). |
| `npm run deploy` | Builds and publishes to your Cloudflare account. |

## Deploying your own copy

The site runs on the [Cloudflare Pages](https://pages.cloudflare.com) Free plan.

```bash
npx wrangler login     # once; opens the browser to authorise your Cloudflare account
npx wrangler pages project create tel-aviv-rain-nowcast --production-branch main   # once
npm run deploy
```

Wrangler prints the address of the new deployment; the site itself lives at `https://<project-name>.pages.dev` (Cloudflare adds a short suffix if the name is taken). To check it, open `/api/ims/manifest` there: you should get JSON listing radar frames.

**Changing the name.** The project name is the `name` field in [wrangler.jsonc](wrangler.jsonc); use the same name in the `project create` command.

**Using your own domain.** In the Cloudflare dashboard, open the Pages project's **Custom domains** tab and add the address, for example `rain.example.com`. For a subdomain the DNS can stay with any provider: after adding it in Cloudflare, create a `CNAME` record for it that points to `<project-name>.pages.dev`. Cloudflare issues the HTTPS certificate itself.

**Staying inside the free plan.** Static files are free and unlimited. Only `/api/ims/*` calls count toward the plan's 100,000 function requests per day. A page load makes about 14 of them (the frame list plus 13 radar images, which the browser then caches), and an open tab makes roughly one more per minute. If the daily quota runs out, the page still loads but radar data fails until the quota resets.

## Customising

| To change | Edit |
|---|---|
| Quick-pick locations and the default pin | `TEL_AVIV_PRESETS` in [src/engine/config.ts](src/engine/config.ts) |
| The address-search service or its parameters | [src/geocode.ts](src/geocode.ts) |
| Forecast horizon, number of frames analysed, overlay steps | Constants at the bottom of [src/engine/config.ts](src/engine/config.ts) |
| Wording, in either language | [src/i18n.ts](src/i18n.ts) |
| The "Source code on GitHub" link in the footer | `SOURCE_URL` in [src/site.ts](src/site.ts) |
| Colours and layout | [src/index.css](src/index.css) |
| How long the proxy caches IMS data | `MANIFEST_TTL_SEC` and `IMAGE_TTL_SEC` in [functions/api/[[path]].ts](functions/api/%5B%5Bpath%5D%5D.ts) |

The forecast works anywhere inside IMS radar coverage, which is all of Israel and a margin around it; only the quick picks and the title are Tel Aviv-specific.

## Project layout

```
├── src/
│   ├── engine/            Forecast engine (pure TypeScript, runs in a Web Worker)
│   │   ├── service.ts       fetches frames, caches, assembles the response
│   │   ├── png.ts           PNG reader and writer
│   │   ├── decoder.ts       radar colours ⇄ rain rates
│   │   ├── cv.ts            image kernels: blur, resize, FFT, optical flow
│   │   ├── motion.ts        storm-motion analysis
│   │   ├── forecast.ts      point forecast and predicted radar frames
│   │   ├── geo.ts           Web Mercator ⇄ image pixels
│   │   ├── time.ts          Israel-time helpers
│   │   ├── config.ts        bounds, colour scale, presets, tuning constants
│   │   └── engine.worker.ts Web Worker entry point
│   ├── components/        React UI: location search, headline, chart, radar map
│   ├── api.ts             UI ⇄ Web Worker bridge
│   ├── geocode.ts         Address search (OpenStreetMap Nominatim)
│   ├── i18n.ts            English and Hebrew text
│   ├── site.ts            Link to the source repository
│   └── App.tsx
├── functions/api/         Cloudflare Pages Function: cached IMS proxy
├── tests/                 Vitest tests and radar fixtures
├── docs/                  How it works, screenshots
├── wrangler.jsonc         Cloudflare deployment config
└── vite.config.ts         Build config and the development proxy
```

## Testing

```bash
npm test
```

- **Unit tests** cover georeferencing, time-zone handling, colour decoding, the PNG codec, frame-list parsing, address search (with the network mocked), and a synthetic storm that must arrive on time.
- **The golden test** replays seven real IMS radar frames through the whole pipeline and compares the forecasts for five locations with reference values. Those values came from the project's original Python/OpenCV prototype, which this engine was ported from; the forecasts must stay within one percentage point of them. See [tests/fixtures/ims-2026-12-06/](tests/fixtures/ims-2026-12-06/README.md).

## Limitations

- **This is extrapolation.** The forecast moves existing rain along its recent path. It cannot foresee showers that form or die out within the half hour.
- **The probabilities are heuristic.** They have not been calibrated against rain-gauge measurements.
- **It is only as fresh as the radar.** IMS publishes each frame some minutes after the scan.
- **Not for safety decisions.** This is a hobby project, not an official forecast. For warnings, use [IMS](https://ims.gov.il).

## Privacy

- **Your location stays in your browser.** The forecast is computed on your device. The proxy function only relays radar data, which is the same for every visitor, so it never learns which point you are looking at.
- **Address search** sends the text you type to OpenStreetMap's Nominatim service, and only when you press Search.
- **"Use my location"** asks your browser for your position once and uses it inside the page.
- **Your last location** is saved in your browser's local storage so the next visit starts there. Nothing is stored on a server, and there are no analytics or cookies.
- **Map tiles and fonts** are loaded from OpenStreetMap and Google Fonts, which therefore see ordinary web requests from your browser, including which map area you view.

## Data and credits

- Radar imagery: **Israel Meteorological Service**. This project is not affiliated with or endorsed by IMS. If you deploy your own copy, you are responsible for using IMS data within their terms.
- Base map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, from OpenStreetMap's public tile server. Check its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) before sending it heavy traffic.
- Address search: [Nominatim](https://nominatim.org), run by the OpenStreetMap Foundation, used within its [usage policy](https://operations.osmfoundation.org/policies/nominatim/): searches run only on submit, at most one per second.
- The image-processing kernels are ported from [OpenCV](https://opencv.org) (Apache License 2.0).

Full details are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Jonathan Roizin. The radar images under `tests/fixtures/` are IMS data and are not covered by that license.
