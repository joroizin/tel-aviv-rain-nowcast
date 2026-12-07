/** Continuous RGB <-> rain-rate (mm/h) mapping along the official IMS radar colorbar. */

import type { IntensityCategory } from "../types";
import { IMS_COLORBAR_STOPS } from "./config";
import { roundHalfEven } from "./cv";
import { decodePng, isPng } from "./png";

const STOP_RATES = IMS_COLORBAR_STOPS.map(([rate]) => rate);
// Rates are computed in float32 like the original Python prototype. The precision matters at
// the 0.1 mm/h detection threshold: the lowest colorbar stop decodes to just under 0.1, so
// the very weakest echoes are drawn but not counted as rain.
const STOP_LOG_RATES = STOP_RATES.map((rate) => Math.fround(Math.log(Math.fround(rate))));
const STOP_COLORS = IMS_COLORBAR_STOPS.map(([, rgb]) => rgb);
const SEGMENTS = STOP_COLORS.length - 1;

/** Maximum squared RGB distance from the colorbar for a pixel to count as rain. */
const MAX_RGB_DISTANCE_SQ = 70 * 70;
/** Pixels more transparent than this are treated as "no echo". */
const MIN_ALPHA = 32;

/**
 * Map one RGB colour to a rain rate by projecting it onto the piecewise-linear
 * colorbar and log-interpolating the rate between the two nearest stops.
 */
export function rgbToRainMmh(r: number, g: number, b: number): number {
  let bestDist = Infinity;
  let bestSeg = 0;
  let bestT = 0;
  for (let s = 0; s < SEGMENTS; s++) {
    const [ar, ag, ab] = STOP_COLORS[s];
    const [br, bg, bb] = STOP_COLORS[s + 1];
    const dr = br - ar;
    const dg = bg - ag;
    const db = bb - ab;
    const lenSq = Math.max(dr * dr + dg * dg + db * db, 1e-6);
    let t = ((r - ar) * dr + (g - ag) * dg + (b - ab) * db) / lenSq;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const er = r - (ar + t * dr);
    const eg = g - (ag + t * dg);
    const eb = b - (ab + t * db);
    const dist = er * er + eg * eg + eb * eb;
    if (dist < bestDist) {
      bestDist = dist;
      bestSeg = s;
      bestT = t;
    }
  }
  if (bestDist > MAX_RGB_DISTANCE_SQ) return 0;
  const logRate = Math.fround((1 - bestT) * STOP_LOG_RATES[bestSeg] + bestT * STOP_LOG_RATES[bestSeg + 1]);
  return Math.fround(Math.exp(logRate));
}

export interface RainField {
  width: number;
  height: number;
  /** Row-major rain rate in mm/h; 0 where there is no echo. */
  rain: Float32Array;
}

function rainFromRgba(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): RainField {
  const rain = new Float32Array(width * height);
  const cache = new Map<number, number>();
  for (let i = 0; i < rain.length; i++) {
    const o = i * 4;
    if (rgba[o + 3] < MIN_ALPHA) continue;
    const key = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2];
    let rate = cache.get(key);
    if (rate === undefined) {
      rate = rgbToRainMmh(rgba[o], rgba[o + 1], rgba[o + 2]);
      cache.set(key, rate);
    }
    rain[i] = rate;
  }
  return { width, height, rain };
}

/** Fallback for non-PNG radar images (e.g. a real GIF): let the browser decode them. */
async function decodeWithBrowser(bytes: Uint8Array): Promise<RainField> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
    throw new Error("Unsupported radar image format");
  }
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unsupported radar image format");
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  return rainFromRgba(data, bitmap.width, bitmap.height);
}

/** Decode an IMS radar image into rain rates. Transparent pixels map to 0. */
export async function decodeRadarImage(bytes: Uint8Array): Promise<RainField> {
  if (!isPng(bytes)) return decodeWithBrowser(bytes);
  const png = await decodePng(bytes);
  if (png.indices && png.palette && png.paletteAlpha) {
    // Native IMSRadar4GIS format: resolve each palette entry once
    const entries = Math.floor(png.palette.length / 3);
    const lut = new Float32Array(256);
    for (let i = 0; i < entries; i++) {
      if (png.paletteAlpha[i] >= MIN_ALPHA) {
        lut[i] = rgbToRainMmh(png.palette[i * 3], png.palette[i * 3 + 1], png.palette[i * 3 + 2]);
      }
    }
    const rain = new Float32Array(png.indices.length);
    for (let i = 0; i < rain.length; i++) rain[i] = lut[png.indices[i]];
    return { width: png.width, height: png.height, rain };
  }
  return rainFromRgba(png.rgba, png.width, png.height);
}

/** Render a rain-rate field as transparent RGBA using the IMS colours. */
export function encodeRainFieldToRgba(rain: Float32Array, minThreshold = 0.08): Uint8Array {
  const rgba = new Uint8Array(rain.length * 4);
  const lo = STOP_RATES[0];
  const hi = STOP_RATES[STOP_RATES.length - 1];
  for (let i = 0; i < rain.length; i++) {
    const value = rain[i];
    if (!(value >= minThreshold)) continue;
    const logV = Math.log(value < lo ? lo : value > hi ? hi : value);
    let seg = 0;
    while (seg < SEGMENTS - 1 && STOP_LOG_RATES[seg + 1] <= logV) seg++;
    const denom = Math.max(STOP_LOG_RATES[seg + 1] - STOP_LOG_RATES[seg], 1e-6);
    const frac = Math.min(1, Math.max(0, (logV - STOP_LOG_RATES[seg]) / denom));
    const a = STOP_COLORS[seg];
    const b = STOP_COLORS[seg + 1];
    const o = i * 4;
    rgba[o] = roundHalfEven((1 - frac) * a[0] + frac * b[0]);
    rgba[o + 1] = roundHalfEven((1 - frac) * a[1] + frac * b[1]);
    rgba[o + 2] = roundHalfEven((1 - frac) * a[2] + frac * b[2]);
    // Slightly softer alpha just above the threshold so echo edges look clean
    const alpha = value < 0.25 ? 165 + ((value - minThreshold) / 0.17) * 65 : 230;
    rgba[o + 3] = Math.min(235, Math.max(120, roundHalfEven(alpha)));
  }
  return rgba;
}

export function classifyIntensity(mmh: number): IntensityCategory {
  if (mmh < 0.1) return "none";
  if (mmh < 0.5) return "drizzle";
  if (mmh < 2.5) return "light";
  if (mmh < 10.0) return "moderate";
  if (mmh < 30.0) return "heavy";
  return "intense";
}
