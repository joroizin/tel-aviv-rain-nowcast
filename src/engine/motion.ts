/**
 * Storm-motion analysis: estimates a smooth 2D velocity field from recent radar frames.
 *
 * 1. Despeckle isolated 1-pixel radar clutter while preserving light drizzle bands.
 * 2. Log-compress rain rate into an 8-bit reflectivity-like image at half resolution.
 * 3. For each consecutive frame pair, fuse dense Farnebäck optical flow (masked to rain
 *    echoes and extrapolated by normalised Gaussian convolution) with global phase correlation.
 * 4. Average the pairs with recency weights and measure their disagreement to calibrate
 *    the velocity uncertainty used by the forecast ensemble.
 */

import { MAX_PLAUSIBLE_STORM_KMH, type GeoBounds } from "./config";
import {
  boxSum3,
  buildFlowPyramid,
  farnebackFlowFromPyramids,
  gaussianBlur,
  gaussianBlurCoarse,
  hanningWindow,
  imageSpectrum,
  median,
  phaseCorrelateSpectra,
  resizeArea,
  resizeLinear,
  roundHalfEven,
  type FarnebackParams,
  type FlowPyramid,
  type Spectrum,
} from "./cv";
import { kmPerPixel } from "./geo";

/** Optical flow runs on a 2x downsampled grid for speed and smoothness. */
const FLOW_SCALE = 0.5;
export const RAIN_DETECT_THRESHOLD_MMH = 0.1;

const FLOW_PARAMS: FarnebackParams = {
  pyrScale: 0.5,
  levels: 4,
  winsize: 21,
  iterations: 5,
  polyN: 7,
  polySigma: 1.5,
};

export interface RadarFrameMeta {
  id: string;
  /** "IMSRadar" or "radar" (composite). */
  product: string;
  /** ISO 8601 in Asia/Jerusalem. */
  timestampIso: string;
  /** UTC Unix timestamp in seconds. */
  epochSec: number;
  /** Path of the image on ims.gov.il. */
  filePath: string;
}

export interface DecodedRadarFrame {
  meta: RadarFrameMeta;
  width: number;
  height: number;
  rain: Float32Array;
}

export interface MotionAnalysis {
  latestFrameId: string;
  latestEpochSec: number;
  latestTimestampIso: string;
  product: string;
  bounds: GeoBounds;
  width: number;
  height: number;
  /** Despeckled rain rate of the latest frame (mm/h). */
  latestRain: Float32Array;
  /** Velocity in px/min: +x is east, +y is south. */
  vx: Float32Array;
  vy: Float32Array;
  /** Velocity uncertainty (px/min). */
  sigmaVx: number;
  sigmaVy: number;
  hasActiveRain: boolean;
  framesUsed: number;
  cadenceMinutes: number;
}

/** Remove isolated 1-pixel static radar clutter while keeping real rain patches. */
export function despeckleRain(rain: Float32Array, w: number, h: number): Float32Array {
  const mask = new Float32Array(rain.length);
  let any = false;
  for (let i = 0; i < rain.length; i++) {
    if (rain[i] >= RAIN_DETECT_THRESHOLD_MMH) {
      mask[i] = 1;
      any = true;
    }
  }
  if (!any) return rain;
  const neighbours = boxSum3(mask, w, h);
  const cleaned = new Float32Array(rain.length);
  for (let i = 0; i < rain.length; i++) if (neighbours[i] >= 2) cleaned[i] = rain[i];
  return cleaned;
}

/** Log-compress rain rate into an 8-bit grayscale image (stored as floats) for optical flow. */
function rainToReflectivity(rain: Float32Array, w: number, h: number, sw: number, sh: number): Float32Array {
  const small = resizeArea(rain, w, h, sw, sh);
  for (let i = 0; i < small.length; i++) {
    // Light drizzle (0.2 mm/h) and heavy rain (30 mm/h) both keep strong contrast;
    // 50 mm/h -> log1p(500) ~ 6.2 maps to 255
    const z = Math.log1p(Math.max(small[i], 0) * 10);
    small[i] = Math.min(255, Math.max(0, (z / 6.2) * 255));
  }
  const smooth = gaussianBlur(small, sw, sh, 1.4);
  for (let i = 0; i < smooth.length; i++) smooth[i] = Math.floor(Math.min(255, Math.max(0, smooth[i])));
  return smooth;
}

function countAbove(values: Float32Array, threshold: number): number {
  let n = 0;
  for (let i = 0; i < values.length; i++) if (values[i] > threshold) n++;
  return n;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function stdDev(values: number[]): number {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length);
}

/** Compute a temporally smoothed 2D storm velocity field from recent radar frames. */
export function analyzeMotion(frames: DecodedRadarFrame[], product: string, bounds: GeoBounds): MotionAnalysis {
  if (!frames.length) throw new Error("At least one radar frame is required for motion analysis");

  const latest = frames[frames.length - 1];
  const w = latest.width;
  const h = latest.height;
  // All frames of one product share a size; ignore any that do not
  frames = frames.filter((f) => f.width === w && f.height === h);
  const n = frames.length;
  const cleaned = frames.map((f) => despeckleRain(f.rain, w, h));
  const latestClean = cleaned[n - 1];

  // Reference km/px at Tel Aviv latitude for physical speed clamping
  const [kmX, kmY] = kmPerPixel(32.0752, bounds, w, h);
  const kmPx = Math.max(0.5 * (kmX + kmY), 1e-4);
  const maxPxPerMin = MAX_PLAUSIBLE_STORM_KMH / 60 / kmPx;

  let activePixels = 0;
  for (let i = 0; i < latestClean.length; i++) if (latestClean[i] >= RAIN_DETECT_THRESHOLD_MMH) activePixels++;
  const hasActiveRain = activePixels >= 12;

  const gapMinutes = (i: number) => (frames[i].meta.epochSec - frames[i - 1].meta.epochSec) / 60;
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) if (gapMinutes(i) >= 0.5 && gapMinutes(i) <= 30) gaps.push(gapMinutes(i));
  const cadenceMinutes = gaps.length ? median(Float32Array.from(gaps)) : 5;

  const result = (vx: Float32Array, vy: Float32Array, sigmaVx: number, sigmaVy: number): MotionAnalysis => ({
    latestFrameId: latest.meta.id,
    latestEpochSec: latest.meta.epochSec,
    latestTimestampIso: latest.meta.timestampIso,
    product,
    bounds,
    width: w,
    height: h,
    latestRain: latestClean,
    vx,
    vy,
    sigmaVx,
    sigmaVy,
    hasActiveRain,
    framesUsed: n,
    cadenceMinutes,
  });
  const stationary = () => {
    const baseSigma = 8 / 60 / kmPx;
    return result(new Float32Array(w * h), new Float32Array(w * h), baseSigma, baseSigma);
  };

  if (n < 2 || !hasActiveRain) return stationary();

  const sw = Math.max(16, roundHalfEven(w * FLOW_SCALE));
  const sh = Math.max(16, roundHalfEven(h * FLOW_SCALE));
  const size = sw * sh;
  const zImgs = cleaned.map((r) => rainToReflectivity(r, w, h, sw, sh));
  const hann = hanningWindow(sw, sh);

  // Each frame takes part in two pairs, so its spectrum and flow pyramid are built once
  const spectra: Array<Spectrum | undefined> = [];
  const pyramids: Array<FlowPyramid | undefined> = [];
  const spectrumOf = (i: number) => {
    if (!spectra[i]) {
      const windowed = new Float32Array(size);
      for (let k = 0; k < size; k++) windowed[k] = zImgs[i][k] * hann[k];
      spectra[i] = imageSpectrum(windowed, sw, sh);
    }
    return spectra[i]!;
  };
  const pyramidOf = (i: number) => (pyramids[i] ??= buildFlowPyramid(zImgs[i], sw, sh, FLOW_PARAMS));

  let sumU: Float64Array | null = null;
  let sumV: Float64Array | null = null;
  let coarseW = 0;
  let coarseH = 0;
  let weightSum = 0;
  const globalVecs: Array<[number, number]> = [];

  for (let i = 1; i < n; i++) {
    spectra[i - 2] = undefined;
    pyramids[i - 2] = undefined;
    const dtMin = gapMinutes(i);
    if (dtMin < 0.5 || dtMin > 30) continue;
    const prev = zImgs[i - 1];
    const curr = zImgs[i];
    if (countAbove(prev, 10) < 10 || countAbove(curr, 10) < 10) continue;

    // 1) Global translation via phase correlation (robust against the aperture problem)
    const shift = phaseCorrelateSpectra(spectrumOf(i - 1), spectrumOf(i));
    let gx = shift.dx / FLOW_SCALE / dtMin;
    let gy = shift.dy / FLOW_SCALE / dtMin;
    const gSpeed = Math.hypot(gx, gy);
    const phaseValid = shift.response >= 0.08 && gSpeed <= maxPxPerMin;
    if (!phaseValid) {
      gx = 0;
      gy = 0;
    }

    // 2) Dense optical flow, converted to full-resolution px/min
    const flow = farnebackFlowFromPyramids(pyramidOf(i - 1), pyramidOf(i), FLOW_PARAMS);
    const u = flow.u;
    const v = flow.v;
    const weight = new Float32Array(size);
    let echoCount = 0;
    for (let k = 0; k < size; k++) {
      u[k] = u[k] / FLOW_SCALE / dtMin;
      v[k] = v[k] / FLOW_SCALE / dtMin;
      // Clamp unphysical outlier vectors
      const speed = Math.hypot(u[k], v[k]);
      if (speed > maxPxPerMin) {
        const s = maxPxPerMin / Math.max(speed, 1e-6);
        u[k] *= s;
        v[k] *= s;
      }
      // Mask to active echoes (union of both frames so leading and trailing edges count)
      const strength = Math.max(prev[k], curr[k]) / 255;
      if (strength >= 0.08) {
        weight[k] = strength;
        echoCount++;
      }
    }

    let medU = gx;
    let medV = gy;
    if (echoCount > 0) {
      const eu = new Float32Array(echoCount);
      const ev = new Float32Array(echoCount);
      for (let k = 0, j = 0; k < size; k++) {
        if (weight[k] > 0) {
          eu[j] = u[k];
          ev[j++] = v[k];
        }
      }
      medU = median(eu);
      medV = median(ev);
    }

    let consensusU = medU;
    let consensusV = medV;
    if (phaseValid) {
      // Phase correlation captures large translations that Farnebäck can underestimate
      const pcBlend = clamp(shift.response * 1.4, 0.25, 0.65);
      consensusU = (1 - pcBlend) * medU + pcBlend * gx;
      consensusV = (1 - pcBlend) * medV + pcBlend * gy;
      if (gSpeed > 0.4 && Math.hypot(medU, medV) < 0.55 * gSpeed) {
        for (let k = 0; k < size; k++) {
          u[k] = 0.5 * u[k] + 0.5 * gx;
          v[k] = 0.5 * v[k] + 0.5 * gy;
        }
      }
    }

    // Extrapolate the rain-masked flow across clear sky by normalised convolution, with a
    // gentle prior toward the consensus vector so areas ahead of the rain move with the storm
    const PRIOR_WEIGHT = 0.035;
    const SMOOTH_SIGMA = 26;
    const numU = new Float32Array(size);
    const numV = new Float32Array(size);
    const den = new Float32Array(size);
    for (let k = 0; k < size; k++) {
      numU[k] = weight[k] * u[k] + PRIOR_WEIGHT * consensusU;
      numV[k] = weight[k] * v[k] + PRIOR_WEIGHT * consensusV;
      den[k] = weight[k] + PRIOR_WEIGHT;
    }
    const blurU = gaussianBlurCoarse(numU, sw, sh, SMOOTH_SIGMA);
    const blurV = gaussianBlurCoarse(numV, sw, sh, SMOOTH_SIGMA);
    const blurDen = gaussianBlurCoarse(den, sw, sh, SMOOTH_SIGMA);
    coarseW = blurDen.w;
    coarseH = blurDen.h;
    sumU ??= new Float64Array(coarseW * coarseH);
    sumV ??= new Float64Array(coarseW * coarseH);

    // The most recent frame pair carries the strongest weight
    const recency = Math.exp(-0.35 * (n - 1 - i));
    for (let k = 0; k < sumU.length; k++) {
      const d = Math.max(blurDen.data[k], 1e-5);
      sumU[k] += recency * (blurU.data[k] / d);
      sumV[k] += recency * (blurV.data[k] / d);
    }
    weightSum += recency;
    globalVecs.push([consensusU, consensusV]);
  }

  if (!sumU || !sumV) return stationary();

  // Recency-weighted average of the pairs, upsampled smoothly to full resolution
  const avgU = new Float32Array(sumU.length);
  const avgV = new Float32Array(sumV.length);
  for (let k = 0; k < avgU.length; k++) {
    avgU[k] = sumU[k] / weightSum;
    avgV[k] = sumV[k] / weightSum;
  }
  const vx = resizeLinear(avgU, coarseW, coarseH, w, h);
  const vy = resizeLinear(avgV, coarseW, coarseH, w, h);

  // Velocity uncertainty from frame-pair disagreement, floored at realistic turbulence (~7 km/h)
  const minSigma = 7 / 60 / kmPx;
  const maxSigma = 32 / 60 / kmPx;
  const us = globalVecs.map((g) => g[0]);
  const vs = globalVecs.map((g) => g[1]);
  const mean = (xs: number[]) => xs.reduce((p, c) => p + c, 0) / xs.length;
  let sigmaVx: number;
  let sigmaVy: number;
  if (globalVecs.length >= 2) {
    // Includes ~14% proportional speed uncertainty
    const speed = Math.hypot(mean(us), mean(vs));
    sigmaVx = clamp(Math.hypot(minSigma, stdDev(us), 0.14 * speed), minSigma, maxSigma);
    sigmaVy = clamp(Math.hypot(minSigma, stdDev(vs), 0.14 * speed), minSigma, maxSigma);
  } else {
    const speed = Math.hypot(us[0], vs[0]);
    sigmaVx = sigmaVy = clamp(Math.hypot(minSigma, 0.18 * speed), minSigma, maxSigma);
  }

  return result(vx, vy, sigmaVx, sigmaVy);
}
