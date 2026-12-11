/**
 * A box drawn into a PNG's own pixels (invariant 411, `gitlab-box-is-a-png`): the GitLab review's image comment uploads
 * the description's PNG again with the box on it, so GitLab stores and serves a plain image. Node's zlib only (async,
 * off the event loop), no dependency, at most 4K: read the PNG (every colour type and bit depth, Adam7 too), draw the
 * box like the pane does (amber over a dark edge), write it back as 8-bit RGBA. Anything it can't read safely is null, and the comment keeps the original
 * image and the box in words. Loaded only with server/gitlab-review.ts (invariant 335).
 */
import { promisify } from "node:util";
import { deflate as deflateCb, inflate as inflateCb } from "node:zlib";
import type { Box } from "../shared/pr-review";

// zlib's async forms: (de)compression runs on libuv's pool, not the shared daemon's event loop.
const inflate = promisify(inflateCb), deflate = promisify(deflateCb);

/** The box's ink: the pending amber the pane draws boxes in, over a dark edge so it reads on light and dark pictures. */
export const BOX_INK: readonly [number, number, number] = [0xf5, 0xa5, 0x24];
export const BOX_EDGE: readonly [number, number, number] = [0x1a, 0x1a, 0x1a];
/** The largest picture drawn on (4K, 3840 × 2160 pixels, about 33 MB as RGBA in the shared daemon): past it the comment
 * keeps the original image and the box in words, nothing is allocated. */
export const BOX_MAX_PIXELS = 3840 * 2160;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

type Header = { width: number; height: number; depth: number; type: number; interlace: boolean };
type Decoded = { width: number; height: number; rgba: Buffer };

/** The PNG as 8-bit RGBA, or null (not a PNG, a bad chunk, too big, or an image the format doesn't allow). */
export async function decodePng(png: Buffer): Promise<Decoded | null> {
  if (png.length < 33 || SIGNATURE.some((b, i) => png[i] !== b)) return null;
  let off = 8; let h: Header | null = null; let plte: Buffer | null = null; let trns: Buffer | null = null; const idat: Buffer[] = []; let end = false;
  while (off + 12 <= png.length && !end) {
    const len = png.readUInt32BE(off); const type = png.toString("latin1", off + 4, off + 8);
    if (off + 12 + len > png.length) return null;
    if (crc32(png.subarray(off + 4, off + 8 + len)) !== png.readUInt32BE(off + 8 + len)) return null;
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      if (len !== 13) return null;
      h = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8]!, type: data[9]!, interlace: data[12] === 1 };
      if (!h.width || !h.height || h.width * h.height > BOX_MAX_PIXELS || !DEPTHS[h.type]?.includes(h.depth) || data[10] !== 0 || data[11] !== 0 || data[12]! > 1) return null;
    } else if (type === "PLTE") plte = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") end = true;
    off += 12 + len;
  }
  if (!h || !end || !idat.length || (h.type === 3 && !plte)) return null;
  const { width, height, depth, type } = h;
  const ch = CHANNELS[type]!; const bpp = Math.max(1, (ch * depth) >> 3);
  const passes = h.interlace
    ? ADAM7.map(([x0, y0, dx, dy]) => ({ x0, y0, dx, dy, w: Math.ceil((width - x0) / dx), h: Math.ceil((height - y0) / dy) })).filter(p => p.w > 0 && p.h > 0)
    : [{ x0: 0, y0: 0, dx: 1, dy: 1, w: width, h: height }];
  const rowBytes = (w: number) => Math.ceil((w * ch * depth) / 8);
  const expected = passes.reduce((n, p) => n + (rowBytes(p.w) + 1) * p.h, 0);
  let raw: Buffer;
  try { raw = await inflate(Buffer.concat(idat), { maxOutputLength: expected }); } catch { return null; }
  if (raw.length < expected) return null;
  const rgba = Buffer.alloc(width * height * 4);
  const max = (1 << Math.min(depth, 8)) - 1;
  const t16 = (i: number) => trns && trns.length >= i + 2 ? trns.readUInt16BE(i) : -1;
  let at = 0;
  for (const p of passes) {
    const stride = rowBytes(p.w); let prev = Buffer.alloc(stride);
    for (let y = 0; y < p.h; y++) {
      const filter = raw[at]!; const row = Buffer.from(raw.subarray(at + 1, at + 1 + stride)); at += stride + 1;
      if (filter > 4) return null;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? row[i - bpp]! : 0, b = prev[i]!, c = i >= bpp ? prev[i - bpp]! : 0;
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        row[i] = (row[i]! + (filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      prev = row;
      // One sample: its raw value (16-bit kept whole for tRNS) and its 8-bit value.
      const sample = (x: number, k: number): [number, number] => {
        if (depth === 16) { const v = row.readUInt16BE((x * ch + k) * 2); return [v, v >> 8]; }
        if (depth === 8) { const v = row[x * ch + k]!; return [v, v]; }
        const bit = (x * ch + k) * depth; const v = (row[bit >> 3]! >> (8 - depth - (bit & 7))) & max;
        return [v, type === 3 ? v : Math.round((v * 255) / max)];
      };
      for (let x = 0; x < p.w; x++) {
        const o = (((p.y0 + y * p.dy) * width) + p.x0 + x * p.dx) * 4;
        if (type === 3) {
          const [i] = sample(x, 0); if (i * 3 + 2 >= plte!.length) return null;
          rgba[o] = plte![i * 3]!; rgba[o + 1] = plte![i * 3 + 1]!; rgba[o + 2] = plte![i * 3 + 2]!; rgba[o + 3] = trns && i < trns.length ? trns[i]! : 255;
        } else if (type === 0 || type === 4) {
          const [g, g8] = sample(x, 0);
          rgba[o] = rgba[o + 1] = rgba[o + 2] = g8; rgba[o + 3] = type === 4 ? sample(x, 1)[1] : g === t16(0) ? 0 : 255;
        } else {
          const [r, r8] = sample(x, 0), [g, g8] = sample(x, 1), [b, b8] = sample(x, 2);
          rgba[o] = r8; rgba[o + 1] = g8; rgba[o + 2] = b8; rgba[o + 3] = type === 6 ? sample(x, 3)[1] : r === t16(0) && g === t16(2) && b === t16(4) ? 0 : 255;
        }
      }
    }
  }
  return { width, height, rgba };
}

/** 8-bit RGBA as a PNG: one IDAT, each row filtered Sub (small for screenshots and photos alike). */
export async function encodePng({ width, height, rgba }: Decoded): Promise<Buffer> {
  const stride = width * 4; const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1); raw[o] = 1;
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (rgba[y * stride + i]! - (i >= 4 ? rgba[y * stride + i - 4]! : 0)) & 0xff;
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from(SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", await deflate(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** Paints the band of thickness `t` centred on the box's edges: every pixel whose centre is inside the outer and not the inner. */
function band(img: Decoded, r: { x: number; y: number; w: number; h: number }, t: number, ink: readonly [number, number, number]) {
  const ox0 = r.x - t / 2, oy0 = r.y - t / 2, ox1 = r.x + r.w + t / 2, oy1 = r.y + r.h + t / 2;
  const ix0 = r.x + t / 2, iy0 = r.y + t / 2, ix1 = r.x + r.w - t / 2, iy1 = r.y + r.h - t / 2;
  for (let y = Math.max(0, Math.floor(oy0)); y < Math.min(img.height, Math.ceil(oy1)); y++) {
    for (let x = Math.max(0, Math.floor(ox0)); x < Math.min(img.width, Math.ceil(ox1)); x++) {
      const cx = x + 0.5, cy = y + 0.5;
      if (cx < ox0 || cx >= ox1 || cy < oy0 || cy >= oy1) continue;
      if (cx >= ix0 && cx < ix1 && cy >= iy0 && cy < iy1) continue;
      const o = (y * img.width + x) * 4; img.rgba[o] = ink[0]; img.rgba[o + 1] = ink[1]; img.rgba[o + 2] = ink[2]; img.rgba[o + 3] = 255;
    }
  }
}

/** The PNG with the box drawn in (fractions of the image from its top left), or null when it can't be read safely. */
export async function drawBoxOnPng(png: Buffer, box: Box): Promise<Buffer | null> {
  const img = await decodePng(png); if (!img) return null;
  const stroke = Math.max(3, Math.round(Math.min(img.width, img.height) / 150));
  const r = { x: box.x * img.width, y: box.y * img.height, w: box.w * img.width, h: box.h * img.height };
  band(img, r, stroke + 2, BOX_EDGE); band(img, r, stroke, BOX_INK);
  return await encodePng(img);
}
