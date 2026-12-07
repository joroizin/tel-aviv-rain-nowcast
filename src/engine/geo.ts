/** Web Mercator (EPSG:3857) projection matching Leaflet's L.imageOverlay. */

import { LAT_RANGE, LON_RANGE, RADAR_BOUNDS, type GeoBounds } from "./config";

const EARTH_RADIUS_KM = 6378.137;
const DEG = Math.PI / 180;

function mercatorY(latDeg: number): number {
  const lat = Math.max(-85.05112878, Math.min(85.05112878, latDeg)) * DEG;
  return Math.log(Math.tan(Math.PI / 4 + lat / 2));
}

function invMercatorY(my: number): number {
  return (2 * Math.atan(Math.exp(my)) - Math.PI / 2) / DEG;
}

/** WGS84 (lat, lon) to floating-point image pixel [x, y]. */
export function latLonToPixel(
  lat: number,
  lon: number,
  bounds: GeoBounds,
  width: number,
  height: number
): [number, number] {
  const xFrac = (lon - bounds.west) / (bounds.east - bounds.west);
  const myN = mercatorY(bounds.north);
  const myS = mercatorY(bounds.south);
  const yFrac = (myN - mercatorY(lat)) / (myN - myS);
  return [xFrac * (width - 1), yFrac * (height - 1)];
}

/** Inverse of latLonToPixel: image pixel (x, y) to [lat, lon]. */
export function pixelToLatLon(
  x: number,
  y: number,
  bounds: GeoBounds,
  width: number,
  height: number
): [number, number] {
  const xFrac = x / (width - 1);
  const yFrac = y / (height - 1);
  const lon = bounds.west + xFrac * (bounds.east - bounds.west);
  const myN = mercatorY(bounds.north);
  const myS = mercatorY(bounds.south);
  return [invMercatorY(myN - yFrac * (myN - myS)), lon];
}

/** Local [km per px in x, km per px in y] at the given latitude. */
export function kmPerPixel(
  lat: number,
  bounds: GeoBounds,
  width: number,
  height: number
): [number, number] {
  const kmX = ((bounds.east - bounds.west) * DEG * EARTH_RADIUS_KM * Math.cos(lat * DEG)) / (width - 1);
  const [, y0] = latLonToPixel(lat, (bounds.west + bounds.east) / 2, bounds, width, height);
  const [latPlus] = pixelToLatLon((width - 1) / 2, y0 - 1, bounds, width, height);
  const kmY = Math.abs(latPlus - lat) * DEG * EARTH_RADIUS_KM;
  return [kmX, kmY];
}

export function isWithinBounds(lat: number, lon: number, bounds: GeoBounds, marginDeg = 0.05): boolean {
  return (
    bounds.south + marginDeg <= lat &&
    lat <= bounds.north - marginDeg &&
    bounds.west + marginDeg <= lon &&
    lon <= bounds.east - marginDeg
  );
}

/** Whether a forecast can be made for this point (inside the IMS radar image, off its edges). */
export function isInRadarCoverage(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= LAT_RANGE[0] &&
    lat <= LAT_RANGE[1] &&
    lon >= LON_RANGE[0] &&
    lon <= LON_RANGE[1] &&
    isWithinBounds(lat, lon, RADAR_BOUNDS.IMSRadar)
  );
}

const COMPASS: Array<[string, string]> = [
  ["N", "צפון"],
  ["NE", "צפון-מזרח"],
  ["E", "מזרח"],
  ["SE", "דרום-מזרח"],
  ["S", "דרום"],
  ["SW", "דרום-מערב"],
  ["W", "מערב"],
  ["NW", "צפון-מערב"],
];

/** Clockwise bearing from North (0 = N, 90 = E) to [EN, HE] 8-wind compass names. */
export function bearingToCompass(deg: number): [string, string] {
  const d = ((deg % 360) + 360) % 360;
  return COMPASS[Math.floor((d + 22.5) / 45) % 8];
}
