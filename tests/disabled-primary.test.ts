import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { contrast, disabledPrimary, type Colors } from "../client/theme";

/** The fill over the card it sits on, as the eye sees it. */
const over = (rgba: string, ground: string) => {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  const base = ground.match(/\w\w/g)!.map(h => parseInt(h, 16));
  return `#${[r, g, b].map((v, i) => Math.round(v * a + base[i] * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
};

// Paseo's default light and dark palettes (packages/app/src/styles/theme.ts), the slice a button reads.
const light = { surface0: "#ffffff", surface1: "#fafafa", surface2: "#f4f4f5", foreground: "#1a1a1e", foregroundMuted: "#71717a", accent: "#20744A" } as Colors;
const dark = { surface0: "#181B1A", surface1: "#1E2120", surface2: "#272A29", foreground: "#e8e8e8", foregroundMuted: "#A1A5A4", accent: "#20744A" } as Colors;

test("P2-10: a disabled primary keeps a faint accent tint and a legible label, not a faded accent", () => {
  for (const c of [light, dark]) {
    const { fill, text } = disabledPrimary(c);
    assert.notEqual(fill, c.accent, "never the solid accent on a button you can't press");
    for (const ground of [c.surface0, c.surface1]) {
      const seen = over(fill, ground);
      assert.ok(contrast(text, seen)! >= 4, `label contrast ${contrast(text, seen)?.toFixed(2)} on ${seen}`);
    }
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

test("D-P2-2: Dispatch's bar buttons read as off while the actions wait: the token on the primary, flat outlined ones, no key hints", async () => {
  const row = await readFile("client/action-row.tsx", "utf8");
  assert.match(row, /const off = primary && disabled \? disabledPrimary\(c\) : null;/);
  assert.match(row, /: off \? \{ backgroundColor: off\.fill, borderWidth: 1, borderColor: withAlpha\(c\.border, 0\.6\) \}/, "a disabled primary is the token's tint in the outlined ones' light hairline");
  assert.match(row, /: disabled \? \{ borderWidth: 1, borderColor: withAlpha\(c\.border, 0\.6\), backgroundColor: "transparent" \}/, "an outlined one goes flat");
  assert.match(row, /fontWeight: disabled \? "500" : "600"/, "every disabled label drops the bold");
  assert.match(row, /\{b\.key && !disabled && !compact/, "no ↵ or Alt ↵ on a button that can't run");
});
