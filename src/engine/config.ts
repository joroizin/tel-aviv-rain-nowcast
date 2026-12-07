/** Constants for IMS radar feeds, bounds, colorbars, and Tel Aviv presets. */

import type { ColorbarStop, LocationPreset } from "../types";

/** Same-origin proxy routes served by the Cloudflare Pages Function (see functions/api/[[path]].ts). */
export const IMS_MANIFEST_PATH = "/api/ims/manifest";
export const IMS_FILE_PREFIX = "/api/ims/file";

/** Leaflet EPSG:3857 imageOverlay bounds taken from IMS radar-satellite.events.js. */
export interface GeoBounds {
  north: number;
  east: number;
  south: number;
  west: number;
}

export type LeafletBounds = [[number, number], [number, number]];

export function boundsToLeaflet(b: GeoBounds): LeafletBounds {
  return [
    [b.north, b.east],
    [b.south, b.west],
  ];
}

export const RADAR_BOUNDS: Record<string, GeoBounds> = {
  IMSRadar: {
    north: 34.5318966003582659,
    east: 37.864813247553009,
    south: 29.4468656950938161,
    west: 31.7662931774178858,
  },
  radar: {
    north: 34.5078463729,
    east: 37.8574239563,
    south: 29.4373462909,
    west: 31.9347389087,
  },
};

/** Official IMS 16-stop radar colorbar (mm/h, RGB), ascending. */
export const IMS_COLORBAR_STOPS: Array<[number, [number, number, number]]> = [
  [0.1, [1, 101, 239]],
  [0.2, [0, 195, 201]],
  [0.7, [0, 160, 155]],
  [1.2, [0, 140, 77]],
  [2.0, [0, 176, 44]],
  [4.0, [1, 211, 28]],
  [6.0, [18, 242, 24]],
  [9.0, [124, 255, 33]],
  [13.0, [254, 253, 25]],
  [18.0, [255, 207, 0]],
  [24.0, [255, 168, 0]],
  [30.0, [255, 125, 1]],
  [40.0, [251, 63, 0]],
  [50.0, [225, 10, 18]],
  [100.0, [208, 0, 120]],
  [200.0, [255, 0, 254]],
];

export const TEL_AVIV_PRESETS: LocationPreset[] = [
  { id: "dizengoff", name_en: "Dizengoff Center", name_he: "דיזנגוף סנטר", lat: 32.0752, lon: 34.7751 },
  { id: "gordon_beach", name_en: "Gordon Beach", name_he: "חוף גורדון", lat: 32.083, lon: 34.7676 },
  { id: "azrieli", name_en: "Azrieli / HaShalom", name_he: "עזריאלי / השלום", lat: 32.0741, lon: 34.7921 },
  { id: "rothschild", name_en: "Rothschild Blvd", name_he: "שדרות רוטשילד", lat: 32.0636, lon: 34.7735 },
  { id: "tlv_port", name_en: "Tel Aviv Port", name_he: "נמל תל אביב", lat: 32.097, lon: 34.7733 },
  { id: "florentin", name_en: "Florentin", name_he: "פלורנטין", lat: 32.0566, lon: 34.769 },
  { id: "yarkon_park", name_en: "Yarkon Park", name_he: "פארק הירקון", lat: 32.0996, lon: 34.8051 },
];

export const DEFAULT_LOCATION = TEL_AVIV_PRESETS[0];

/** Accepted request coordinates (slightly inside the radar image). */
export const LAT_RANGE: [number, number] = [29.5, 34.45];
export const LON_RANGE: [number, number] = [31.85, 37.75];

export const MANIFEST_CACHE_TTL_SEC = 45.0;
/** Decoded frames are 3.5 MB each, so keep only a little more than one analysis window. */
export const MAX_CACHED_FRAMES = 10;
export const NOWCAST_HISTORY_FRAMES = 7; // ~30 min at 5-min cadence
export const NOWCAST_HORIZON_MINUTES = 30;
export const OBSERVED_ANIMATION_FRAMES = 13; // ~60 min of observed radar in the player
export const FORECAST_OVERLAY_STEPS = [5, 10, 15, 20, 25, 30];
export const MAX_PLAUSIBLE_STORM_KMH = 135.0;

export function getColorbarLegend(): ColorbarStop[] {
  const hex = (v: number) => v.toString(16).padStart(2, "0");
  return IMS_COLORBAR_STOPS.map(([mmh, [r, g, b]]) => ({
    mmh,
    hex: `#${hex(r)}${hex(g)}${hex(b)}`,
    rgb: [r, g, b],
  }));
}
