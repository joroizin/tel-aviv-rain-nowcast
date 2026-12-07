/**
 * Nowcast service: fetches the IMS radar manifest and frames (through the same-origin
 * proxy), caches decoded frames and the motion field, and assembles the response the UI
 * renders. Runs inside a Web Worker in the browser; `fetchFn` and `now` are injectable
 * for tests.
 */

import type { NowcastResponse, RadarFrameInfo } from "../types";
import {
  FORECAST_OVERLAY_STEPS,
  IMS_FILE_PREFIX,
  IMS_MANIFEST_PATH,
  LAT_RANGE,
  LON_RANGE,
  MANIFEST_CACHE_TTL_SEC,
  MAX_CACHED_FRAMES,
  NOWCAST_HISTORY_FRAMES,
  OBSERVED_ANIMATION_FRAMES,
  RADAR_BOUNDS,
  boundsToLeaflet,
  type GeoBounds,
} from "./config";
import { decodeRadarImage, encodeRainFieldToRgba } from "./decoder";
import { advectRainField, forecastPoint, overlayThreshold } from "./forecast";
import { isWithinBounds } from "./geo";
import { analyzeMotion, type DecodedRadarFrame, type MotionAnalysis, type RadarFrameMeta } from "./motion";
import { encodePng } from "./png";
import { israelHHMM, israelIso, parseIsraelTime } from "./time";

/** A forecast overlay image, keyed by the id of the radar frame entry it belongs to. */
export interface ForecastOverlay {
  frameId: string;
  png: Uint8Array;
}

export interface NowcastResult {
  /** Forecast entries in `radar_frames` have an empty url; the caller fills it from `overlays`. */
  response: NowcastResponse;
  overlays: ForecastOverlay[];
}

export interface ServiceOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
}

interface Manifest {
  product: string;
  frames: RadarFrameMeta[];
  fetchedAt: number;
}

/** IMSRadar4GIS file names end in a status code; only "_0" frames are valid scans. */
function statusCode(product: string, filePath: string): string {
  if (product !== "IMSRadar") return "0";
  const base = filePath.slice(filePath.lastIndexOf("/") + 1);
  const parts = base.replace(/\.[^.]*$/, "").split("_");
  return parts.length >= 3 ? parts[parts.length - 1] : "0";
}

/** Pick the active product from the IMS manifest and list its valid frames, oldest first. */
export function parseManifest(payload: unknown): { product: string; frames: RadarFrameMeta[] } {
  const root = (payload ?? {}) as Record<string, unknown>;
  const data = (root.data ?? root) as Record<string, unknown>;
  const types = (data.types ?? {}) as Record<string, unknown>;

  const parseProduct = (product: string): RadarFrameMeta[] => {
    const items = Array.isArray(types[product]) ? (types[product] as Array<Record<string, unknown>>) : [];
    const frames: RadarFrameMeta[] = [];
    for (const item of items) {
      const filePath = typeof item.file_name === "string" ? item.file_name : "";
      if (!filePath || statusCode(product, filePath) !== "0") continue;
      let epochMs: number;
      try {
        epochMs = parseIsraelTime(String(item.forecast_time));
      } catch {
        continue;
      }
      frames.push({
        id: String(item.id ?? filePath),
        product,
        timestampIso: israelIso(epochMs),
        epochSec: epochMs / 1000,
        filePath,
      });
    }
    return frames.sort((a, b) => a.epochSec - b.epochSec);
  };

  // Prefer the GIS rain radar; fall back to the composite during radar maintenance
  const gis = parseProduct("IMSRadar");
  if (gis.length >= 2) return { product: "IMSRadar", frames: gis };
  const composite = parseProduct("radar");
  if (composite.length) return { product: "radar", frames: composite };
  return { product: "IMSRadar", frames: gis };
}

/** Same-origin URL of an IMS image, served by the proxy Worker. */
export function proxiedFileUrl(filePath: string): string {
  return IMS_FILE_PREFIX + (filePath.startsWith("/") ? filePath : `/${filePath}`);
}

export class NowcastService {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private manifest: Manifest | null = null;
  private manifestRequest: Promise<Manifest> | null = null;
  private readonly frames = new Map<string, Promise<DecodedRadarFrame>>();
  private motion: { key: string; value: Promise<MotionAnalysis> } | null = null;
  private overlays: { key: string; value: Promise<Array<{ lead: number; png: Uint8Array }>> } | null = null;

  constructor(options: ServiceOptions = {}) {
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  private async getManifest(forceRefresh: boolean): Promise<Manifest> {
    const fresh = this.manifest && this.now() - this.manifest.fetchedAt < MANIFEST_CACHE_TTL_SEC * 1000;
    if (!forceRefresh && fresh && this.manifest!.frames.length) return this.manifest!;
    if (this.manifestRequest) return this.manifestRequest;

    this.manifestRequest = (async () => {
      let res: Response;
      try {
        res = await this.fetchFn(IMS_MANIFEST_PATH, { cache: forceRefresh ? "no-cache" : "default" });
      } catch (err) {
        throw new Error(`Failed to fetch live radar data from ims.gov.il: ${err instanceof Error ? err.message : err}`);
      }
      if (!res.ok) throw new Error(`Failed to fetch live radar data from ims.gov.il (HTTP ${res.status})`);
      const parsed = parseManifest(await res.json());
      this.manifest = { ...parsed, fetchedAt: this.now() };
      return this.manifest;
    })();
    try {
      return await this.manifestRequest;
    } finally {
      this.manifestRequest = null;
    }
  }

  private getFrame(meta: RadarFrameMeta): Promise<DecodedRadarFrame> {
    const cached = this.frames.get(meta.filePath);
    if (cached) {
      // Refresh recency
      this.frames.delete(meta.filePath);
      this.frames.set(meta.filePath, cached);
      return cached;
    }
    const request = (async () => {
      const res = await this.fetchFn(proxiedFileUrl(meta.filePath));
      if (!res.ok) throw new Error(`IMS radar fetch error (HTTP ${res.status})`);
      const field = await decodeRadarImage(new Uint8Array(await res.arrayBuffer()));
      return { meta, width: field.width, height: field.height, rain: field.rain };
    })();
    this.frames.set(meta.filePath, request);
    request.catch(() => {
      if (this.frames.get(meta.filePath) === request) this.frames.delete(meta.filePath);
    });
    while (this.frames.size > MAX_CACHED_FRAMES) this.frames.delete(this.frames.keys().next().value!);
    return request;
  }

  private async getMotion(forceRefresh: boolean): Promise<{ motion: MotionAnalysis; manifest: Manifest; key: string }> {
    const manifest = await this.getManifest(forceRefresh);
    const selected = manifest.frames.slice(-NOWCAST_HISTORY_FRAMES);
    if (!selected.length) throw new Error("No active IMS radar frames are currently available.");

    const latest = selected[selected.length - 1];
    const key = `${manifest.product}:${latest.id}`;
    if (this.motion?.key !== key) {
      const bounds: GeoBounds = RADAR_BOUNDS[manifest.product] ?? RADAR_BOUNDS.IMSRadar;
      const value = (async () => {
        const settled = await Promise.allSettled(selected.map((meta) => this.getFrame(meta)));
        const last = settled[settled.length - 1];
        // The latest scan is essential; older frames that fail to load are skipped
        if (last.status === "rejected") throw last.reason;
        const decoded = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
        return analyzeMotion(decoded, manifest.product, bounds);
      })();
      const entry = { key, value };
      this.motion = entry;
      value.catch(() => {
        if (this.motion === entry) this.motion = null;
      });
    }
    return { motion: await this.motion.value, manifest, key };
  }

  /** Advected radar PNGs (+5..+30 min) for the current motion field, generated once per scan. */
  private getOverlays(key: string, motion: MotionAnalysis): Promise<Array<{ lead: number; png: Uint8Array }>> {
    if (this.overlays?.key !== key) {
      const value = (async () => {
        const out: Array<{ lead: number; png: Uint8Array }> = [];
        for (const lead of FORECAST_OVERLAY_STEPS) {
          const rain = advectRainField(motion, lead);
          const rgba = encodeRainFieldToRgba(rain, overlayThreshold(motion, lead));
          out.push({ lead, png: await encodePng(rgba, motion.width, motion.height) });
        }
        return out;
      })();
      const entry = { key, value };
      this.overlays = entry;
      value.catch(() => {
        if (this.overlays === entry) this.overlays = null;
      });
    }
    return this.overlays.value;
  }

  async getNowcast(lat: number, lon: number, forceRefresh = false): Promise<NowcastResult> {
    const inRange = (v: number, [lo, hi]: [number, number]) => Number.isFinite(v) && v >= lo && v <= hi;
    if (!inRange(lat, LAT_RANGE) || !inRange(lon, LON_RANGE)) {
      throw new Error("Requested coordinates are outside IMS radar coverage bounds.");
    }

    const { motion, manifest, key } = await this.getMotion(forceRefresh);
    if (!isWithinBounds(lat, lon, motion.bounds)) {
      throw new Error("Requested coordinates are outside IMS radar coverage bounds.");
    }

    const result = forecastPoint(motion, lat, lon, this.now());
    const overlayPngs = await this.getOverlays(key, motion);

    // Animation timeline: ~60 min of observed frames, then the predicted frames
    const radarFrames: RadarFrameInfo[] = manifest.frames.slice(-OBSERVED_ANIMATION_FRAMES).map((meta) => ({
      id: meta.id,
      kind: "observed",
      lead_minutes: 0,
      timestamp_iso: meta.timestampIso,
      time_hhmm: israelHHMM(meta.epochSec * 1000),
      url: proxiedFileUrl(meta.filePath),
    }));
    const overlays: ForecastOverlay[] = [];
    for (const { lead, png } of overlayPngs) {
      const predictedMs = (motion.latestEpochSec + lead * 60) * 1000;
      const frameId = `forecast-${motion.latestFrameId}-${lead}`;
      radarFrames.push({
        id: frameId,
        kind: "forecast",
        lead_minutes: lead,
        timestamp_iso: israelIso(predictedMs),
        time_hhmm: israelHHMM(predictedMs),
        url: "",
      });
      overlays.push({ frameId, png });
    }

    const response: NowcastResponse = {
      location: { lat: result.lat, lon: result.lon, pixel_x: result.pixelX, pixel_y: result.pixelY },
      meta: {
        source: "Israel Meteorological Service (ims.gov.il)",
        product: result.product,
        generated_at_iso: result.generatedAtIso,
        latest_radar_time_iso: result.latestRadarTimeIso,
        radar_lag_minutes: result.radarLagMinutes,
        cadence_minutes: result.cadenceMinutes,
        frames_analyzed: result.framesAnalyzed,
        has_active_rain: motion.hasActiveRain,
        bounds: boundsToLeaflet(motion.bounds),
        image_size: [motion.width, motion.height],
      },
      storm_motion: result.stormMotion,
      summary: result.summary,
      minutes: result.minutes,
      upstream_track: result.upstreamTrack,
      downstream_track: result.downstreamTrack,
      radar_frames: radarFrames,
    };
    return { response, overlays };
  }
}
