import { test } from "node:test";
import assert from "node:assert/strict";
import { BOX_MAX_PIXELS, drawBoxOnPng } from "../server/png-box";
import { readRgba, writePng, type PngSpec } from "./support/png";

// Invariant 411: a box on a GitLab upload goes as the same PNG with the box drawn into its pixels (Node's zlib only, no
// dependency), so GitLab serves it as an image. Invented images only.
const BOX = { x: 0.6, y: 0.1, w: 0.3, h: 0.2 }; // 640×360: x 384-576, y 36-108; stroke 3, dark edge 5
const AMBER = [0xf5, 0xa5, 0x24, 255], DARK = [0x1a, 0x1a, 0x1a, 255];
const spec = (s: Partial<PngSpec> & Pick<PngSpec, "colorType" | "sample">): PngSpec => ({ width: 640, height: 360, ...s });

test("gitlab-box-is-a-png: the box is drawn into the picture's own pixels, amber over a dark edge, nothing else changes", async () => {
  const out = await drawBoxOnPng(writePng(spec({ colorType: 2, sample: (x, y) => [x % 256, y % 256, 7] })), BOX);
  assert.ok(out, "a PNG takes the box");
  const img = readRgba(out!);
  assert.deepEqual([img.width, img.height], [640, 360]);
  assert.deepEqual(img.at(383, 72), AMBER, "the left edge");
  assert.deepEqual(img.at(480, 35), AMBER, "the top edge");
  assert.deepEqual(img.at(381, 72), DARK, "the dark edge outside it");
  assert.deepEqual(img.at(385, 72), DARK, "and inside it");
  assert.deepEqual(img.at(387, 72), [387 % 256, 72, 7, 255], "inside the box: the picture");
  assert.deepEqual(img.at(380, 72), [380 % 256, 72, 7, 255], "outside the box: the picture");
  assert.deepEqual(img.at(10, 300), [10, 44, 7, 255]);
});

test("gitlab-box-is-a-png: every colour type and bit depth a PNG can have reads right, interlaced too", async () => {
  const cases: [string, PngSpec, number[]][] = [
    ["grey 8", spec({ colorType: 0, sample: () => [128] }), [128, 128, 128, 255]],
    ["grey 1-bit", spec({ colorType: 0, bitDepth: 1, sample: (x) => [x % 2] }), [255, 255, 255, 255]],
    ["grey 16", spec({ colorType: 0, bitDepth: 16, sample: () => [0x8080] }), [128, 128, 128, 255]],
    ["palette 4-bit with alpha", spec({ colorType: 3, bitDepth: 4, palette: [[0, 0, 0], [9, 9, 9], [10, 20, 30]], alpha: [255, 255, 200], sample: () => [2] }), [10, 20, 30, 200]],
    ["grey and alpha", spec({ colorType: 4, sample: () => [50, 100] }), [50, 50, 50, 100]],
    ["RGBA 16", spec({ colorType: 6, bitDepth: 16, sample: () => [0xff00, 0x8000, 0, 0xffff] }), [255, 128, 0, 255]],
    ["RGB interlaced", spec({ colorType: 2, interlace: true, sample: (x, y) => [x % 256, y % 256, 7] }), [11, 44, 7, 255]],
  ];
  for (const [name, s, want] of cases) {
    const out = await drawBoxOnPng(writePng(s), BOX);
    assert.ok(out, name);
    const img = readRgba(out!);
    assert.deepEqual(img.at(11, 300), want, name);
    assert.deepEqual(img.at(383, 72), AMBER, `${name}: the box`);
  }
  const odd = readRgba((await drawBoxOnPng(writePng({ width: 13, height: 7, colorType: 2, interlace: true, sample: (x, y) => [x * 10, y * 30, 1] }), { x: 0, y: 0, w: 1, h: 1 }))!);
  assert.deepEqual(odd.at(6, 3), [60, 90, 1, 255], "Adam7 with sizes that leave passes short");
});

test("gitlab-box-is-a-png: anything it can't read safely is null (the comment keeps the original image and words)", async () => {
  const good = writePng(spec({ colorType: 2, sample: () => [1, 2, 3] }));
  assert.equal(await drawBoxOnPng(Buffer.from("not a png at all"), BOX), null);
  assert.equal(await drawBoxOnPng(good.subarray(0, good.length - 30), BOX), null, "truncated");
  const huge = Buffer.from(good); huge.writeUInt32BE(100_000, 16); huge.writeUInt32BE(100_000, 20);
  assert.equal(await drawBoxOnPng(huge, BOX), null, "a header that claims 10 billion pixels is refused before anything is allocated");
  const bad = Buffer.from(good); bad[24] = 3; // RGB at 3 bits: not a PNG combination
  assert.equal(await drawBoxOnPng(bad, BOX), null);
});

test("gitlab-box-is-a-png: 4K (3840 × 2160) is the largest picture drawn on; past it null, so the daemon's memory stays small", async () => {
  const flat = (width: number, height: number) => writePng({ width, height, colorType: 0, bitDepth: 1, sample: () => [1] });
  assert.equal(BOX_MAX_PIXELS, 3840 * 2160);
  assert.ok(await drawBoxOnPng(flat(3840, 2160), BOX), "a 4K screenshot takes the box");
  assert.equal(await drawBoxOnPng(flat(3841, 2160), BOX), null, "one column more");
  assert.equal(await drawBoxOnPng(flat(2160, 3841), BOX), null, "a tall one past it too");
});

test("gitlab-box-is-a-png: (de)compression runs off the event loop (zlib's async inflate and deflate)", async () => {
  const pending = drawBoxOnPng(writePng(spec({ colorType: 2, sample: () => [1, 2, 3] })), BOX);
  assert.ok(pending instanceof Promise, "drawBoxOnPng returns a promise");
  assert.ok(await pending);
});
