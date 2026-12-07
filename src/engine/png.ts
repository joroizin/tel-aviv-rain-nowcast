/**
 * Small PNG reader/writer built on the platform's (De)CompressionStream.
 *
 * Decoding IMS radar PNGs ourselves (instead of drawing them to a canvas) keeps
 * palette colours bit-exact, with no colour management or alpha premultiplication
 * in between, and works the same in a Web Worker, on the main thread and in Node.
 */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export interface DecodedPng {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, not premultiplied. */
  rgba: Uint8Array;
  /** Palette index per pixel for indexed PNGs (colour type 3), else null. */
  indices: Uint8Array | null;
  /** RGB palette (3 bytes per entry) for indexed PNGs, else null. */
  palette: Uint8Array | null;
  /** Alpha per palette entry (255 where the tRNS chunk has no value), else null. */
  paletteAlpha: Uint8Array | null;
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && SIGNATURE.every((b, i) => bytes[i] === b);
}

async function pipe(data: Uint8Array, transform: GenericTransformStream): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(transform as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Undo PNG scanline filtering in place; returns the raw rows without filter bytes. */
function unfilter(data: Uint8Array, rowBytes: number, height: number, bpp: number): Uint8Array {
  if (data.length < (rowBytes + 1) * height) throw new Error("Truncated PNG image data");
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (rowBytes + 1)];
    const src = y * (rowBytes + 1) + 1;
    const dst = y * rowBytes;
    const up = dst - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = data[src + x];
      const a = x >= bpp ? out[dst + x - bpp] : 0;
      const b = y > 0 ? out[up + x] : 0;
      const c = x >= bpp && y > 0 ? out[up + x - bpp] : 0;
      let v: number;
      switch (filter) {
        case 0:
          v = raw;
          break;
        case 1:
          v = raw + a;
          break;
        case 2:
          v = raw + b;
          break;
        case 3:
          v = raw + ((a + b) >> 1);
          break;
        case 4:
          v = raw + paeth(a, b, c);
          break;
        default:
          throw new Error(`Unsupported PNG filter type ${filter}`);
      }
      out[dst + x] = v & 0xff;
    }
  }
  return out;
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  if (!isPng(bytes)) throw new Error("Not a PNG image");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let idatLength = 0;

  for (let pos = 8; pos + 8 <= bytes.length; ) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const body = bytes.subarray(pos + 8, pos + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      bitDepth = body[8];
      colorType = body[9];
      if (body[12] !== 0) throw new Error("Interlaced PNG images are not supported");
    } else if (type === "PLTE") {
      palette = body.slice();
    } else if (type === "tRNS") {
      trns = body.slice();
    } else if (type === "IDAT") {
      idat.push(body);
      idatLength += body.length;
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + length;
  }

  const channels = CHANNELS[colorType];
  if (!width || !height || !channels) throw new Error("Unsupported or corrupt PNG header");
  if (colorType === 3 && !palette) throw new Error("Indexed PNG is missing its palette");

  const compressed = new Uint8Array(idatLength);
  let offset = 0;
  for (const part of idat) {
    compressed.set(part, offset);
    offset += part.length;
  }
  const inflated = await pipe(compressed, new DecompressionStream("deflate"));

  const bitsPerPixel = channels * bitDepth;
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8);
  const raw = unfilter(inflated, rowBytes, height, Math.max(1, bitsPerPixel >> 3));

  const rgba = new Uint8Array(width * height * 4);
  const count = width * height;

  if (colorType === 3) {
    const pal = palette!;
    const entries = Math.floor(pal.length / 3);
    const paletteAlpha = new Uint8Array(256).fill(255);
    if (trns) paletteAlpha.set(trns.subarray(0, 256));
    const indices = new Uint8Array(count);
    if (bitDepth === 8) {
      indices.set(raw.subarray(0, count));
    } else {
      const mask = (1 << bitDepth) - 1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const bit = x * bitDepth;
          const byte = raw[y * rowBytes + (bit >> 3)];
          indices[y * width + x] = (byte >> (8 - bitDepth - (bit & 7))) & mask;
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const idx = indices[i];
      if (idx < entries) {
        rgba[i * 4] = pal[idx * 3];
        rgba[i * 4 + 1] = pal[idx * 3 + 1];
        rgba[i * 4 + 2] = pal[idx * 3 + 2];
      }
      rgba[i * 4 + 3] = paletteAlpha[idx];
    }
    return { width, height, rgba, indices, palette: pal, paletteAlpha };
  }

  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`Unsupported PNG bit depth ${bitDepth}`);
  const sampleBytes = bitDepth >> 3;
  // 16-bit samples are big-endian, so the first byte of each sample is its high byte
  const sample = (i: number, c: number) => raw[(i * channels + c) * sampleBytes];
  const key = trns && (colorType === 0 || colorType === 2) ? trns : null;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (colorType === 0 || colorType === 4) {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = sample(i, 0);
      rgba[o + 3] = colorType === 4 ? sample(i, 1) : 255;
    } else {
      rgba[o] = sample(i, 0);
      rgba[o + 1] = sample(i, 1);
      rgba[o + 2] = sample(i, 2);
      rgba[o + 3] = colorType === 6 ? sample(i, 3) : 255;
    }
    if (key) {
      // Colour-key transparency: tRNS holds one 16-bit value per colour channel
      let match = true;
      for (let c = 0; c < channels && match; c++) {
        const p = (i * channels + c) * sampleBytes;
        const value = sampleBytes === 2 ? (raw[p] << 8) | raw[p + 1] : raw[p];
        match = value === ((key[c * 2] << 8) | key[c * 2 + 1]);
      }
      if (match) rgba[o + 3] = 0;
    }
  }
  return { width, height, rgba, indices: null, palette: null, paletteAlpha: null };
}

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Encode an 8-bit RGBA buffer as a PNG file. */
export async function encodePng(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
  const rowBytes = width * 4;
  const raw = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1);
  }
  const compressed = await pipe(raw, new CompressionStream("deflate"));

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA

  const chunks: Array<[string, Uint8Array]> = [
    ["IHDR", ihdr],
    ["IDAT", compressed],
    ["IEND", new Uint8Array(0)],
  ];
  const total = 8 + chunks.reduce((sum, [, body]) => sum + 12 + body.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  let pos = 8;
  for (const [type, body] of chunks) {
    view.setUint32(pos, body.length);
    for (let i = 0; i < 4; i++) out[pos + 4 + i] = type.charCodeAt(i);
    out.set(body, pos + 8);
    view.setUint32(pos + 8 + body.length, crc32(out, pos + 4, pos + 8 + body.length));
    pos += 12 + body.length;
  }
  return out;
}
