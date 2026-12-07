/**
 * Address search with OpenStreetMap's Nominatim geocoder, called straight from the browser.
 *
 * Nominatim's usage policy shapes this module: searches run only when the user submits
 * (no search-as-you-type), at most one request per second, and repeated queries are
 * answered from a local cache. https://operations.osmfoundation.org/policies/nominatim/
 */

import { LAT_RANGE, LON_RANGE } from "./engine/config";
import { isInRadarCoverage } from "./engine/geo";
import type { Language } from "./types";

const ENDPOINT = "https://nominatim.openstreetmap.org/search";
const MIN_INTERVAL_MS = 1100;
const MAX_LABEL_LENGTH = 60;

export interface Place {
  lat: number;
  lon: number;
  /** Short human-readable name, e.g. "Herzl 16, Haifa". */
  label: string;
}

/** The fields of a Nominatim `jsonv2` search result that we read. */
export interface NominatimResult {
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  address?: Record<string, string | undefined>;
}

export interface SearchOptions {
  fetchFn?: typeof fetch;
  minIntervalMs?: number;
}

/** Search URL restricted to the area the IMS radar covers. */
export function buildSearchUrl(query: string, lang: Language): string {
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    limit: "1",
    addressdetails: "1",
    "accept-language": lang,
    // west,north,east,south
    viewbox: `${LON_RANGE[0]},${LAT_RANGE[1]},${LON_RANGE[1]},${LAT_RANGE[0]}`,
    bounded: "1",
  });
  return `${ENDPOINT}?${params}`;
}

/**
 * Condense a result into "<place or street>, <town>".
 *
 * A street address often resolves to whatever business or school sits there. When the
 * query itself contained the house number, the street address is the clearer label.
 */
export function formatPlaceLabel(result: NominatimResult, query = ""): string {
  const address = result.address ?? {};
  const street = address.road
    ? address.house_number
      ? `${address.road} ${address.house_number}`
      : address.road
    : undefined;
  const town =
    address.city ?? address.town ?? address.village ?? address.municipality ?? address.suburb ?? address.county;
  const askedForHouse =
    !!address.road && !!address.house_number && query.split(/[^\p{L}\p{N}]+/u).includes(address.house_number);
  const name = result.name?.replace(/\s+/g, " ").trim();
  const primary = askedForHouse ? street : name || street;

  const parts = [primary, town].filter((part, i, all): part is string => !!part && all.indexOf(part) === i);
  const label = parts.length
    ? parts.join(", ")
    : (result.display_name ?? "").split(",").slice(0, 2).join(",").trim();
  return label.length > MAX_LABEL_LENGTH ? `${label.slice(0, MAX_LABEL_LENGTH - 1).trimEnd()}…` : label;
}

const cache = new Map<string, Place | null>();
let lastRequestAt = 0;

/**
 * Look up an address or place name. Resolves to null when nothing inside radar coverage
 * matches, and rejects when the geocoder cannot be reached.
 */
export async function searchAddress(query: string, lang: Language, options: SearchOptions = {}): Promise<Place | null> {
  const text = query.trim().replace(/\s+/g, " ");
  if (!text) return null;
  const key = `${lang}:${text.toLowerCase()}`;
  const known = cache.get(key);
  if (known !== undefined) return known;

  const wait = lastRequestAt + (options.minIntervalMs ?? MIN_INTERVAL_MS) - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAt = Date.now();

  const fetchFn = options.fetchFn ?? fetch;
  const res = await fetchFn(buildSearchUrl(text, lang), { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Address search failed (HTTP ${res.status})`);
  const results = (await res.json()) as NominatimResult[];

  let place: Place | null = null;
  const top = Array.isArray(results) ? results[0] : undefined;
  if (top) {
    const lat = Number(top.lat);
    const lon = Number(top.lon);
    if (isInRadarCoverage(lat, lon)) place = { lat, lon, label: formatPlaceLabel(top, text) || text };
  }
  cache.set(key, place);
  return place;
}
