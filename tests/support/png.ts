/**
 * A test-only PNG writer and reader, independent of server/png-box.ts, so the box test checks real pixels.
 * `writePng` makes every colour type and bit depth PNG allows (and Adam7 interlacing); `readRgba` reads back what
 * server/png-box.ts writes (8-bit RGBA, not interlaced, any filter).
 */
import { deflateSync, inflateSync } from "node:zlib";

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

export type PngSpec = {
  width: number; height: number; colorType: 0 | 2 | 3 | 4 | 6; bitDepth?: 1 | 2 | 4 | 8 | 16; interlace?: boolean;
  /** Colour type 3: RGB entries, and optional alpha per entry (tRNS). */ palette?: [number, number, number][]; alpha?: number[];
  /** The raw samples of one pixel, in the colour type's channel order (a palette index for type 3). */
  sample: (x: number, y: number) => number[];
};
/** Rows of samples, packed at the bit depth, each behind filter byte 0. */
function rows(s: PngSpec, xs: number[], ys: number[]): Buffer {
  const depth = s.bitDepth ?? 8; const ch = CHANNELS[s.colorType]!;
  const out: number[] = [];
  for (const y of ys) {
    out.push(0);
    if (depth === 16) { for (const x of xs) for (const v of s.sample(x, y)) out.push(v >> 8 & 0xff, v & 0xff); continue; }
    if (depth === 8) { for (const x of xs) out.push(...s.sample(x, y)); continue; }
    let acc = 0, bits = 0;
    for (const x of xs) for (const v of s.sample(x, y).slice(0, ch)) { acc = acc << depth | v; bits += depth; if (bits === 8) { out.push(acc); acc = 0; bits = 0; } }
    if (bits) out.push(acc << (8 - bits));
  }
  return Buffer.from(out);
}
export function writePng(s: PngSpec): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(s.width, 0); ihdr.writeUInt32BE(s.height, 4);
  ihdr[8] = s.bitDepth ?? 8; ihdr[9] = s.colorType; ihdr[12] = s.interlace ? 1 : 0;
  const range = (from: number, to: number, step: number) => { const r: number[] = []; for (let i = from; i < to; i += step) r.push(i); return r; };
  const raw = s.interlace
    ? Buffer.concat(ADAM7.map(([x0, y0, dx, dy]) => { const xs = range(x0, s.width, dx), ys = range(y0, s.height, dy); return xs.length && ys.length ? rows(s, xs, ys) : Buffer.alloc(0); }))
    : rows(s, range(0, s.width, 1), range(0, s.height, 1));
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr),
    ...(s.palette ? [chunk("PLTE", Buffer.from(s.palette.flat()))] : []), ...(s.alpha ? [chunk("tRNS", Buffer.from(s.alpha))] : []),
    chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** An 8-bit RGBA, non-interlaced PNG's pixels; throws on anything else. */
export function readRgba(png: Buffer): { width: number; height: number; at: (x: number, y: number) => [number, number, number, number] } {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let off = 8; let width = 0, height = 0; const idat: Buffer[] = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off); const type = png.toString("latin1", off + 4, off + 8); const data = png.subarray(off + 8, off + 8 + len);
    if (crc(png.subarray(off + 4, off + 8 + len)) !== png.readUInt32BE(off + 8 + len)) throw new Error(`bad CRC in ${type}`);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error("not 8-bit RGBA"); }
    if (type === "IDAT") idat.push(data);
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)); const stride = width * 4; const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!; const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? px[y * stride + i - 4]! : 0, b = y ? px[(y - 1) * stride + i]! : 0, c = i >= 4 && y ? px[(y - 1) * stride + i - 4]! : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      px[y * stride + i] = (row[i]! + pred) & 0xff;
    }
  }
  return { width, height, at: (x, y) => { const i = y * stride + x * 4; return [px[i]!, px[i + 1]!, px[i + 2]!, px[i + 3]!]; } };
}
