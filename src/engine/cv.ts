/**
 * Minimal image-processing kernels used by the nowcast engine.
 *
 * The app was prototyped in Python on top of OpenCV; these are TypeScript ports of the
 * OpenCV routines that prototype used (GaussianBlur, boxFilter, resize, remap,
 * phaseCorrelate and calcOpticalFlowFarneback). They follow OpenCV's border handling and
 * rounding so results match it closely, which is what tests/golden.test.ts checks.
 * Images are row-major Float32Array buffers of size width * height.
 *
 * OpenCV is licensed under the Apache License 2.0; see THIRD_PARTY_NOTICES.md.
 */

/** Round half to even, like OpenCV's cvRound and Python's round(). */
export function roundHalfEven(x: number): number {
  if (Math.abs(x % 1) === 0.5) return 2 * Math.round(x / 2);
  return Math.round(x);
}

/** OpenCV BORDER_REFLECT_101 index mapping (gfedcb|abcdefgh|gfedcba). */
function reflect101(i: number, n: number): number {
  if (n === 1) return 0;
  const period = 2 * (n - 1);
  let k = i % period;
  if (k < 0) k += period;
  return k < n ? k : period - k;
}

const FIXED_GAUSSIAN: Record<number, number[]> = {
  1: [1],
  3: [0.25, 0.5, 0.25],
  5: [0.0625, 0.25, 0.375, 0.25, 0.0625],
  7: [0.03125, 0.109375, 0.21875, 0.28125, 0.21875, 0.109375, 0.03125],
};

/** Normalised 1D Gaussian kernel; ksize defaults to OpenCV's rule for float images. */
export function gaussianKernel(sigma: number, ksize?: number): Float64Array {
  const n = ksize ?? (roundHalfEven(sigma * 8 + 1) | 1);
  if (sigma <= 0 && FIXED_GAUSSIAN[n]) return Float64Array.from(FIXED_GAUSSIAN[n]);
  const s = sigma > 0 ? sigma : ((n - 1) * 0.5 - 1) * 0.3 + 0.8;
  const k = new Float64Array(n);
  const c = (n - 1) / 2;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    k[i] = Math.exp((-0.5 * (i - c) * (i - c)) / (s * s));
    sum += k[i];
  }
  for (let i = 0; i < n; i++) k[i] /= sum;
  return k;
}

/** Separable convolution with symmetric odd kernels and reflect-101 borders. */
export function sepFilter(
  src: Float32Array,
  w: number,
  h: number,
  kernelX: Float64Array,
  kernelY: Float64Array = kernelX
): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);

  const rx = (kernelX.length - 1) >> 1;
  const xIdx = new Int32Array(w + 2 * rx);
  for (let i = 0; i < xIdx.length; i++) xIdx[i] = reflect101(i - rx, w);
  const pad = new Float64Array(w + 2 * rx);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let i = 0; i < pad.length; i++) pad[i] = src[row + xIdx[i]];
    for (let x = 0; x < w; x++) {
      const c = x + rx;
      let acc = kernelX[rx] * pad[c];
      for (let j = 1; j <= rx; j++) acc += kernelX[rx + j] * (pad[c - j] + pad[c + j]);
      tmp[row + x] = acc;
    }
  }

  const ry = (kernelY.length - 1) >> 1;
  const acc = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) acc[x] = kernelY[ry] * tmp[row + x];
    for (let j = 1; j <= ry; j++) {
      const a = reflect101(y - j, h) * w;
      const b = reflect101(y + j, h) * w;
      const kj = kernelY[ry + j];
      for (let x = 0; x < w; x++) acc[x] += kj * (tmp[a + x] + tmp[b + x]);
    }
    for (let x = 0; x < w; x++) out[row + x] = acc[x];
  }
  return out;
}

export function gaussianBlur(src: Float32Array, w: number, h: number, sigma: number, ksize?: number): Float32Array {
  return sepFilter(src, w, h, gaussianKernel(sigma, ksize));
}

export interface CoarseImage {
  w: number;
  h: number;
  data: Float32Array;
}

/**
 * Gaussian blur for very wide kernels, evaluated on a coarser grid.
 *
 * The image is area-averaged down by `factor` and blurred there with the sigma reduced to
 * compensate for the averaging, which is far cheaper than the full-resolution convolution.
 * The result stays on the coarse grid: with sigma much larger than the coarse pixel it is
 * smooth enough that bilinear upsampling reproduces the full-resolution blur closely.
 */
export function gaussianBlurCoarse(src: Float32Array, w: number, h: number, sigma: number, factor = 2): CoarseImage {
  const cw = Math.ceil(w / factor);
  const ch = Math.ceil(h / factor);
  const small = resizeArea(src, w, h, cw, ch);
  const radius = (roundHalfEven(sigma * 8 + 1) | 1) >> 1;
  const kernel = (scale: number) => {
    const coarseSigma = Math.sqrt(Math.max(sigma * sigma - (scale * scale - 1) / 12, 1e-6)) / scale;
    return gaussianKernel(coarseSigma, 2 * Math.ceil(radius / scale) + 1);
  };
  return { w: cw, h: ch, data: sepFilter(small, cw, ch, kernel(w / cw), kernel(h / ch)) };
}

/** Un-normalised 3x3 box sum with reflect-101 borders (cv2.boxFilter, normalize=False). */
export function boxSum3(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = src[row + reflect101(x - 1, w)] + src[row + x] + src[row + reflect101(x + 1, w)];
    }
  }
  for (let y = 0; y < h; y++) {
    const a = reflect101(y - 1, h) * w;
    const b = reflect101(y + 1, h) * w;
    const row = y * w;
    for (let x = 0; x < w; x++) out[row + x] = tmp[a + x] + tmp[row + x] + tmp[b + x];
  }
  return out;
}

interface AreaTap {
  start: Int32Array;
  count: Int32Array;
  index: Int32Array;
  weight: Float64Array;
}

function areaTaps(srcSize: number, dstSize: number): AreaTap {
  const scale = srcSize / dstSize;
  const maxTaps = Math.ceil(scale) + 2;
  const start = new Int32Array(dstSize);
  const count = new Int32Array(dstSize);
  const index = new Int32Array(dstSize * maxTaps);
  const weight = new Float64Array(dstSize * maxTaps);
  let k = 0;
  for (let d = 0; d < dstSize; d++) {
    const f1 = d * scale;
    const f2 = f1 + scale;
    const cell = Math.min(scale, srcSize - f1);
    let s1 = Math.ceil(f1);
    let s2 = Math.floor(f2);
    s2 = Math.min(s2, srcSize - 1);
    s1 = Math.min(s1, s2);
    start[d] = k;
    if (s1 - f1 > 1e-3) {
      index[k] = s1 - 1;
      weight[k++] = (s1 - f1) / cell;
    }
    for (let s = s1; s < s2; s++) {
      index[k] = s;
      weight[k++] = 1 / cell;
    }
    if (f2 - s2 > 1e-3) {
      index[k] = s2;
      weight[k++] = Math.min(Math.min(f2 - s2, 1), cell) / cell;
    }
    count[d] = k - start[d];
  }
  return { start, count, index, weight };
}

/** Area-averaging downscale (cv2.INTER_AREA). */
export function resizeArea(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const tx = areaTaps(sw, dw);
  const ty = areaTaps(sh, dh);
  const tmp = new Float64Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    for (let x = 0; x < dw; x++) {
      let acc = 0;
      const end = tx.start[x] + tx.count[x];
      for (let k = tx.start[x]; k < end; k++) acc += tx.weight[k] * src[row + tx.index[k]];
      tmp[y * dw + x] = acc;
    }
  }
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const end = ty.start[y] + ty.count[y];
    for (let x = 0; x < dw; x++) {
      let acc = 0;
      for (let k = ty.start[y]; k < end; k++) acc += ty.weight[k] * tmp[ty.index[k] * dw + x];
      out[y * dw + x] = acc;
    }
  }
  return out;
}

function linearTaps(srcSize: number, dstSize: number): { i0: Int32Array; i1: Int32Array; f: Float64Array } {
  const scale = srcSize / dstSize;
  const i0 = new Int32Array(dstSize);
  const i1 = new Int32Array(dstSize);
  const f = new Float64Array(dstSize);
  for (let d = 0; d < dstSize; d++) {
    let fx = (d + 0.5) * scale - 0.5;
    let s = Math.floor(fx);
    fx -= s;
    if (s < 0) {
      s = 0;
      fx = 0;
    }
    if (s >= srcSize - 1) {
      s = srcSize - 1;
      fx = 0;
    }
    i0[d] = s;
    i1[d] = Math.min(s + 1, srcSize - 1);
    f[d] = fx;
  }
  return { i0, i1, f };
}

/** Bilinear resize with pixel-centre alignment (cv2.INTER_LINEAR). */
export function resizeLinear(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (sw === dw && sh === dh) return src.slice();
  const tx = linearTaps(sw, dw);
  const ty = linearTaps(sh, dh);
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const r0 = ty.i0[y] * sw;
    const r1 = ty.i1[y] * sw;
    const fy = ty.f[y];
    for (let x = 0; x < dw; x++) {
      const x0 = tx.i0[x];
      const x1 = tx.i1[x];
      const fx = tx.f[x];
      const top = src[r0 + x0] + fx * (src[r0 + x1] - src[r0 + x0]);
      const bot = src[r1 + x0] + fx * (src[r1 + x1] - src[r1 + x0]);
      out[y * dw + x] = top + fy * (bot - top);
    }
  }
  return out;
}

/**
 * Bilinear remap: out(x, y) = src(mapX(x, y), mapY(x, y)).
 * With replicate=true samples outside the image clamp to the edge; otherwise they
 * contribute 0.
 */
export function remapLinear(
  src: Float32Array,
  w: number,
  h: number,
  mapX: Float32Array,
  mapY: Float32Array,
  replicate: boolean
): Float32Array {
  const out = new Float32Array(mapX.length);
  for (let i = 0; i < out.length; i++) {
    const x0 = Math.floor(mapX[i]);
    const y0 = Math.floor(mapY[i]);
    const fx = mapX[i] - x0;
    const fy = mapY[i] - y0;
    const x1 = x0 + 1;
    const y1 = y0 + 1;
    let v00: number;
    let v10: number;
    let v01: number;
    let v11: number;
    if (replicate) {
      const cx0 = x0 < 0 ? 0 : x0 > w - 1 ? w - 1 : x0;
      const cx1 = x1 < 0 ? 0 : x1 > w - 1 ? w - 1 : x1;
      const cy0 = (y0 < 0 ? 0 : y0 > h - 1 ? h - 1 : y0) * w;
      const cy1 = (y1 < 0 ? 0 : y1 > h - 1 ? h - 1 : y1) * w;
      v00 = src[cy0 + cx0];
      v10 = src[cy0 + cx1];
      v01 = src[cy1 + cx0];
      v11 = src[cy1 + cx1];
    } else {
      const inX0 = x0 >= 0 && x0 < w;
      const inX1 = x1 >= 0 && x1 < w;
      const inY0 = y0 >= 0 && y0 < h;
      const inY1 = y1 >= 0 && y1 < h;
      v00 = inX0 && inY0 ? src[y0 * w + x0] : 0;
      v10 = inX1 && inY0 ? src[y0 * w + x1] : 0;
      v01 = inX0 && inY1 ? src[y1 * w + x0] : 0;
      v11 = inX1 && inY1 ? src[y1 * w + x1] : 0;
    }
    out[i] = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
  }
  return out;
}

/** Median of the values (average of the two middle values for even counts). */
export function median(values: Float32Array): number {
  const n = values.length;
  if (n === 0) return NaN;
  const sorted = values.slice().sort();
  return n % 2 ? sorted[n >> 1] : 0.5 * (sorted[n / 2 - 1] + sorted[n / 2]);
}

/** Linear-interpolated percentile (numpy default); sorts `values` in place. */
export function percentile(values: Float32Array | Float64Array, q: number): number {
  const n = values.length;
  if (n === 0) return 0;
  values.sort();
  const pos = (q / 100) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, n - 1);
  return values[lo] + (pos - lo) * (values[hi] - values[lo]);
}

// ---------------------------------------------------------------------------
// Phase correlation
// ---------------------------------------------------------------------------

/** Smallest size >= n of the form 2^a * 3^b * 5^c (cv2.getOptimalDFTSize). */
export function optimalDftSize(n: number): number {
  for (let m = Math.max(1, n); ; m++) {
    let k = m;
    for (const p of [2, 3, 5]) while (k % p === 0) k /= p;
    if (k === 1) return m;
  }
}

/** In-place complex DFT plan for sizes whose prime factors are 2, 3 and 5. */
class MixedRadixFft {
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly outRe: Float64Array;
  private readonly outIm: Float64Array;
  private readonly tRe = new Float64Array(5);
  private readonly tIm = new Float64Array(5);
  private readonly radixCos: Float64Array[] = [];
  private readonly radixSin: Float64Array[] = [];
  private inRe!: Float64Array;
  private inIm!: Float64Array;
  private sign = -1;

  constructor(private readonly n: number) {
    this.cos = new Float64Array(n);
    this.sin = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.outRe = new Float64Array(n);
    this.outIm = new Float64Array(n);
    for (const p of [2, 3, 5]) {
      // exp(2*pi*i * q*r / p) for the radix-p butterflies, indexed [q * p + r]
      const c = new Float64Array(p * p);
      const s = new Float64Array(p * p);
      for (let q = 0; q < p; q++) {
        for (let r = 0; r < p; r++) {
          c[q * p + r] = Math.cos((2 * Math.PI * ((q * r) % p)) / p);
          s[q * p + r] = Math.sin((2 * Math.PI * ((q * r) % p)) / p);
        }
      }
      this.radixCos[p] = c;
      this.radixSin[p] = s;
    }
  }

  /** Transform the n values at re/im[off + i*stride] in place (unscaled in both directions). */
  transform(re: Float64Array, im: Float64Array, off: number, stride: number, inverse: boolean): void {
    this.inRe = re;
    this.inIm = im;
    this.sign = inverse ? 1 : -1;
    this.rec(off, stride, 0, this.n, 1);
    const { outRe, outIm, n } = this;
    for (let i = 0, j = off; i < n; i++, j += stride) {
      re[j] = outRe[i];
      im[j] = outIm[i];
    }
  }

  private rec(inOff: number, inStride: number, outOff: number, n: number, twStep: number): void {
    const { inRe, inIm, outRe, outIm, cos, sin, sign, tRe, tIm } = this;
    const p = n % 2 === 0 ? 2 : n % 3 === 0 ? 3 : 5;
    const pc = this.radixCos[p];
    const ps = this.radixSin[p];

    if (n === p) {
      // Leaf: direct DFT of p samples
      for (let r = 0; r < p; r++) {
        let sr = 0;
        let si = 0;
        for (let q = 0; q < p; q++) {
          const c = pc[q * p + r];
          const sn = sign * ps[q * p + r];
          const a = inRe[inOff + q * inStride];
          const b = inIm[inOff + q * inStride];
          sr += a * c - b * sn;
          si += a * sn + b * c;
        }
        outRe[outOff + r] = sr;
        outIm[outOff + r] = si;
      }
      return;
    }

    const m = n / p;
    for (let q = 0; q < p; q++) this.rec(inOff + q * inStride, inStride * p, outOff + q * m, m, twStep * p);

    if (p === 2) {
      for (let k = 0; k < m; k++) {
        const c = cos[k * twStep];
        const sn = sign * sin[k * twStep];
        const i0 = outOff + k;
        const i1 = i0 + m;
        const tr = outRe[i1] * c - outIm[i1] * sn;
        const ti = outRe[i1] * sn + outIm[i1] * c;
        outRe[i1] = outRe[i0] - tr;
        outIm[i1] = outIm[i0] - ti;
        outRe[i0] += tr;
        outIm[i0] += ti;
      }
      return;
    }

    for (let k = 0; k < m; k++) {
      // Twist sub-transform q by exp(i * q*k * 2*pi/n); q*k*twStep < N, so no wrap-around
      for (let q = 0; q < p; q++) {
        const c = cos[q * k * twStep];
        const sn = sign * sin[q * k * twStep];
        const a = outRe[outOff + q * m + k];
        const b = outIm[outOff + q * m + k];
        tRe[q] = a * c - b * sn;
        tIm[q] = a * sn + b * c;
      }
      for (let r = 0; r < p; r++) {
        let sr = 0;
        let si = 0;
        for (let q = 0; q < p; q++) {
          const c = pc[q * p + r];
          const sn = sign * ps[q * p + r];
          sr += tRe[q] * c - tIm[q] * sn;
          si += tRe[q] * sn + tIm[q] * c;
        }
        outRe[outOff + r * m + k] = sr;
        outIm[outOff + r * m + k] = si;
      }
    }
  }
}

const fftPlans = new Map<number, MixedRadixFft>();

function fftPlan(n: number): MixedRadixFft {
  let plan = fftPlans.get(n);
  if (!plan) {
    plan = new MixedRadixFft(n);
    fftPlans.set(n, plan);
  }
  return plan;
}

function fft2d(re: Float64Array, im: Float64Array, cols: number, rows: number, inverse: boolean): void {
  const rowPlan = fftPlan(cols);
  for (let y = 0; y < rows; y++) rowPlan.transform(re, im, y * cols, 1, inverse);
  const colPlan = fftPlan(rows);
  for (let x = 0; x < cols; x++) colPlan.transform(re, im, x, cols, inverse);
}

/** sqrt-Hann window as produced by cv2.createHanningWindow. */
export function hanningWindow(w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const wc = new Float64Array(w);
  for (let x = 0; x < w; x++) wc[x] = 0.5 * (1 - Math.cos((2 * Math.PI * x) / (w - 1)));
  for (let y = 0; y < h; y++) {
    const wr = 0.5 * (1 - Math.cos((2 * Math.PI * y) / (h - 1)));
    for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(wr * wc[x]);
  }
  return out;
}

/** 2D Fourier transform of an image zero-padded to an FFT-friendly size. */
export interface Spectrum {
  cols: number;
  rows: number;
  re: Float64Array;
  im: Float64Array;
}

export function imageSpectrum(img: Float32Array, w: number, h: number): Spectrum {
  const cols = optimalDftSize(w);
  const rows = optimalDftSize(h);
  const re = new Float64Array(cols * rows);
  const im = new Float64Array(cols * rows);
  for (let y = 0; y < h; y++) re.set(img.subarray(y * w, (y + 1) * w), y * cols);
  fft2d(re, im, cols, rows, false);
  return { cols, rows, re, im };
}

export interface PhaseShift {
  dx: number;
  dy: number;
  response: number;
}

/** Global translation from image A to image B, given their spectra (cv2.phaseCorrelate). */
export function phaseCorrelateSpectra(a: Spectrum, b: Spectrum): PhaseShift {
  const { cols, rows } = a;
  const size = cols * rows;
  const corr = new Float64Array(size);
  const im = new Float64Array(size);

  // Normalised cross-power spectrum A * conj(B) / |A * conj(B)|
  const eps = 1.1920929e-7;
  for (let i = 0; i < size; i++) {
    const re = a.re[i] * b.re[i] + a.im[i] * b.im[i];
    const imag = a.im[i] * b.re[i] - a.re[i] * b.im[i];
    const mag = Math.sqrt(re * re + imag * imag);
    const denom = mag * mag + eps;
    corr[i] = (re * mag) / denom;
    im[i] = (imag * mag) / denom;
  }
  fft2d(corr, im, cols, rows, true);

  // Swap quadrants so zero shift sits at the centre
  const xMid = cols >> 1;
  const yMid = rows >> 1;
  for (let y = 0; y < yMid; y++) {
    for (let x = 0; x < xMid; x++) {
      const i0 = y * cols + x;
      const i3 = (y + yMid) * cols + x + xMid;
      const i1 = y * cols + x + xMid;
      const i2 = (y + yMid) * cols + x;
      let t = corr[i0];
      corr[i0] = corr[i3];
      corr[i3] = t;
      t = corr[i1];
      corr[i1] = corr[i2];
      corr[i2] = t;
    }
  }

  let peak = 0;
  for (let i = 1; i < size; i++) if (corr[i] > corr[peak]) peak = i;
  const px = peak % cols;
  const py = (peak - px) / cols;

  // 5x5 weighted centroid around the peak for sub-pixel accuracy
  let sum = 0;
  let cx = 0;
  let cy = 0;
  for (let y = Math.max(0, py - 2); y <= Math.min(rows - 1, py + 2); y++) {
    for (let x = Math.max(0, px - 2); x <= Math.min(cols - 1, px + 2); x++) {
      const v = corr[y * cols + x];
      cx += x * v;
      cy += y * v;
      sum += v;
    }
  }
  const response = sum / (cols * rows);
  const norm = sum + Number.EPSILON;
  return { dx: cols / 2 - cx / norm, dy: rows / 2 - cy / norm, response };
}

/** Global translation from `a` to `b` by phase correlation. */
export function phaseCorrelate(a: Float32Array, b: Float32Array, w: number, h: number): PhaseShift {
  return phaseCorrelateSpectra(imageSpectrum(a, w, h), imageSpectrum(b, w, h));
}

// ---------------------------------------------------------------------------
// Farnebäck dense optical flow
// ---------------------------------------------------------------------------

export interface FarnebackParams {
  pyrScale: number;
  levels: number;
  winsize: number;
  iterations: number;
  polyN: number;
  polySigma: number;
}

function invertMatrix(a: number[][]): number[][] {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    const d = m[c][c];
    for (let j = 0; j < 2 * n; j++) m[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c];
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((row) => row.slice(n));
}

/**
 * Quadratic polynomial expansion of each pixel neighbourhood.
 * Output has 5 interleaved channels per pixel: [d/dy, d/dx, d2/dy2, d2/dx2, d2/dxdy].
 */
function polyExp(src: Float32Array, w: number, h: number, n: number, sigmaIn: number): Float32Array {
  const sigma = sigmaIn < 1.1920929e-7 ? n * 0.3 : sigmaIn;
  const g = new Float64Array(n + 1);
  const xg = new Float64Array(n + 1);
  const xxg = new Float64Array(n + 1);
  let s = 0;
  for (let x = -n; x <= n; x++) s += Math.fround(Math.exp((-x * x) / (2 * sigma * sigma)));
  for (let x = 0; x <= n; x++) {
    g[x] = Math.fround(Math.fround(Math.exp((-x * x) / (2 * sigma * sigma))) / s);
    xg[x] = Math.fround(x * g[x]);
    xxg[x] = Math.fround(x * x * g[x]);
  }

  const G = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
  for (let y = -n; y <= n; y++) {
    for (let x = -n; x <= n; x++) {
      const gg = g[Math.abs(y)] * g[Math.abs(x)];
      G[0][0] += gg;
      G[1][1] += gg * x * x;
      G[3][3] += gg * x * x * x * x;
      G[5][5] += gg * x * x * y * y;
    }
  }
  G[2][2] = G[0][3] = G[0][4] = G[3][0] = G[4][0] = G[1][1];
  G[4][4] = G[3][3];
  G[3][4] = G[4][3] = G[5][5];
  const invG = invertMatrix(G);
  const ig11 = invG[1][1];
  const ig03 = invG[0][3];
  const ig33 = invG[3][3];
  const ig55 = invG[5][5];

  const dst = new Float32Array(w * h * 5);
  const rowBuf = new Float32Array((w + 2 * n) * 3);
  const base = n * 3;
  for (let y = 0; y < h; y++) {
    // Vertical pass (rows clamp at the image edge)
    const centre = y * w;
    for (let x = 0; x < w; x++) {
      rowBuf[base + x * 3] = src[centre + x] * g[0];
      rowBuf[base + x * 3 + 1] = 0;
      rowBuf[base + x * 3 + 2] = 0;
    }
    for (let k = 1; k <= n; k++) {
      const up = Math.max(y - k, 0) * w;
      const down = Math.min(y + k, h - 1) * w;
      const g0 = g[k];
      const g1 = xg[k];
      const g2 = xxg[k];
      for (let x = 0; x < w; x++) {
        const a = src[up + x];
        const b = src[down + x];
        const p = a + b;
        rowBuf[base + x * 3] += g0 * p;
        rowBuf[base + x * 3 + 1] += g1 * (b - a);
        rowBuf[base + x * 3 + 2] += g2 * p;
      }
    }
    // Replicate the row ends, then the horizontal pass
    for (let x = 0; x < n * 3; x++) {
      rowBuf[base - 1 - x] = rowBuf[base + 2 - x];
      rowBuf[base + w * 3 + x] = rowBuf[base + w * 3 + x - 3];
    }
    for (let x = 0; x < w; x++) {
      const c = base + x * 3;
      let b1 = rowBuf[c] * g[0];
      let b2 = 0;
      let b3 = rowBuf[c + 1] * g[0];
      let b4 = 0;
      let b5 = rowBuf[c + 2] * g[0];
      let b6 = 0;
      for (let k = 1; k <= n; k++) {
        const r = c + k * 3;
        const l = c - k * 3;
        const tg = rowBuf[r] + rowBuf[l];
        const g0 = g[k];
        b1 += tg * g0;
        b4 += tg * xxg[k];
        b2 += (rowBuf[r] - rowBuf[l]) * xg[k];
        b3 += (rowBuf[r + 1] + rowBuf[l + 1]) * g0;
        b6 += (rowBuf[r + 1] - rowBuf[l + 1]) * xg[k];
        b5 += (rowBuf[r + 2] + rowBuf[l + 2]) * g0;
      }
      const o = (y * w + x) * 5;
      dst[o + 1] = b2 * ig11;
      dst[o] = b3 * ig11;
      dst[o + 3] = b1 * ig03 + b4 * ig33;
      dst[o + 2] = b1 * ig03 + b5 * ig33;
      dst[o + 4] = b6 * ig55;
    }
  }
  return dst;
}

const FLOW_BORDER = [0.14, 0.14, 0.4472, 0.4472, 0.4472];

/** Build the per-pixel normal-equation terms [G11, G12, G22, h1, h2] for the current flow. */
function updateMatrices(
  R0: Float32Array,
  R1: Float32Array,
  flowU: Float32Array,
  flowV: Float32Array,
  w: number,
  h: number,
  M: Float32Array
): void {
  const BORDER = 5;
  const step = w * 5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 5;
      const dx = flowU[i];
      const dy = flowV[i];
      let fx = x + dx;
      let fy = y + dy;
      const x1 = Math.floor(fx);
      const y1 = Math.floor(fy);
      fx -= x1;
      fy -= y1;

      let r2: number;
      let r3: number;
      let r4: number;
      let r5: number;
      let r6: number;
      if (x1 >= 0 && x1 < w - 1 && y1 >= 0 && y1 < h - 1) {
        const p = (y1 * w + x1) * 5;
        const a00 = (1 - fx) * (1 - fy);
        const a01 = fx * (1 - fy);
        const a10 = (1 - fx) * fy;
        const a11 = fx * fy;
        r2 = a00 * R1[p] + a01 * R1[p + 5] + a10 * R1[p + step] + a11 * R1[p + step + 5];
        r3 = a00 * R1[p + 1] + a01 * R1[p + 6] + a10 * R1[p + step + 1] + a11 * R1[p + step + 6];
        r4 = a00 * R1[p + 2] + a01 * R1[p + 7] + a10 * R1[p + step + 2] + a11 * R1[p + step + 7];
        r5 = a00 * R1[p + 3] + a01 * R1[p + 8] + a10 * R1[p + step + 3] + a11 * R1[p + step + 8];
        r6 = a00 * R1[p + 4] + a01 * R1[p + 9] + a10 * R1[p + step + 4] + a11 * R1[p + step + 9];
        r4 = (R0[o + 2] + r4) * 0.5;
        r5 = (R0[o + 3] + r5) * 0.5;
        r6 = (R0[o + 4] + r6) * 0.25;
      } else {
        r2 = r3 = 0;
        r4 = R0[o + 2];
        r5 = R0[o + 3];
        r6 = R0[o + 4] * 0.5;
      }

      r2 = (R0[o] - r2) * 0.5;
      r3 = (R0[o + 1] - r3) * 0.5;
      r2 += r4 * dy + r6 * dx;
      r3 += r6 * dy + r5 * dx;

      if (x < BORDER || x >= w - BORDER || y < BORDER || y >= h - BORDER) {
        const scale =
          (x < BORDER ? FLOW_BORDER[x] : 1) *
          (x >= w - BORDER ? FLOW_BORDER[w - x - 1] : 1) *
          (y < BORDER ? FLOW_BORDER[y] : 1) *
          (y >= h - BORDER ? FLOW_BORDER[h - y - 1] : 1);
        r2 *= scale;
        r3 *= scale;
        r4 *= scale;
        r5 *= scale;
        r6 *= scale;
      }

      M[o] = r4 * r4 + r6 * r6;
      M[o + 1] = (r4 + r5) * r6;
      M[o + 2] = r5 * r5 + r6 * r6;
      M[o + 3] = r4 * r2 + r6 * r3;
      M[o + 4] = r6 * r2 + r5 * r3;
    }
  }
}

/** Box-average the normal equations over the window and solve for the flow at every pixel. */
function solveFlowBlur(
  M: Float32Array,
  flowU: Float32Array,
  flowV: Float32Array,
  w: number,
  h: number,
  blockSize: number
): void {
  const m = blockSize >> 1;
  const scale = 1 / (blockSize * blockSize);
  const w5 = w * 5;
  const vsum = new Float64Array(w5);
  for (let x = 0; x < w5; x++) vsum[x] = M[x] * (m + 2);
  for (let y = 1; y < m; y++) {
    const row = Math.min(y, h - 1) * w5;
    for (let x = 0; x < w5; x++) vsum[x] += M[row + x];
  }

  for (let y = 0; y < h; y++) {
    const r0 = Math.max(y - m - 1, 0) * w5;
    const r1 = Math.min(y + m, h - 1) * w5;
    for (let x = 0; x < w5; x++) vsum[x] += M[r1 + x] - M[r0 + x];

    let g11 = vsum[0] * (m + 2);
    let g12 = vsum[1] * (m + 2);
    let g22 = vsum[2] * (m + 2);
    let h1 = vsum[3] * (m + 2);
    let h2 = vsum[4] * (m + 2);
    for (let x = 1; x < m; x++) {
      const c = Math.min(x, w - 1) * 5;
      g11 += vsum[c];
      g12 += vsum[c + 1];
      g22 += vsum[c + 2];
      h1 += vsum[c + 3];
      h2 += vsum[c + 4];
    }

    for (let x = 0; x < w; x++) {
      const a = Math.min(x + m, w - 1) * 5;
      const b = Math.max(x - m - 1, 0) * 5;
      g11 += vsum[a] - vsum[b];
      g12 += vsum[a + 1] - vsum[b + 1];
      g22 += vsum[a + 2] - vsum[b + 2];
      h1 += vsum[a + 3] - vsum[b + 3];
      h2 += vsum[a + 4] - vsum[b + 4];

      const g11s = g11 * scale;
      const g12s = g12 * scale;
      const g22s = g22 * scale;
      const h1s = h1 * scale;
      const h2s = h2 * scale;
      const idet = 1 / (g11s * g22s - g12s * g12s + 1e-3);
      flowU[y * w + x] = (g11s * h2s - g12s * h1s) * idet;
      flowV[y * w + x] = (g22s * h1s - g12s * h2s) * idet;
    }
  }
}

/** Polynomial expansion of one image at every pyramid level (coarsest level last). */
export interface FlowPyramid {
  w: number;
  h: number;
  levels: Array<{ w: number; h: number; R: Float32Array }>;
}

/**
 * Per-image half of Farnebäck optical flow. Building it once per frame lets consecutive
 * frame pairs share the work.
 */
export function buildFlowPyramid(img: Float32Array, w: number, h: number, params: FarnebackParams): FlowPyramid {
  const MIN_SIZE = 32;
  let count = 0;
  for (let scale = 1; count < params.levels; count++) {
    scale *= params.pyrScale;
    if (w * scale < MIN_SIZE || h * scale < MIN_SIZE) break;
  }
  const levels: FlowPyramid["levels"] = [];
  for (let k = 0; k <= count; k++) {
    const scale = Math.pow(params.pyrScale, k);
    const sigma = (1 / scale - 1) * 0.5;
    const smoothSize = Math.max(roundHalfEven(sigma * 5) | 1, 3);
    const lw = roundHalfEven(w * scale);
    const lh = roundHalfEven(h * scale);
    const smooth = sepFilter(img, w, h, gaussianKernel(sigma, smoothSize));
    levels.push({ w: lw, h: lh, R: polyExp(resizeLinear(smooth, w, h, lw, lh), lw, lh, params.polyN, params.polySigma) });
  }
  return { w, h, levels };
}

/** Dense optical flow between two images given their pyramids, coarse to fine. */
export function farnebackFlowFromPyramids(
  prev: FlowPyramid,
  next: FlowPyramid,
  params: FarnebackParams
): { u: Float32Array; v: Float32Array } {
  let flowU = new Float32Array(0);
  let flowV = new Float32Array(0);
  let prevW = 0;
  let prevH = 0;

  for (let k = prev.levels.length - 1; k >= 0; k--) {
    const { w: lw, h: lh, R: R0 } = prev.levels[k];
    const R1 = next.levels[k].R;

    if (prevW) {
      flowU = resizeLinear(flowU, prevW, prevH, lw, lh);
      flowV = resizeLinear(flowV, prevW, prevH, lw, lh);
      const up = 1 / params.pyrScale;
      for (let i = 0; i < flowU.length; i++) {
        flowU[i] *= up;
        flowV[i] *= up;
      }
    } else {
      flowU = new Float32Array(lw * lh);
      flowV = new Float32Array(lw * lh);
    }

    const M = new Float32Array(lw * lh * 5);
    updateMatrices(R0, R1, flowU, flowV, lw, lh, M);
    for (let i = 0; i < params.iterations; i++) {
      solveFlowBlur(M, flowU, flowV, lw, lh, params.winsize);
      if (i < params.iterations - 1) updateMatrices(R0, R1, flowU, flowV, lw, lh, M);
    }
    prevW = lw;
    prevH = lh;
  }
  return { u: flowU, v: flowV };
}

/**
 * Dense optical flow from `prev` to `next` (cv2.calcOpticalFlowFarneback, box window,
 * no initial flow). Returns per-pixel displacement in pixels: u = +x, v = +y.
 */
export function farnebackFlow(
  prev: Float32Array,
  next: Float32Array,
  w: number,
  h: number,
  params: FarnebackParams
): { u: Float32Array; v: Float32Array } {
  return farnebackFlowFromPyramids(buildFlowPyramid(prev, w, h, params), buildFlowPyramid(next, w, h, params), params);
}
