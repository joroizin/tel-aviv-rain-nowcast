/**
 * Golden test: runs the whole browser-side pipeline (manifest -> PNG decode -> motion ->
 * forecast -> overlays) on real IMS radar frames and compares it with the outputs the
 * original Python/OpenCV prototype produced for the same frames. See
 * fixtures/ims-2026-12-06/README.md for where the fixtures come from.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decodeRadarImage } from "../src/engine/decoder";
import { decodePng } from "../src/engine/png";
import { NowcastService } from "../src/engine/service";

const FIXTURES = fileURLToPath(new URL("./fixtures/ims-2026-12-06/", import.meta.url));
const expected = JSON.parse(readFileSync(`${FIXTURES}expected.json`, "utf8"));
const manifest = JSON.parse(readFileSync(`${FIXTURES}manifest.json`, "utf8"));

/** Stand-in for the Cloudflare proxy, served from the fixture folder. */
const fetchFixture = (async (input: RequestInfo | URL) => {
  const path = String(input);
  if (path === "/api/ims/manifest") return new Response(JSON.stringify(manifest));
  if (path.startsWith("/api/ims/file/")) {
    return new Response(new Uint8Array(readFileSync(FIXTURES + path.slice(path.lastIndexOf("/") + 1))));
  }
  return new Response("not found", { status: 404 });
}) as typeof fetch;

describe("parity with the Python/OpenCV prototype on real radar frames", () => {
  it("decodes IMS palette PNGs to the same rain field", async () => {
    for (const [i, item] of manifest.data.types.IMSRadar.entries()) {
      const name = item.file_name.slice(item.file_name.lastIndexOf("/") + 1);
      const field = await decodeRadarImage(new Uint8Array(readFileSync(FIXTURES + name)));
      expect([field.width, field.height]).toEqual([940, 940]);
      let sum = 0;
      let count = 0;
      for (const v of field.rain) {
        sum += v;
        if (v > 0) count++;
      }
      expect(count).toBe(expected.frames[i].rain_count);
      expect(sum).toBeCloseTo(expected.frames[i].rain_sum, 0);
    }
  });

  it("reproduces the reference forecasts", async () => {
    const service = new NowcastService({ fetchFn: fetchFixture, now: () => expected.now_ms });

    for (const point of expected.points) {
      const { response, overlays } = await service.getNowcast(point.lat, point.lon);

      expect(response.meta.frames_analyzed).toBe(point.frames_analyzed);
      expect(response.meta.radar_lag_minutes).toBe(point.radar_lag_minutes);
      expect(response.meta.cadence_minutes).toBe(point.cadence_minutes);
      expect(response.meta.has_active_rain).toBe(expected.motion.has_active_rain);
      expect(response.meta.image_size).toEqual([940, 940]);
      expect(response.location.pixel_x).toBeCloseTo(point.pixel_x, 2);
      expect(response.location.pixel_y).toBeCloseTo(point.pixel_y, 2);

      // Storm motion
      expect(response.storm_motion.detected).toBe(point.storm_motion.detected);
      expect(Math.abs(response.storm_motion.speed_kmh - point.storm_motion.speed_kmh)).toBeLessThanOrEqual(0.11);
      expect(Math.abs(response.storm_motion.moving_to_deg - point.storm_motion.moving_to_deg)).toBeLessThanOrEqual(0.11);
      expect(response.storm_motion.moving_to_en).toBe(point.storm_motion.moving_to_en);
      expect(response.storm_motion.coming_from_he).toBe(point.storm_motion.coming_from_he);

      // Minute-by-minute forecast: probabilities within one percentage point
      expect(response.minutes).toHaveLength(point.minutes.length);
      response.minutes.forEach((minute, k) => {
        const ref = point.minutes[k];
        expect(minute.time_iso).toBe(ref.time_iso);
        expect(minute.time_hhmm).toBe(ref.time_hhmm);
        expect(Math.abs(minute.probability - ref.probability)).toBeLessThanOrEqual(1);
        expect(Math.abs(minute.prob_moderate - ref.prob_moderate)).toBeLessThanOrEqual(1);
        expect(Math.abs(minute.prob_heavy - ref.prob_heavy)).toBeLessThanOrEqual(1);
        expect(Math.abs(minute.expected_mmh - ref.expected_mmh)).toBeLessThanOrEqual(0.011);
        expect(Math.abs(minute.peak_mmh - ref.peak_mmh)).toBeLessThanOrEqual(0.011);
      });

      // Headline summary
      expect(response.summary.status_code).toBe(point.summary.status_code);
      expect(response.summary.rain_starts_in_min).toBe(point.summary.rain_starts_in_min);
      expect(response.summary.rain_stops_in_min).toBe(point.summary.rain_stops_in_min);
      expect(Math.abs(response.summary.max_probability - point.summary.max_probability)).toBeLessThanOrEqual(1);
      expect(Math.abs(response.summary.expected_total_mm_30m - point.summary.expected_total_mm_30m)).toBeLessThanOrEqual(0.011);

      // Trajectories within ~20 m
      expect(response.upstream_track).toHaveLength(point.upstream_track.length);
      response.upstream_track.forEach((p, k) => {
        expect(Math.abs(p.lat - point.upstream_track[k].lat)).toBeLessThan(2e-4);
        expect(Math.abs(p.lon - point.upstream_track[k].lon)).toBeLessThan(2e-4);
      });

      // Animation timeline: observed frames via the proxy, then six forecast overlays
      const observed = response.radar_frames.filter((f) => f.kind === "observed");
      const forecast = response.radar_frames.filter((f) => f.kind === "forecast");
      expect(observed).toHaveLength(7);
      expect(observed[6].url).toBe(
        "/api/ims/file/sites/default/files/ims_data/map_images/IMSRadar4GIS/IMSRadar4GIS_202612061650_0.png"
      );
      expect(observed[6].time_hhmm).toBe("16:50");
      expect(forecast.map((f) => f.lead_minutes)).toEqual([5, 10, 15, 20, 25, 30]);
      expect(forecast.map((f) => f.time_hhmm)).toEqual(["16:55", "17:00", "17:05", "17:10", "17:15", "17:20"]);
      expect(overlays.map((o) => o.frameId)).toEqual(forecast.map((f) => f.id));
    }

    // Overlays are valid radar-sized PNGs with rain in them
    const { overlays } = await service.getNowcast(expected.points[0].lat, expected.points[0].lon);
    for (const overlay of overlays) {
      const image = await decodePng(overlay.png);
      expect([image.width, image.height]).toEqual([940, 940]);
      let opaque = 0;
      for (let i = 3; i < image.rgba.length; i += 4) if (image.rgba[i]) opaque++;
      expect(opaque).toBeGreaterThan(10_000);
    }
  }, 60_000);

  it("rejects coordinates outside radar coverage", async () => {
    const service = new NowcastService({ fetchFn: fetchFixture, now: () => expected.now_ms });
    await expect(service.getNowcast(40, 34.8)).rejects.toThrow(/outside IMS radar coverage/);
  });
});
