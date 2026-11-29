/** The tallest a field may be dragged by hand (client/grow.ts). */
export const HAND_MAX = 480;

/**
 * A growing field's height (the-box-grows-with-the-words): its content's height, at least `min` and at most `max`,
 * then it scrolls. A height dragged by hand (`hand`) is the new floor, and raises the ceiling when past `max`.
 */
export function growHeight(content: number, min: number, max: number, hand: number | null = null): number {
  const floor = hand ? Math.max(min, Math.min(HAND_MAX, hand)) : min;
  const ceiling = Math.max(max, floor);
  return Math.ceil(Math.max(floor, Math.min(ceiling, content)));
}

/** The reply box's sizes: phones and desktop. Desktop also takes the drag handle. */
export const REPLY_LINES = { phone: { min: 46, max: 200 }, desktop: { min: 36, max: 240 } } as const;
