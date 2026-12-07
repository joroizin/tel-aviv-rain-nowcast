/**
 * Probabilistic 0-30 minute point nowcast and advected radar overlays.
 *
 * For every minute a 25-member velocity-perturbed ensemble traces the target point
 * backward through the motion field (semi-Lagrangian RK2) and samples the latest radar
 * frame under a Gaussian kernel whose width grows with lead time.
 */

import type { ForecastSummary, MinuteForecast, StormMotion, TrackPoint } from "../types";
import { NOWCAST_HORIZON_MINUTES } from "./config";
import { gaussianBlur, percentile, remapLinear, roundHalfEven } from "./cv";
import { classifyIntensity } from "./decoder";
import { bearingToCompass, kmPerPixel, latLonToPixel, pixelToLatLon } from "./geo";
import { RAIN_DETECT_THRESHOLD_MMH, type MotionAnalysis } from "./motion";
import { israelHHMM, israelIso } from "./time";

const MODERATE_THRESHOLD_MMH = 2.0;
const HEAVY_THRESHOLD_MMH = 10.0;

/** 5x5 Gauss-Hermite-like velocity perturbation grid in standard-deviation units. */
const PERTURB_OFFSETS = [-1.65, -0.8, 0.0, 0.8, 1.65];
const PERTURB_GRID: Array<[number, number, number]> = (() => {
  const w = PERTURB_OFFSETS.map((o) => Math.exp(-0.5 * o * o));
  const total = w.reduce((a, b) => a + b, 0);
  const grid: Array<[number, number, number]> = [];
  PERTURB_OFFSETS.forEach((ox, i) =>
    PERTURB_OFFSETS.forEach((oy, j) => grid.push([ox, oy, (w[i] / total) * (w[j] / total)]))
  );
  return grid;
})();

export interface PointNowcastResult {
  lat: number;
  lon: number;
  pixelX: number;
  pixelY: number;
  generatedAtIso: string;
  latestRadarTimeIso: string;
  radarLagMinutes: number;
  cadenceMinutes: number;
  framesAnalyzed: number;
  product: string;
  stormMotion: StormMotion;
  summary: ForecastSummary;
  minutes: MinuteForecast[];
  /** Where rain arriving in +5..+30 min currently is. */
  upstreamTrack: TrackPoint[];
  /** Where air currently overhead will be in +5..+30 min. */
  downstreamTrack: TrackPoint[];
}

const round = (x: number, digits: number) => Number(x.toFixed(digits));
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

function sampleBilinear(arr: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const fx = x - x0;
  const fy = y - y0;
  return (
    arr[y0 * w + x0] * (1 - fx) * (1 - fy) +
    arr[y0 * w + x1] * fx * (1 - fy) +
    arr[y1 * w + x0] * (1 - fx) * fy +
    arr[y1 * w + x1] * fx * fy
  );
}

interface PatchStats {
  pAny: number;
  pModerate: number;
  pHeavy: number;
  mean: number;
  p90: number;
}

const EMPTY_PATCH: PatchStats = { pAny: 0, pModerate: 0, pHeavy: 0, mean: 0, p90: 0 };

/** Gaussian-weighted rain statistics in a neighbourhood around (cx, cy). */
function sampleGaussianPatch(
  rain: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  sigmaPx: number
): PatchStats {
  const rad = Math.max(2, Math.ceil(2.6 * sigmaPx));
  const ix = roundHalfEven(cx);
  const iy = roundHalfEven(cy);
  const x0 = Math.max(0, ix - rad);
  const x1 = Math.min(w, ix + rad + 1);
  const y0 = Math.max(0, iy - rad);
  const y1 = Math.min(h, iy + rad + 1);
  if (x0 >= x1 || y0 >= y1) return EMPTY_PATCH;

  let anyRain = false;
  for (let y = y0; y < y1 && !anyRain; y++) {
    for (let x = x0; x < x1; x++) {
      if (rain[y * w + x] >= RAIN_DETECT_THRESHOLD_MMH) {
        anyRain = true;
        break;
      }
    }
  }
  if (!anyRain) return EMPTY_PATCH;

  const inv = -0.5 / Math.max(sigmaPx * sigmaPx, 0.25);
  const values = new Float32Array((x1 - x0) * (y1 - y0));
  let weightSum = 0;
  let pAny = 0;
  let pModerate = 0;
  let pHeavy = 0;
  let mean = 0;
  let k = 0;
  for (let y = y0; y < y1; y++) {
    const dy = y - cy;
    for (let x = x0; x < x1; x++) {
      const dx = x - cx;
      const weight = Math.exp(inv * (dx * dx + dy * dy));
      const value = rain[y * w + x];
      values[k++] = value;
      weightSum += weight;
      mean += weight * value;
      if (value >= RAIN_DETECT_THRESHOLD_MMH) pAny += weight;
      if (value >= MODERATE_THRESHOLD_MMH) pModerate += weight;
      if (value >= HEAVY_THRESHOLD_MMH) pHeavy += weight;
    }
  }
  if (weightSum <= 1e-8) return EMPTY_PATCH;
  return {
    pAny: pAny / weightSum,
    pModerate: pModerate / weightSum,
    pHeavy: pHeavy / weightSum,
    mean: mean / weightSum,
    p90: percentile(values, 90),
  };
}

/**
 * Midpoint (RK2) Lagrangian trace through the motion field. Positive dtMin traces
 * forward (downstream); negative traces backward (upstream).
 */
function rk2Trace(
  motion: MotionAnalysis,
  x0: number,
  y0: number,
  dtMin: number,
  dvx = 0,
  dvy = 0
): [number, number] {
  if (Math.abs(dtMin) < 1e-6) return [x0, y0];
  const { vx, vy, width: w, height: h } = motion;
  // Sub-steps of at most 5 min keep curved trajectories smooth
  const steps = Math.max(1, Math.ceil(Math.abs(dtMin) / 5));
  const stepDt = dtMin / steps;
  let x = x0;
  let y = y0;
  for (let s = 0; s < steps; s++) {
    const u0 = sampleBilinear(vx, w, h, x, y) + dvx;
    const v0 = sampleBilinear(vy, w, h, x, y) + dvy;
    const xm = x + 0.5 * stepDt * u0;
    const ym = y + 0.5 * stepDt * v0;
    x += stepDt * (sampleBilinear(vx, w, h, xm, ym) + dvx);
    y += stepDt * (sampleBilinear(vy, w, h, xm, ym) + dvy);
  }
  return [x, y];
}

/** Minute-by-minute (0..horizon) probabilistic rain forecast for (lat, lon). */
export function forecastPoint(
  motion: MotionAnalysis,
  lat: number,
  lon: number,
  nowMs: number = Date.now(),
  horizonMinutes: number = NOWCAST_HORIZON_MINUTES
): PointNowcastResult {
  const { width: w, height: h } = motion;
  // Align the timeline to the current whole minute
  const baseMinuteMs = Math.floor(nowMs / 60000) * 60000;

  // Clamp radar lag so stale or clock-skewed feeds still behave sensibly
  const radarLagMin = Math.min(15, Math.max(0, (nowMs / 1000 - motion.latestEpochSec) / 60));

  const [x0, y0] = latLonToPixel(lat, lon, motion.bounds, w, h);
  const [kmX, kmY] = kmPerPixel(lat, motion.bounds, w, h);

  // Local storm motion vector at the target
  const uLoc = sampleBilinear(motion.vx, w, h, x0, y0);
  const vLoc = sampleBilinear(motion.vy, w, h, x0, y0);
  const speedKmh = Math.hypot(uLoc * kmX, vLoc * kmY) * 60;
  const detected = motion.hasActiveRain && speedKmh >= 2.0;
  let movingToDeg = 0;
  let comingFromDeg = 0;
  let toNames: [string, string] = ["", ""];
  let fromNames: [string, string] = ["", ""];
  if (detected) {
    // Bearing of storm movement: 0 = north (-y), 90 = east (+x)
    movingToDeg = ((Math.atan2(uLoc * kmX, -vLoc * kmY) * 180) / Math.PI + 360) % 360;
    comingFromDeg = (movingToDeg + 180) % 360;
    toNames = bearingToCompass(movingToDeg);
    fromNames = bearingToCompass(comingFromDeg);
  }

  const minutes: MinuteForecast[] = [];
  const memberPeaks = new Float64Array(PERTURB_GRID.length);
  for (let m = 0; m <= horizonMinutes; m++) {
    const targetMs = baseMinuteMs + m * 60000;
    const tau = radarLagMin + m;

    // Spatial uncertainty kernel grows with lead time (~0.7 km -> ~3.3 km)
    const sigmaSpatial = 1.15 + 0.14 * tau;
    // Slight confidence decay at longer horizons: never claim 100% at +30 min
    const maxConf = 1.0 - 0.002 * tau;

    let probAny = 0;
    let probModerate = 0;
    let probHeavy = 0;
    let meanRate = 0;
    let peak = 0;
    if (motion.hasActiveRain) {
      PERTURB_GRID.forEach(([ox, oy, weight], idx) => {
        const [xs, ys] = rk2Trace(motion, x0, y0, -tau, ox * motion.sigmaVx, oy * motion.sigmaVy);
        const patch = sampleGaussianPatch(motion.latestRain, w, h, xs, ys, sigmaSpatial);
        probAny += weight * patch.pAny;
        probModerate += weight * patch.pModerate;
        probHeavy += weight * patch.pHeavy;
        meanRate += weight * patch.mean;
        memberPeaks[idx] = patch.p90;
      });
      peak = percentile(memberPeaks, 85);
    }

    const probability = roundHalfEven(clamp01(probAny * maxConf) * 100);
    const expectedMmh = round(meanRate, 2);
    minutes.push({
      minute_offset: m,
      time_iso: israelIso(targetMs),
      time_hhmm: israelHHMM(targetMs),
      probability,
      prob_moderate: roundHalfEven(clamp01(probModerate * maxConf) * 100),
      prob_heavy: roundHalfEven(clamp01(probHeavy * maxConf) * 100),
      expected_mmh: expectedMmh,
      peak_mmh: round(peak, 2),
      // The category reflects the expected rate only when rain is plausible
      intensity_category: classifyIntensity(probability >= 20 ? expectedMmh : 0),
    });
  }

  // Upstream (incoming) and downstream (outgoing) 30-minute trajectories for the map
  const upstreamTrack: TrackPoint[] = [];
  const downstreamTrack: TrackPoint[] = [];
  if (detected) {
    for (const step of [0, 5, 10, 15, 20, 25, 30]) {
      const [ux, uy] = rk2Trace(motion, x0, y0, -step);
      const [ulat, ulon] = pixelToLatLon(ux, uy, motion.bounds, w, h);
      upstreamTrack.push({ minute: step, lat: round(ulat, 5), lon: round(ulon, 5) });
      const [dx, dy] = rk2Trace(motion, x0, y0, step);
      const [dlat, dlon] = pixelToLatLon(dx, dy, motion.bounds, w, h);
      downstreamTrack.push({ minute: step, lat: round(dlat, 5), lon: round(dlon, 5) });
    }
  }

  return {
    lat: round(lat, 6),
    lon: round(lon, 6),
    pixelX: round(x0, 2),
    pixelY: round(y0, 2),
    generatedAtIso: israelIso(nowMs),
    latestRadarTimeIso: motion.latestTimestampIso,
    radarLagMinutes: round(radarLagMin, 1),
    cadenceMinutes: round(motion.cadenceMinutes, 1),
    framesAnalyzed: motion.framesUsed,
    product: motion.product,
    stormMotion: {
      detected,
      speed_kmh: round(speedKmh, 1),
      moving_to_deg: round(movingToDeg, 1),
      moving_to_en: toNames[0],
      moving_to_he: toNames[1],
      coming_from_deg: round(comingFromDeg, 1),
      coming_from_en: fromNames[0],
      coming_from_he: fromNames[1],
    },
    summary: buildSummary(minutes),
    minutes,
    upstreamTrack,
    downstreamTrack,
  };
}

/** Derive the headline status from the minute-by-minute sequence. */
function buildSummary(minutes: MinuteForecast[]): ForecastSummary {
  const maxProb = minutes.reduce((best, m) => Math.max(best, m.probability), 0);
  // Among minutes within 3% of the peak probability, pick the highest expected intensity
  let peakIdx = 0;
  const rank = (m: MinuteForecast) => [m.probability >= maxProb - 3 ? 1 : 0, m.expected_mmh, m.probability];
  minutes.forEach((m, i) => {
    const a = rank(m);
    const b = rank(minutes[peakIdx]);
    for (let k = 0; k < a.length; k++) {
      if (a[k] !== b[k]) {
        if (a[k] > b[k]) peakIdx = i;
        break;
      }
    }
  });
  const peakMmh = minutes.reduce((best, m) => Math.max(best, m.expected_mmh), 0);
  const currentProb = minutes[0]?.probability ?? 0;

  const RAIN_THRESHOLD = 35;
  const currentlyRaining = currentProb >= RAIN_THRESHOLD;
  const later = minutes.slice(1);
  const firstRain = later.find((m) => m.probability >= RAIN_THRESHOLD)?.minute_offset ?? null;
  const stopsAt = currentlyRaining ? later.find((m) => m.probability < 25)?.minute_offset ?? null : null;

  let statusCode: ForecastSummary["status_code"];
  if (currentlyRaining) statusCode = stopsAt !== null ? "raining_stopping" : "raining_continuing";
  else if (firstRain !== null) statusCode = "rain_starting";
  else if (maxProb >= 15) statusCode = "possible_showers";
  else statusCode = "dry";

  return {
    status_code: statusCode,
    current_probability: currentProb,
    current_mmh: minutes[0]?.expected_mmh ?? 0,
    max_probability: maxProb,
    peak_minute: peakIdx,
    peak_time_hhmm: minutes[peakIdx]?.time_hhmm ?? "",
    peak_expected_mmh: round(peakMmh, 2),
    rain_starts_in_min: firstRain,
    rain_stops_in_min: stopsAt,
    expected_total_mm_30m: round(later.reduce((sum, m) => sum + m.expected_mmh, 0) / 60, 2),
  };
}

/** Rain field advected forward by `leadMinutes` (semi-Lagrangian backward warp). */
export function advectRainField(motion: MotionAnalysis, leadMinutes: number): Float32Array {
  const { width: w, height: h, vx, vy } = motion;
  if (!motion.hasActiveRain || leadMinutes <= 0) return motion.latestRain;

  const size = w * h;
  const mapX = new Float32Array(size);
  const mapY = new Float32Array(size);
  // Midpoint back-trace
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      mapX[i] = x - 0.5 * leadMinutes * vx[i];
      mapY[i] = y - 0.5 * leadMinutes * vy[i];
    }
  }
  const vxMid = remapLinear(vx, w, h, mapX, mapY, true);
  const vyMid = remapLinear(vy, w, h, mapX, mapY, true);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      mapX[i] = x - leadMinutes * vxMid[i];
      mapY[i] = y - leadMinutes * vyMid[i];
    }
  }
  const advected = remapLinear(motion.latestRain, w, h, mapX, mapY, false);

  // Subtle diffusion with lead time to represent the loss of small-scale predictability
  const blurSigma = 0.35 + 0.045 * leadMinutes;
  return blurSigma >= 0.5 ? gaussianBlur(advected, w, h, blurSigma) : advected;
}

/** Display threshold (mm/h) used when rendering an advected overlay. */
export function overlayThreshold(motion: MotionAnalysis, leadMinutes: number): number {
  return !motion.hasActiveRain || leadMinutes <= 0 ? 0.08 : 0.09;
}
