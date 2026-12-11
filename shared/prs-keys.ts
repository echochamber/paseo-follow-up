/**
 * The Pull requests page's keys (desktop and web; docs/prs.md#keys, invariant 370), the one list its keys sheet draws
 * and its handler reads. The walk itself (↑/↓, J/K, Home/End, ↵/O, S) is Home's (`listMove`, shared/list-keys.ts); the
 * page adds selection, its two row actions, the next section and Esc. Pure, so tests run it without a DOM.
 */
import type { ListKeyEvent } from "./list-keys";
import { batchOf, type BatchAction, type Inbox } from "./pr-inbox";
import { prRef } from "./forge";

export type PrsKeyAction = "search" | "walk" | "edge" | "section" | "open" | "select" | "extend" | "merge" | "approve" | "comment" | "box" | "close" | "clear" | "keys";

/**
 * Every key the page handles, in the sheet's order. `combos` in Paseo's spelling, checked against PASEO_BOUND
 * (tests/prs-keys.test.ts); `when` is the state the key works in, and the sheet lists a key only then.
 */
export const PRS_KEYS: readonly { key: string; what: string; action: PrsKeyAction; combos: readonly string[]; when?: "rows" | "sections" | "pane" | "selection" | "merge" | "approve" | "quote" | "image" }[] = [
  { key: "↑ ↓ / J K", what: "Move through the list", action: "walk", combos: ["ArrowUp", "ArrowDown", "J", "K"], when: "rows" },
  { key: "Home / End", what: "First or last row", action: "edge", combos: ["Home", "End"], when: "rows" },
  { key: "G", what: "Next section", action: "section", combos: ["G"], when: "sections" },
  { key: "↵ / O", what: "Open it in the pane", action: "open", combos: ["Enter", "O"], when: "rows" },
  { key: "X", what: "Select it", action: "select", combos: ["X"], when: "rows" },
  { key: "⇧J ⇧K", what: "Extend the selection", action: "extend", combos: ["Shift+J", "Shift+K"], when: "rows" },
  { key: "⇧click", what: "Select every row up to it", action: "extend", combos: [], when: "rows" },
  { key: "M", what: "Merge", action: "merge", combos: ["M"], when: "merge" },
  { key: "A", what: "Approve", action: "approve", combos: ["A"], when: "approve" },
  // Text selected in the pane's description (invariant 384): C opens the comment composer under it, as its button does.
  { key: "C", what: "Comment on the selected text", action: "comment", combos: ["C"], when: "quote" },
  // A description image open in the pane's viewer: B drops a box, arrows move it, ⇧ arrows resize it, Enter comments.
  { key: "B", what: "Draw a box on the image", action: "box", combos: ["B"], when: "image" },
  { key: "Esc", what: "Close the pane", action: "close", combos: ["Escape"], when: "pane" },
  { key: "Esc", what: "Clear the selection", action: "clear", combos: ["Escape"], when: "selection" },
  { key: "/", what: "Search the list", action: "search", combos: ["/"], when: "rows" },
  { key: "S", what: "Show the keys", action: "keys", combos: ["S"] },
];

/** The page's own keys, past the shared walk: what a key does, or null (another control's, or nothing). */
export type PrsKey = "search" | "select" | "extend-next" | "extend-prev" | "merge" | "approve" | "section" | "esc";

/**
 * Which page key an event is. Plain keys only (Shift for the two extends); never with ⌘, Ctrl or Alt, which stay
 * Paseo's, and never while typing: a field keeps its letters and its Esc.
 */
export function prsKey(e: ListKeyEvent, typing: boolean): PrsKey | null {
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.shiftKey) return e.key === "J" || e.key === "j" ? "extend-next" : e.key === "K" || e.key === "k" ? "extend-prev" : null;
  switch (e.key) {
    case "/": return "search";
    case "x": return "select";
    case "m": return "merge";
    case "a": return "approve";
    case "g": return "section";
    case "Escape": return "esc";
    default: return null;
  }
}

/** The rows between two (both included), in the list's order; [] when either left the list. */
export function rangeKeys(order: readonly string[], a: string, b: string): string[] {
  const i = order.indexOf(a); const j = order.indexOf(b);
  if (i < 0 || j < 0) return [];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/**
 * A range select (Shift+J/K, Shift+click): what was selected when the range started (`base`) plus every row from the
 * anchor to `to`. Moving back toward the anchor gives rows up again; the base stays. In the list's order.
 */
export function extendSelection(input: { order: readonly string[]; base: readonly string[]; anchor: string; to: string }): string[] {
  const { order, base, anchor, to } = input;
  const take = new Set([...base, ...rangeKeys(order, anchor, to)]);
  const inOrder = order.filter(k => take.has(k));
  // A selected row the list no longer draws (another page of a section) stays selected.
  return [...inOrder, ...base.filter(k => !order.includes(k))];
}

/**
 * G: the first row of the next section after the cursor's, wrapping to the first section; from no row, the first row.
 * Sections as the list draws them (a folded one has no rows, so it is never a stop).
 */
export function nextSectionKey(rows: readonly { key: string; section: string }[], from: string | null): string | null {
  if (!rows.length) return null;
  const at = from === null ? -1 : rows.findIndex(r => r.key === from);
  if (at < 0) return rows[0]!.key;
  const section = rows[at]!.section;
  const next = rows.slice(at + 1).find(r => r.section !== section);
  return next ? next.key : rows[0]!.section === section ? null : rows[0]!.key;
}

/** What M and A act on: the selection when there is one, else the cursor's row. */
export function keyTargets(selected: readonly string[], cursor: string | null): string[] {
  return selected.length ? [...selected] : cursor ? [cursor] : [];
}

/**
 * M or A: the batch the key runs, the same plan as the batch bar's button and `pr_batch` (batchPlan's rules), or null
 * when none of the targets takes it (the key does nothing, and the sheet leaves it out). A row whose click is still
 * running is never sent twice.
 */
export function keyBatch(action: "merge" | "approve", targets: readonly string[], inbox: Pick<Inbox, "rows" | "stacks">, running: (key: string) => boolean = () => false): BatchAction | null {
  const keys = targets.filter(k => !running(k));
  if (!keys.length) return null;
  return batchOf(keys, inbox).find(b => b.action === action) ?? null;
}

export type PrsKeysState = {
  rows: number; sections: number; pane: boolean; selected: number;
  merge: BatchAction | null; approve: BatchAction | null;
  /** Text is selected in the pane's description: C comments on it. */ quote?: boolean;
  /** A description image is open in the pane's viewer: B draws a box on it. */ image?: boolean;
  /** The cursor's row when nothing is selected (M and A name it). */
  cursor: string | null;
};

/**
 * The keys sheet: only the keys that work right now. M and A say what they'd do ("Merge #2210", "Merge 4" like the
 * batch bar's button); Esc says what it closes (the pane first).
 */
export function prsKeysSheet(s: PrsKeysState): { title: string; keys: { key: string; what: string }[] }[] {
  const works = (k: typeof PRS_KEYS[number]) => {
    switch (k.when) {
      case undefined: return true;
      case "rows": return s.rows > 0;
      case "sections": return s.sections > 1;
      case "pane": return s.pane;
      case "selection": return !s.pane && s.selected > 0;
      case "merge": return !!s.merge;
      case "approve": return !!s.approve;
      case "quote": return !!s.quote;
      case "image": return !!s.image;
    }
  };
  const named = (k: typeof PRS_KEYS[number]) => {
    const b = k.action === "merge" ? s.merge : k.action === "approve" ? s.approve : null;
    if (!b) return k.what;
    return s.selected > 0 ? b.label : `${k.what} ${b.keys.length === 1 ? prRef(b.keys[0]!) : `${b.keys.length}`}`;
  };
  const shown = PRS_KEYS.filter(works);
  const acts = new Set<PrsKeyAction>(["merge", "approve", "comment", "box", "close", "clear"]);
  const rows = (keep: boolean) => shown.filter(k => acts.has(k.action) === keep).map(k => ({ key: k.key, what: named(k) }));
  return [
    { title: "In the list", keys: rows(false) },
    { title: s.selected > 0 ? `On ${s.selected} selected` : "Now", keys: rows(true) },
  ];
}

/** C on a selection in the pane's description (invariant 384): plain c only, never while typing. */
export const commentKey = (e: ListKeyEvent, typing: boolean): boolean => !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === "c";

/** B in the pane's image viewer (invariant 386): plain b only, never while typing (the composer's field). */
export const boxKey = (e: ListKeyEvent, typing: boolean): boolean => !typing && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key === "b";
