import type { SettingsCategory } from "../shared/settings-nav";
import { isLight, withAlpha, type Theme } from "./theme";

type Colors = Theme["colors"];
import type { SettingEntry } from "../shared/settings-search.mjs";
import { SETTINGS_INDEX } from "../shared/settings-index.mjs";

const OTHER_LABELS = SETTINGS_INDEX.flatMap(e => [e.label, ...(e.also ?? [])]);

/**
 * Picking a Settings search result (client/settings-search.tsx): no React Native here, so tests drive it directly.
 * A pick opens the setting's folds, leaves the setting for the category screen that shows it (`pendingFor`), and
 * switches there; that screen finds the row in the page (`findSettingRow`) and reveals it.
 */
export const ROOT_ID = "follow-up-settings-body";
/** What a pick left for the category screen that shows it: that screen mounts after the switch and reveals it. */
let pending: { entry: SettingEntry; at: number } | null = null;
const PENDING_MS = 10_000;
/** The pick waiting for `category`'s screen, if one is (and fresh). */
export const pendingFor = (category: string | null) => pending && pending.entry.category === category && Date.now() - pending.at <= PENDING_MS ? pending : null;
/** Done with it: revealed, or given up on. Only the pick it was. */
export const clearPending = (p: { entry: SettingEntry; at: number }) => { if (pending === p) pending = null; };
export const isPending = (p: { entry: SettingEntry; at: number }) => pending === p;

/** Open every fold the setting sits in (`unfold`: client/fold.tsx's openFold), remember it for its screen, and switch there. */
export function pickSetting(entry: SettingEntry, open: (category: SettingsCategory) => void, unfold: (id: string) => void) {
  for (const fold of entry.folds) unfold(fold);
  pending = { entry, at: Date.now() };
  open(entry.category as SettingsCategory);
}

export type Node = { textContent: string | null; children: ArrayLike<Node>; parentElement: Node | null; closest?(s: string): Node | null; scrollIntoView?(o: object): void; animate?(k: object[], o: object): unknown; querySelectorAll?(s: string): ArrayLike<Node> };
export type Doc = { querySelector(s: string): Node | null; querySelectorAll?(s: string): ArrayLike<Node> };

/**
 * The element that draws a setting's row inside `root`: the deepest element whose text is exactly the label (or one
 * of its other labels), widened to its row, the nearest ancestor that also holds its hint and control but no other
 * row. Exported for tests (a fake DOM).
 */
export function findSettingRow(root: Node, entry: Pick<SettingEntry, "label" | "also" | "hint">, others: readonly string[] = OTHER_LABELS): Node | null {
  const labels = new Set([entry.label, ...(entry.also ?? [])].map(s => s.trim()));
  let found: Node | null = null;
  const visit = (n: Node) => {
    if (found) return;
    const own = (n.textContent ?? "").trim();
    if (labels.has(own) && ![...Array.from(n.children)].some(c => labels.has((c.textContent ?? "").trim()))) { found = n; return; }
    if (own.length < Math.min(...[...labels].map(l => l.length))) return;
    for (const c of Array.from(n.children)) visit(c);
  };
  visit(root);
  if (!found) return null;
  // Widen to the row: as long as the parent adds no more than the row's own words (hint, value, a button).
  const room = (entry.hint?.length ?? 0) + 80;
  let row: Node = found;
  const base = (found as Node).textContent?.length ?? 0;
  // A row never holds another setting's label; the card around it does.
  const foreign = others.filter(l => l.length >= 6 && !labels.has(l) && !(entry.hint ?? "").includes(l));
  const holdsAnother = (n: Node) => { const text = n.textContent ?? ""; return foreign.some(l => text.includes(l)); };
  while (row.parentElement && row.parentElement !== root && (row.parentElement.textContent?.length ?? 0) <= base + room && !holdsAnother(row.parentElement)) row = row.parentElement;
  return row;
}


/** Web: scroll the setting's row to the middle of the screen and mark it for a moment. True once it did. */
export function revealSetting(entry: SettingEntry, doc: Doc | undefined, colors: Colors, orSection = false): boolean {
  // Only a root on screen: Paseo can keep the previous category's screen mounted, hidden, with its own copy.
  const roots = Array.from(doc?.querySelectorAll?.(`[data-testid="${ROOT_ID}"]`) ?? []).filter(r => (r as { offsetParent?: unknown }).offsetParent != null);
  let row: ReturnType<typeof findSettingRow> = null;
  for (const root of roots) { row = findSettingRow(root, entry); if (row) break; }
  // Last try: the row never showed (a card still loading, a row inside a folded list), so its section instead.
  if (!row && orSection && entry.section) for (const root of roots) { row = findSettingRow(root, { label: entry.section, hint: null }); if (row) break; }
  if (!row) return false;
  row.scrollIntoView?.({ block: "center", behavior: "smooth" });
  const mark = withAlpha(colors.accent, isLight(colors) ? 0.16 : 0.26);
  row.animate?.([
    { backgroundColor: mark, boxShadow: `inset 0 0 0 2px ${withAlpha(colors.accent, 0.7)}`, borderRadius: "8px" },
    { backgroundColor: mark, boxShadow: `inset 0 0 0 2px ${withAlpha(colors.accent, 0.7)}`, borderRadius: "8px", offset: 0.65 },
    { backgroundColor: "transparent", boxShadow: "inset 0 0 0 2px transparent", borderRadius: "8px" },
  ], { duration: 2800, easing: "ease-out" });
  return true;
}

/**
 * The screen that shows a picked setting reveals it: tries every 100 ms while its rows load (up to 4 s), the section
 * instead on the last try, then forgets the pick. Returns the cleanup. No document (native): forgets the pick.
 */
export function revealPending(category: string | null, doc: Doc | undefined, colors: Colors): (() => void) | undefined {
  const p = pendingFor(category);
  if (!p) return;
  if (!doc) { clearPending(p); return; }
  let tries = 0; let timer: ReturnType<typeof setTimeout>;
  const attempt = () => {
    if (!isPending(p)) return;
    if (revealSetting(p.entry, doc, colors, tries >= 40) || ++tries > 40) { clearPending(p); return; }
    timer = setTimeout(attempt, 100);
  };
  timer = setTimeout(attempt, 60);
  return () => clearTimeout(timer);
}
