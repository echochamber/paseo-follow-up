/**
 * The one word matcher for every search in Follow-up (invariant 28, `one-ranking-for-every-workspace-search`):
 * Home's search, the sidebar filter, the panel's section search (shared/search.ts) and Settings search
 * (shared/settings-search.mjs). Plain JS so the stdio bridge can inline it for find_action (scripts/inline.mjs).
 *
 * Matching is token based and case-insensitive: a query token matches a word by exact word, prefix, a single typo
 * (four letters or more) or, from three characters, inside a word. Numbers match exactly or by prefix only.
 */

const WORD = /[\p{L}\p{N}]+/gu;
/** @param {string} text @returns {{ t: string; start: number; end: number }[]} */
export function tokenize(text) {
  const lower = text.toLowerCase();
  // toLowerCase keeps offsets for the scripts we see here; when it doesn't, fall back to unhighlighted tokens.
  const same = lower.length === text.length;
  const out = [];
  for (const m of lower.matchAll(WORD)) out.push({ t: m[0], start: same ? m.index : 0, end: same ? m.index + m[0].length : 0 });
  return out;
}
/** @param {string} query @returns {string[]} */
export const queryTokens = query => [...new Set(tokenize(query).map(t => t.t))];

/** True when a and b differ by at most one edit (insert, delete, substitute or swap of neighbours). */
export function withinOneEdit(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** How well one query token matches one word, 0 for no match. */
export function tokenMatch(q, t) {
  if (t === q) return 1;
  if (t.startsWith(q)) return 0.85;
  // Numbers are identities (ACME-1312, PR #1402): 1352 isn't a typo of 1312. Exact or a prefix while typing, nothing fuzzy.
  if (/^\d+$/.test(q)) return 0;
  if (q.length >= 4) {
    if (withinOneEdit(q, t)) return 0.55;
    // A typo while still typing: compare against the word's start.
    if (t.length > q.length && withinOneEdit(q, t.slice(0, q.length))) return 0.45;
  }
  if (q.length >= 3 && t.includes(q)) return 0.4;
  return 0;
}
