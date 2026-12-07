# Contributing

Thanks for your interest in improving the Tel Aviv rain nowcast. Bug reports, forecast
comparisons against what actually fell, and pull requests are all welcome.

## Getting set up

You need Node.js 22.12 or newer.

```bash
npm install
npm run dev        # http://localhost:5173, with hot reload
```

No Cloudflare account is needed for development: the dev server relays the two IMS routes
itself.

## Before opening a pull request

```bash
npm run typecheck  # app, proxy function and tests
npm test           # unit tests and the golden test
npm run build      # production build
```

To check a change against Cloudflare's runtime rather than the Vite dev server, run
`npm run preview:cf` and open http://localhost:8788.

## Where things live

| Path | What it is |
|---|---|
| `src/engine/` | The forecast engine. Pure TypeScript with no DOM access, so it runs in a Web Worker and in Node tests. |
| `src/components/`, `src/App.tsx` | The React UI. |
| `src/geocode.ts` | Address search through OpenStreetMap's Nominatim. |
| `src/i18n.ts` | All user-facing text, in English and Hebrew. |
| `functions/api/[[path]].ts` | The Cloudflare Pages Function that relays IMS data. |
| `tests/` | Vitest tests and the radar fixtures. |

[docs/how-it-works.md](docs/how-it-works.md) walks through the forecast pipeline.

## Guidelines

- **Forecast changes need evidence.** The golden test pins the engine's output on real radar
  frames. If you change the algorithm on purpose, say what improved and how you measured it,
  and update `tests/fixtures/ims-2026-12-06/expected.json` in the same pull request.
- **Keep the proxy thin.** It must stay within the free plan's 10 ms CPU limit, so
  computation belongs in the browser engine, not in `functions/`.
- **Keep the proxy narrow.** It relays only the IMS frame list and radar images.
  Please don't widen the allowed paths without a clear need.
- **Both languages.** New UI text goes in `src/i18n.ts` in English and Hebrew, and layouts
  should work right-to-left.
- **Be gentle with IMS.** Don't add polling that is more frequent than the radar's 5-minute
  cadence warrants.
- **Respect Nominatim's usage policy.** Address search must stay submit-only (no
  search-as-you-type) and at most one request per second.

## Reporting a problem

Please include the time (Israel local time), the location you were looking at, what the app
predicted, and what happened. A screenshot of the radar panel helps a lot.
