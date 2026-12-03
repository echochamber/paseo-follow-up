import type { z } from "zod";
import { LAST_KNOWN_PREFIX, decodeLastKnown, encodeLastKnown, lastKnownAllowed } from "../shared/last-known";

/**
 * a-client-restart-never-blanks-follow-up (invariant 213, shared/last-known.ts). A store registers what it would keep;
 * `keepLastKnown()` writes every store's value when the client stops (and when the page hides), never on a feed push.
 * `recallLastKnown()` reads one store's value on the next client's first frame. Storage failures (quota, private mode,
 * no sessionStorage on a phone) keep nothing and draw as before.
 */

/** Live Follow-up clients on this page. On `globalThis`: Paseo evaluates the bundle again on each restart. */
type Alive = { count: number };
const alive = (): Alive => ((globalThis as { __followUpClients?: Alive }).__followUpClients ??= { count: 0 });

const storage = (): Storage | null => { try { return (globalThis as { sessionStorage?: Storage }).sessionStorage ?? null; } catch { return null; } };
const sources = new Map<string, () => unknown>();

/** Counts this client as alive until the returned stop; with two alive (two hosts), what was kept is dropped. */
export function startLastKnownClient(): () => void {
  const a = alive();
  a.count++;
  if (!lastKnownAllowed(a.count)) clearLastKnown();
  return () => { a.count = Math.max(0, a.count - 1); };
}

/** The store's last value, if one was kept by a client of this page and still fits `schema`. */
export function recallLastKnown<S extends z.ZodTypeAny>(name: string, schema: S, now = Date.now()): z.output<S> | null {
  if (!lastKnownAllowed(alive().count)) return null;
  try { return decodeLastKnown(storage()?.getItem(LAST_KNOWN_PREFIX + name) ?? null, schema, now); } catch { return null; }
}

/** Registers what `name` keeps; read only when the client stops or the page hides. */
export function registerLastKnown(name: string, read: () => unknown): () => void {
  sources.set(name, read);
  return () => { if (sources.get(name) === read) sources.delete(name); };
}

/** Writes every registered store's value. A value too large or unreadable removes its record instead. */
export function keepLastKnown(now = Date.now()): void {
  const s = storage(); if (!s) return;
  if (!lastKnownAllowed(alive().count)) { clearLastKnown(); return; }
  for (const [name, read] of sources) {
    try {
      const text = encodeLastKnown(read(), now);
      if (text) s.setItem(LAST_KNOWN_PREFIX + name, text); else s.removeItem(LAST_KNOWN_PREFIX + name);
    } catch { try { s.removeItem(LAST_KNOWN_PREFIX + name); } catch { /* storage unavailable */ } }
  }
}

export function clearLastKnown(): void {
  const s = storage(); if (!s) return;
  try { for (let i = s.length - 1; i >= 0; i--) { const k = s.key(i); if (k?.startsWith(LAST_KNOWN_PREFIX)) s.removeItem(k); } } catch { /* storage unavailable */ }
}
