/**
 * How an answer option draws, on every surface that shows one (client/option-list.tsx: the new view's reader, the side
 * panel, the question sheet, the pill, Needs you, the chat's cards and the updates picker). One grouped list with
 * hairline dividers, not separate bordered cards with gaps; tightest on a phone, where a row still makes a 44 px target.
 */
export type OptionMetrics = {
  /** Row padding. */ padV: number; padH: number;
  /** A touch target's floor. */ minHeight: number;
  /** The label's line and the consequence's type; no gap between them. */ labelLine: number; consequenceSize: number; consequenceLine: number;
  /** A boxed letter (a keyboard picks by it) or a plain one (touch). */ boxed: boolean;
};

/** `compact`: a phone. `dense`: the pill and the newspaper's side column. `fine`: a fine pointer (a mouse, so a keyboard). */
export function optionMetrics(o: { compact: boolean; dense: boolean; fine: boolean; still?: boolean }): OptionMetrics {
  const boxed = o.fine && !o.compact;
  // A phone: 4 px above and below, an 18 px label line, 16 px consequence lines and a 1 px divider; a one-line row is
  // lifted to 44 px by minHeight, so the padding never has to be what makes the target.
  if (o.compact) return { padV: 4, padH: 12, minHeight: o.still ? 0 : 44, labelLine: 18, consequenceSize: 12, consequenceLine: 16, boxed };
  return { padV: o.dense ? 5 : 6, padH: o.dense ? 8 : 10, minHeight: 0, labelLine: 20, consequenceSize: 12, consequenceLine: 16, boxed };
}
