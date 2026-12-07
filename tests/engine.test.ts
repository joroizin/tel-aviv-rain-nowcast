/** Unit tests for georeferencing, IMS colorbar decoding, time handling and the nowcast engine. */

import { describe, expect, it } from "vitest";
import { DEFAULT_LOCATION, IMS_COLORBAR_STOPS, RADAR_BOUNDS } from "../src/engine/config";
import { decodeRadarImage, encodeRainFieldToRgba, rgbToRainMmh } from "../src/engine/decoder";
import { advectRainField, forecastPoint } from "../src/engine/forecast";
import { kmPerPixel, latLonToPixel, pixelToLatLon } from "../src/engine/geo";
import { analyzeMotion, type DecodedRadarFrame } from "../src/engine/motion";
import { decodePng, encodePng } from "../src/engine/png";
import { parseManifest } from "../src/engine/service";
import { israelHHMM, israelIso, parseIsraelTime } from "../src/engine/time";

const SIZE = 940;
const BOUNDS = RADAR_BOUNDS.IMSRadar;
const T_LATEST_MS = parseIsraelTime("2026-12-06 12:00:00");

function frame(index: number, offsetMin: number, rain: Float32Array): DecodedRadarFrame {
  const epochMs = T_LATEST_MS + offsetMin * 60000;
  return {
    meta: {
      id: `synth-${index}`,
      product: "IMSRadar",
      timestampIso: israelIso(epochMs),
      epochSec: epochMs / 1000,
      filePath: `/synth_${index}_0.png`,
    },
    width: SIZE,
    height: SIZE,
    rain,
  };
}

/** Six 5-minute frames of a circular rain cell moving toward Dizengoff Center. */
function syntheticStorm(vx: number, vy: number, arrivalMin: number, peakMmh: number, radiusPx: number) {
  const [tx, ty] = latLonToPixel(DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lon, BOUNDS, SIZE, SIZE);
  return [-25, -20, -15, -10, -5, 0].map((offsetMin, index) => {
    // At the latest frame the cell centre is `arrivalMin` minutes upstream of the target
    const timeToHit = arrivalMin - offsetMin;
    const cx = tx - vx * timeToHit;
    const cy = ty - vy * timeToHit;
    const rain = new Float32Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const value = peakMmh * Math.exp((-0.5 * ((x - cx) ** 2 + (y - cy) ** 2)) / radiusPx ** 2);
        if (value >= 0.1) rain[y * SIZE + x] = value;
      }
    }
    return frame(index, offsetMin, rain);
  });
}

describe("geo", () => {
  it("round-trips Web Mercator pixels at Dizengoff Center", () => {
    const [x, y] = latLonToPixel(DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lon, BOUNDS, SIZE, SIZE);
    const [lat, lon] = pixelToLatLon(x, y, BOUNDS, SIZE, SIZE);
    expect(lat).toBeCloseTo(DEFAULT_LOCATION.lat, 6);
    expect(lon).toBeCloseTo(DEFAULT_LOCATION.lon, 6);
    // Dizengoff Center sits near the middle of the 940x940 radar image
    expect(x).toBeGreaterThan(400);
    expect(x).toBeLessThan(520);
    expect(y).toBeGreaterThan(400);
    expect(y).toBeLessThan(520);

    const [kmX, kmY] = kmPerPixel(DEFAULT_LOCATION.lat, BOUNDS, SIZE, SIZE);
    expect(kmX).toBeGreaterThan(0.55);
    expect(kmX).toBeLessThan(0.68);
    expect(kmY).toBeGreaterThan(0.55);
    expect(kmY).toBeLessThan(0.68);
  });
});

describe("time", () => {
  it("parses IMS timestamps as Israel local time in winter and summer", () => {
    expect(parseIsraelTime("2026-12-06 16:50:00")).toBe(Date.UTC(2026, 11, 6, 14, 50, 0));
    expect(parseIsraelTime("2026-07-01 16:50:00")).toBe(Date.UTC(2026, 6, 1, 13, 50, 0));
    expect(israelIso(Date.UTC(2026, 11, 6, 14, 50, 0))).toBe("2026-12-06T16:50:00+02:00");
    expect(israelIso(Date.UTC(2026, 6, 1, 13, 50, 0))).toBe("2026-07-01T16:50:00+03:00");
    expect(israelHHMM(Date.UTC(2026, 11, 6, 22, 5, 0))).toBe("00:05");
  });
});

describe("radar image decoding", () => {
  it("maps every colorbar stop back to its rain rate", () => {
    for (const [rate, [r, g, b]] of IMS_COLORBAR_STOPS) {
      expect(Math.abs(rgbToRainMmh(r, g, b) - rate) / rate).toBeLessThan(0.05);
    }
    // Colours far from the colorbar (e.g. grey map furniture) are not rain
    expect(rgbToRainMmh(128, 128, 128)).toBe(0);
  });

  it("round-trips a rain grid through PNG encode and decode", async () => {
    const grid = new Float32Array(64 * 64);
    for (let y = 20; y < 40; y++) for (let x = 20; x < 40; x++) grid[y * 64 + x] = 6.0;
    const png = await encodePng(encodeRainFieldToRgba(grid), 64, 64);
    expect(Array.from(png.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const image = await decodePng(png);
    expect([image.width, image.height]).toEqual([64, 64]);
    expect(image.rgba[(5 * 64 + 5) * 4 + 3]).toBe(0);

    const decoded = await decodeRadarImage(png);
    expect(decoded.rain[5 * 64 + 5]).toBe(0);
    expect(decoded.rain[30 * 64 + 30]).toBeGreaterThanOrEqual(4.5);
    expect(decoded.rain[30 * 64 + 30]).toBeLessThanOrEqual(7.5);
  });
});

describe("manifest", () => {
  const item = (id: string, time: string, file: string) => ({ id, forecast_time: time, file_name: file });
  const gis = (stamp: string, status = 0) => `/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_${stamp}_${status}.png`;

  it("keeps valid GIS radar frames in time order", () => {
    const parsed = parseManifest({
      data: {
        types: {
          IMSRadar: [
            item("3", "2026-12-06 16:50:00", gis("202612061650")),
            item("1", "2026-12-06 16:40:00", gis("202612061640")),
            item("2", "2026-12-06 16:45:00", gis("202612061645", 1)), // flagged scan
          ],
        },
      },
    });
    expect(parsed.product).toBe("IMSRadar");
    expect(parsed.frames.map((f) => f.id)).toEqual(["1", "3"]);
    expect(parsed.frames[1].timestampIso).toBe("2026-12-06T16:50:00+02:00");
  });

  it("falls back to the composite product during radar maintenance", () => {
    const parsed = parseManifest({
      data: {
        types: {
          IMSRadar: [item("1", "2026-12-06 16:40:00", gis("202612061640"))],
          radar: [item("9", "2026-12-06 16:40:00", "/sites/default/files/ims_data/map_images/radarComposite/radarComposite_202612061640.gif")],
        },
      },
    });
    expect(parsed.product).toBe("radar");
    expect(parsed.frames).toHaveLength(1);
  });
});

describe("nowcast", () => {
  it("forecasts a compact storm cell arriving in about 15 minutes", () => {
    // Moving east at 1.2 px/min (~44 km/h)
    const frames = syntheticStorm(1.2, 0.0, 15.0, 15.0, 5.0);
    const motion = analyzeMotion(frames, "IMSRadar", BOUNDS);
    expect(motion.hasActiveRain).toBe(true);

    const res = forecastPoint(motion, DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lon, T_LATEST_MS);
    expect(res.stormMotion.detected).toBe(true);
    expect(res.stormMotion.speed_kmh).toBeGreaterThanOrEqual(30);
    expect(res.stormMotion.speed_kmh).toBeLessThanOrEqual(58);
    expect(res.stormMotion.moving_to_en).toBe("E");
    expect(res.stormMotion.coming_from_en).toBe("W");

    // Dry right now, high probability around +15 min
    expect(res.minutes).toHaveLength(31);
    expect(res.minutes[0].probability).toBeLessThan(20);
    expect(res.summary.max_probability).toBeGreaterThanOrEqual(70);
    expect(res.summary.peak_minute).toBeGreaterThanOrEqual(12);
    expect(res.summary.peak_minute).toBeLessThanOrEqual(18);
    expect(res.summary.status_code).toBe("rain_starting");
    expect(res.upstreamTrack).toHaveLength(7);
    expect(res.minutes[0].time_hhmm).toBe("12:00");

    // The advected field should carry the cell over the target at +15 min
    const [tx, ty] = latLonToPixel(DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lon, BOUNDS, SIZE, SIZE);
    const at = (field: Float32Array) => field[Math.round(ty) * SIZE + Math.round(tx)];
    expect(at(motion.latestRain)).toBe(0);
    expect(at(advectRainField(motion, 15))).toBeGreaterThan(1);
  });

  it("stays at zero under clear sky", () => {
    const empty = new Float32Array(SIZE * SIZE);
    const frames = [-10, -5, 0].map((offsetMin, index) => frame(index, offsetMin, empty));
    const motion = analyzeMotion(frames, "IMSRadar", BOUNDS);
    expect(motion.hasActiveRain).toBe(false);

    const res = forecastPoint(motion, DEFAULT_LOCATION.lat, DEFAULT_LOCATION.lon, T_LATEST_MS);
    expect(res.summary.status_code).toBe("dry");
    expect(res.summary.max_probability).toBe(0);
    expect(res.minutes.every((m) => m.probability === 0)).toBe(true);
    expect(res.stormMotion.detected).toBe(false);
  });
});
