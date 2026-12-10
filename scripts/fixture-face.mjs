import { deflateSync } from "node:zlib";

/**
 * An invented face for harness renders (invariant 393): a 64 px PNG, a background in a hue from the login, and a
 * lighter head and shoulders. No real picture, login or URL; scripts/fake-github.mjs serves it at /avatars/<login>.
 */
export function fixtureFace(login, px = 64) {
  let h = 0; for (const ch of String(login)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const rgb = (l, s) => { const a = s * Math.min(l, 1 - l); const f = n => { const k = (n + hue / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; };
  const bg = rgb(0.42, 0.45), fg = rgb(0.82, 0.35);
  const rows = [];
  for (let y = 0; y < px; y++) {
    const row = [0];
    for (let x = 0; x < px; x++) {
      const u = (x + 0.5) / px - 0.5, v = (y + 0.5) / px;
      const head = (u * u) / 0.032 + ((v - 0.4) ** 2) / 0.04 <= 1;
      const body = v > 0.72 && (u * u) / 0.1 + ((v - 1.02) ** 2) / 0.09 <= 1;
      row.push(...(head || body ? fg : bg));
    }
    rows.push(Buffer.from(row));
  }
  const crc = buf => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
