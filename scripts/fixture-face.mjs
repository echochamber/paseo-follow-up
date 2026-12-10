import { deflateSync } from "node:zlib";

/**
 * Invented faces for harness renders (invariant 393): a 64 px PNG per login, never a real picture, login or URL.
 * scripts/fake-github.mjs serves them at /avatars/<login>. Each login gets its own colour pair (12 spread hues) and one
 * of three shapes (a head and shoulders, a 5×5 mirrored grid, rings), so two people never read as the same default
 * picture. Logins in `FIXTURE_NO_FACE`, or starting "noface", answer 404, so a render shows the initials a missing
 * picture leaves beside the faces that load.
 */
export const FIXTURE_NO_FACE = ["rin-q"];
export const hasNoFace = login => FIXTURE_NO_FACE.includes(login) || /^noface/.test(login);

const PALETTE = [
  [[0xd9, 0x4f, 0x3d], [0xfb, 0xe3, 0xc8]], [[0x2f, 0x6f, 0xd6], [0xd8, 0xe8, 0xff]], [[0x2e, 0x9e, 0x6b], [0xe6, 0xf7, 0xc9]],
  [[0x8e, 0x44, 0xc9], [0xf1, 0xd9, 0xff]], [[0xe0, 0x9a, 0x1c], [0x4a, 0x2c, 0x06]], [[0x1f, 0x8a, 0x99], [0xff, 0xf1, 0xd6]],
  [[0xc2, 0x3b, 0x7a], [0xff, 0xdc, 0xec]], [[0x55, 0x60, 0x6e], [0xff, 0xd5, 0x6b]], [[0x6b, 0x8e, 0x23], [0x22, 0x33, 0x08]],
  [[0xf2, 0x6d, 0x21], [0x2b, 0x1a, 0x44]], [[0x3b, 0x3f, 0xa8], [0xb9, 0xf2, 0xe4]], [[0xa8, 0x5a, 0x32], [0xff, 0xe8, 0xb0]],
];

/** FNV-1a, then mixed, so near-identical logins land apart. */
function hash(s) {
  let h = 0x811c9dc5; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  // murmur3's finaliser: FNV alone left the fixture's "dana-l" and "kai-dev" the same colour and shape.
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16; return h >>> 0;
}

export function fixtureFace(login, px = 64) {
  const h = hash(login);
  const [bg, fg] = PALETTE[h % PALETTE.length];
  const shape = (h >>> 8) % 3;
  const bits = h >>> 11; // 15 bits for the grid's left half and middle column
  const inside = (x, y) => {
    const u = (x + 0.5) / px - 0.5, v = (y + 0.5) / px;
    if (shape === 0) return (u * u) / 0.032 + ((v - 0.4) ** 2) / 0.04 <= 1 || (v > 0.72 && (u * u) / 0.1 + ((v - 1.02) ** 2) / 0.09 <= 1);
    if (shape === 1) {
      const cell = Math.floor(((x / px) - 0.1) / 0.16), row = Math.floor(((y / px) - 0.1) / 0.16);
      if (cell < 0 || cell > 4 || row < 0 || row > 4) return false;
      const col = cell > 2 ? 4 - cell : cell;
      return ((bits >>> (row * 3 + col)) & 1) === 1;
    }
    const r = Math.hypot(u, v - 0.5);
    return (r > 0.12 && r < 0.2) || (r > 0.3 && r < 0.38);
  };
  const rows = [];
  for (let y = 0; y < px; y++) { const row = [0]; for (let x = 0; x < px; x++) row.push(...(inside(x, y) ? fg : bg)); rows.push(Buffer.from(row)); }
  const crc = buf => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
