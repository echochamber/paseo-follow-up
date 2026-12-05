/**
 * A cut ask line shows itself whole on hover (`a-cut-ask-line-shows-itself-whole`). A Needs-you row's ask line
 * ("Question · After you merge the green PRs #22 and #23, which…") is cut to the row's width; on desktop web a rest or
 * keyboard focus on the row opens a small card beside it with the whole line, wrapped. The pure parts live here: when
 * a line counts as cut, and where the card goes. Timing is the agent peek's own machine (`peekStep`, shared/peek.ts).
 */
import type { FloatBox } from "./floating";

/** The card's reading width and the height past which it fades out (about 11 lines of 13/19 text plus padding). */
export const LINE_CARD = { width: 400, maxHeight: 232, gap: 8, margin: 8 } as const;

/**
 * A line is cut when its box holds less than its text: wider than the box (one line, `nowrap` with an ellipsis) or
 * taller (a line clamp). A pixel of rounding is not a cut. An unmeasured box (0 wide) is not cut either.
 */
export function isCut(m: { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number }): boolean {
  if (m.clientWidth <= 0 || m.clientHeight <= 0) return false;
  return m.scrollWidth > m.clientWidth + 1 || m.scrollHeight > m.clientHeight + 1;
}

export type LineCardSide = "right" | "left" | "below" | "above";

/**
 * Where the card goes, in viewport coordinates: beside the row, into the room it has (right of a sidebar row, into
 * the main area; left of a row in a side panel at the window's right edge), its top level with the row's and moved up
 * as far as it needs to stay in the window (so a row near the bottom gets a card that ends above the edge). With no room
 * on either side (a narrow window), under the row, or above it when the room below is short. Never over the row itself
 * when it can help it, and never past the window's margin.
 */
export function lineCardPlace(row: FloatBox, size: { width: number; height: number }, viewport: FloatBox): { left: number; top: number; width: number; maxHeight: number; side: LineCardSide } {
  const { gap, margin } = LINE_CARD;
  const vx = viewport.x, vy = viewport.y, vr = viewport.x + viewport.width, vb = viewport.y + viewport.height;
  const width = Math.max(0, Math.min(size.width, viewport.width - 2 * margin));
  const maxHeight = Math.max(0, Math.min(LINE_CARD.maxHeight, viewport.height - 2 * margin));
  const height = Math.min(size.height, maxHeight);
  const clampTop = (t: number) => Math.max(vy + margin, Math.min(t, vb - margin - height));
  const clampLeft = (l: number) => Math.max(vx + margin, Math.min(l, vr - margin - width));
  const right = row.x + row.width + gap;
  if (right + width <= vr - margin) return { left: right, top: clampTop(row.y), width, maxHeight, side: "right" };
  const left = row.x - gap - width;
  if (left >= vx + margin) return { left, top: clampTop(row.y), width, maxHeight, side: "left" };
  const below = row.y + row.height + 4;
  if (below + height <= vb - margin) return { left: clampLeft(row.x), top: below, width, maxHeight, side: "below" };
  return { left: clampLeft(row.x), top: clampTop(row.y - 4 - height), width, maxHeight, side: "above" };
}
