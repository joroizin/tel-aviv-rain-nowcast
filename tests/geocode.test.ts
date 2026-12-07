/** Tests for the Nominatim address search (network mocked). */

import { describe, expect, it, vi } from "vitest";
import { isInRadarCoverage } from "../src/engine/geo";
import { buildSearchUrl, formatPlaceLabel, searchAddress } from "../src/geocode";

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mockFetch = (body: unknown, status = 200) => vi.fn(async () => jsonResponse(body, status)) as unknown as typeof fetch;
const FAST = { minIntervalMs: 0 };

describe("radar coverage", () => {
  it("accepts points across Israel and rejects points off the radar image", () => {
    expect(isInRadarCoverage(32.0752, 34.7751)).toBe(true); // Tel Aviv
    expect(isInRadarCoverage(32.794, 34.9896)).toBe(true); // Haifa
    expect(isInRadarCoverage(29.5577, 34.9519)).toBe(true); // Eilat
    expect(isInRadarCoverage(48.8566, 2.3522)).toBe(false); // Paris
    expect(isInRadarCoverage(35.1856, 33.3823)).toBe(false); // Nicosia
    expect(isInRadarCoverage(NaN, 34.8)).toBe(false);
  });
});

describe("search URL", () => {
  it("asks for one result inside radar coverage in the UI language", () => {
    const url = new URL(buildSearchUrl("הרצל 16 חיפה", "he"));
    expect(url.origin + url.pathname).toBe("https://nominatim.openstreetmap.org/search");
    expect(url.searchParams.get("q")).toBe("הרצל 16 חיפה");
    expect(url.searchParams.get("format")).toBe("jsonv2");
    expect(url.searchParams.get("limit")).toBe("1");
    expect(url.searchParams.get("accept-language")).toBe("he");
    expect(url.searchParams.get("bounded")).toBe("1");
    expect(url.searchParams.get("viewbox")).toBe("31.85,34.45,37.75,29.5");
  });
});

describe("place labels", () => {
  it("uses street and house number with the town", () => {
    expect(formatPlaceLabel({ lat: "0", lon: "0", name: "", address: { road: "Herzl", house_number: "16", city: "Haifa" } })).toBe(
      "Herzl 16, Haifa"
    );
  });

  it("prefers the place name and does not repeat the town", () => {
    expect(formatPlaceLabel({ lat: "0", lon: "0", name: "Sarona Market", address: { road: "Aluf Kalman Magen", city: "Tel Aviv-Yafo" } })).toBe(
      "Sarona Market, Tel Aviv-Yafo"
    );
    expect(formatPlaceLabel({ lat: "0", lon: "0", name: "Be'er Sheva", address: { city: "Be'er Sheva" } })).toBe("Be'er Sheva");
  });

  it("labels a street address by the address, not by the business found there", () => {
    const school = { lat: "0", lon: "0", name: "HaReali, Hadar", address: { road: "Herzl", house_number: "16", city: "Haifa" } };
    expect(formatPlaceLabel(school, "Herzl 16, Haifa")).toBe("Herzl 16, Haifa");
    expect(formatPlaceLabel(school, "HaReali school Haifa")).toBe("HaReali, Hadar, Haifa");
    // "3" inside another number is not a request for house number 3
    const market = { lat: "0", lon: "0", name: "Sarona Market", address: { road: "Kalman Magen", house_number: "3", city: "Tel Aviv" } };
    expect(formatPlaceLabel(market, "Sarona Market 2030")).toBe("Sarona Market, Tel Aviv");
  });

  it("falls back to the display name and trims long labels", () => {
    expect(formatPlaceLabel({ lat: "0", lon: "0", display_name: "Somewhere, Negev, Israel" })).toBe("Somewhere, Negev");
    const long = formatPlaceLabel({ lat: "0", lon: "0", name: "A".repeat(100) });
    expect(long).toHaveLength(60);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("searchAddress", () => {
  const haifa = { lat: "32.8103", lon: "34.9956", name: "", address: { road: "Herzl", house_number: "16", city: "Haifa" } };

  it("returns the top match as a place", async () => {
    const fetchFn = mockFetch([haifa]);
    expect(await searchAddress("Herzl 16 Haifa", "en", { fetchFn, ...FAST })).toEqual({
      lat: 32.8103,
      lon: 34.9956,
      label: "Herzl 16, Haifa",
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("answers a repeated query from the cache", async () => {
    const fetchFn = mockFetch([haifa]);
    await searchAddress("Cached Street 1", "en", { fetchFn, ...FAST });
    await searchAddress("  cached   street 1 ", "en", { fetchFn, ...FAST });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("returns null when nothing matches or the match is off the radar", async () => {
    expect(await searchAddress("Nowhere 999", "en", { fetchFn: mockFetch([]), ...FAST })).toBeNull();
    const paris = { lat: "48.8566", lon: "2.3522", name: "Paris" };
    expect(await searchAddress("Paris", "en", { fetchFn: mockFetch([paris]), ...FAST })).toBeNull();
    expect(await searchAddress("   ", "en", { fetchFn: mockFetch([haifa]), ...FAST })).toBeNull();
  });

  it("rejects when the geocoder is unavailable", async () => {
    await expect(searchAddress("Rate limited", "en", { fetchFn: mockFetch({}, 429), ...FAST })).rejects.toThrow(/HTTP 429/);
  });

  it("spaces requests out to respect the one-per-second policy", async () => {
    const times: number[] = [];
    const fetchFn = vi.fn(async () => {
      times.push(Date.now());
      return jsonResponse([haifa]);
    }) as unknown as typeof fetch;
    await searchAddress("Spacing A", "en", { fetchFn, minIntervalMs: 120 });
    await searchAddress("Spacing B", "en", { fetchFn, minIntervalMs: 120 });
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(110);
  });
});
