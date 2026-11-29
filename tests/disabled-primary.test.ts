import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { contrast, disabledPrimary, type Colors } from "../client/theme";

// Paseo's default light and dark palettes (packages/app/src/styles/theme.ts), the slice a button reads.
const light = { surface2: "#f4f4f5", foregroundMuted: "#71717a", accent: "#20744A" } as Colors;
const dark = { surface2: "#272A29", foregroundMuted: "#A1A5A4", accent: "#20744A" } as Colors;

test("P2-10: a disabled primary is neutral and legible, not a faded accent", () => {
  for (const c of [light, dark]) {
    const { fill, text } = disabledPrimary(c);
    assert.notEqual(fill, c.accent, "no accent on a button you can't press");
    assert.ok(contrast(text, fill)! >= 4, `label contrast ${contrast(text, fill)?.toFixed(2)} on ${fill}`);
  }
});

test("P2-10: both primary buttons paint disabled with the token, at full opacity, and drop the key hint", async () => {
  const kit = await readFile("client/kit.tsx", "utf8");
  assert.match(kit, /kind === "primary" && disabled && !loading \? disabledPrimary\(c\)/);
  assert.match(kit, /opacity: disabled && !off \? 0\.45 : 1/, "the token is not faded on top");
  assert.match(kit, /\(shortcut \|\| keyHint\) && !inactive &&/, "no ⌘↵ hint on a button that can't run");
  const brief = await readFile("client/brief.tsx", "utf8");
  assert.match(brief, /primary && disabled \? disabledPrimary\(c\)/);
  assert.match(brief, /shortcut && !disabled &&/);
});
