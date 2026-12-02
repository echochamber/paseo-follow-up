/**
 * Removing is instant (invariant 202, `every-remove-is-instant`). 2026-12-02, the developer: "when removing custom
 * panels, it takes a couple seconds instead of being instant". The moment the developer removes something (a shown
 * card's ⋯ → Remove, the Needs-you x on any item), the client holds it as removed (client/pending-removals.ts) and every
 * surface reads its workspaces through `withPendingRemovals`, beside the answers in flight (shared/optimistic-answers.ts):
 * the card leaves `shownCards`, the item reads dismissed exactly as the server will record it (server/dismiss.ts), so
 * the view, Home, the pill and every count agree at once and nothing moves when the server's copy lands. A refusal
 * drops the entry, so the item is back, with a one-line note saying why.
 */
import { allNeeds, dismissPrint, type NeedItem } from "./attention";
import { DISMISS_REASON } from "./questions";
import type { Workspace } from "./model";

/** A removal on its way; `confirmed`: the server replied, kept only until its copy shows it. */
export type PendingRemoval = { at: number; confirmed?: boolean };
/** What is removed: a shown card (`card:<id>`) or a Needs-you item, by its key (`question:Q1`, `merge:example/app#12`…). */
export const cardRemoval = (cardId: string) => `card:${cardId}`;
const cardOf = (what: string) => what.startsWith("card:") ? what.slice(5) : null;

type Q = { id: string; answer: unknown; closed: unknown };
type W = { id: string; questions: readonly Q[]; shownCards?: readonly { id: string }[]; dismissed?: Workspace["dismissed"] };

/** The entries for this workspace, by what they remove. Keys are `<workspaceId>/<what>` (client/pending-removals.ts). */
function entriesFor(w: { id: string }, pending: Readonly<Record<string, PendingRemoval>>): string[] {
  const prefix = `${w.id}/`;
  const out: string[] = [];
  for (const k in pending) if (k.startsWith(prefix)) out.push(k.slice(prefix.length));
  return out;
}

/**
 * The workspace as the developer's removals make it. Returns the same object when nothing applies, so caches keyed by
 * identity (memoised selectors, perSnapshot) keep working. Pure; never throws.
 */
export function withPendingRemovals<T extends W>(w: T, pending: Readonly<Record<string, PendingRemoval>>, now = Date.now()): T {
  const whats = entriesFor(w, pending);
  if (!whats.length) return w;
  let out: T = w;
  const cards = new Set(whats.map(cardOf).filter((id): id is string => !!id));
  if (cards.size && w.shownCards?.some(c => cards.has(c.id))) out = { ...out, shownCards: w.shownCards.filter(c => !cards.has(c.id)) };
  const needs = whats.filter(x => !cardOf(x));
  if (!needs.length) return out;
  const at = new Date(now).toISOString();
  // A question's dismissal lives on the question (server/questions.ts dismissQuestion).
  const questions = new Set(needs.map(k => /^question:(Q\d+)$/.exec(k)?.[1]).filter((id): id is string => !!id));
  if (questions.size && w.questions?.some(q => questions.has(q.id) && !q.answer && !q.closed)) {
    out = { ...out, questions: w.questions.map(q => questions.has(q.id) && !q.answer && !q.closed ? { ...q, closed: { at, reason: DISMISS_REASON, by: "developer", dismissed: true } } : q) };
  }
  // Every other item: the dismissal the server records, with the item's print as it stands now.
  const rest = needs.filter(k => !/^question:Q\d+$/.test(k));
  if (rest.length) {
    let items: NeedItem[] = [];
    try { items = allNeeds(w as unknown as Workspace, now); } catch { items = []; }
    const add = items.filter(i => rest.includes(i.key)).map(i => ({ key: i.key, print: safePrint(i, w), title: i.title.slice(0, 400), at, by: "developer" }));
    if (add.length) out = { ...out, dismissed: [...(w.dismissed ?? []).filter(d => !add.some(a => a.key === d.key)), ...add] };
  }
  return out;
}
function safePrint(i: NeedItem, w: W): string { try { return dismissPrint(i, w as unknown as Workspace); } catch { return ""; } }

/**
 * Entries the server's copy has settled: the card isn't shown there, the question isn't open, the item isn't in Needs
 * you (dismissed, or gone by itself). Read from the server's copy, never the overlaid one.
 */
export function settledRemovals(w: W, pending: Readonly<Record<string, PendingRemoval>>, now = Date.now()): string[] {
  const whats = entriesFor(w, pending);
  if (!whats.length) return [];
  let live: Set<string> | null = null;
  const open = () => {
    if (live) return live;
    try {
      const all = allNeeds(w as unknown as Workspace, now);
      const dismissed = new Map((w.dismissed ?? []).map(d => [d.key, d.print]));
      live = new Set(all.filter(i => dismissed.get(i.key) !== safePrint(i, w)).map(i => i.key));
    } catch { live = new Set(); }
    return live;
  };
  return whats.filter(what => {
    const card = cardOf(what);
    if (card) return !w.shownCards?.some(c => c.id === card);
    const q = /^question:(Q\d+)$/.exec(what)?.[1];
    if (q) { const found = w.questions?.find(x => x.id === q); return !found || !!found.answer || !!found.closed; }
    return !open().has(what);
  }).map(what => `${w.id}/${what}`);
}
