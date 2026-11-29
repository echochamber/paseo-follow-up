import { imagesAsWords } from "./markdown";
/** Lines a long message (yours, another agent's) and a reply show before Show more, in the Chat section (client/turn-view.tsx). */
export const CLAMP = { message: 4, reply: 10 } as const;
/** Whether text runs past `lines` at roughly `perLine` characters a line: a hard newline counts as a line. */
export function overflows(text: string, lines: number, perLine = 60): boolean {
  let used = 0;
  // An image counts as its alt words, never its path; a thumbnail is drawn outside the line budget (client/rich-text.tsx).
  for (const l of imagesAsWords(text).split("\n")) { used += Math.max(1, Math.ceil(l.length / perLine)); if (used > lines) return true; }
  return false;
}
