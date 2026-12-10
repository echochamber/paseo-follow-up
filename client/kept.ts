import { useCallback, useRef, useState, type Dispatch as SetState, type SetStateAction } from "react";

/** The setter useKept hands back, as useState's. */
export type SetKept<T> = SetState<SetStateAction<T>>;

/**
 * What a developer has open or typed, kept outside the component (`open-work-survives-a-view-rebuild`).
 *
 * Paseo rebuilds Follow-up's view whenever the window crosses its compact breakpoint (768 px): a phone or tablet
 * rotated, a desktop window narrowed. Every component under the view mounts again, so state held in it (an open sheet,
 * a half-typed answer) is gone. `useKept` is `useState` whose value lives in this module, which loads once per app, so
 * a remount under the same key reads it back. Memory only: a reload starts clean, as before.
 *
 * Keys name the place and the thing: `${surface}:${workspaceId}:${what}`, so two surfaces (the side panel and the tab)
 * or two workspaces never share a sheet or a draft. A null key is plain local state. Setting the value back to the
 * initial one (a sheet closed, a draft sent and cleared) forgets the entry.
 */
const kept = new Map<string, unknown>();

export function readKept<T>(key: string, initial: T): T {
  return kept.has(key) ? kept.get(key) as T : initial;
}

export function writeKept<T>(key: string, value: T, initial: T): void {
  if (Object.is(value, initial)) kept.delete(key); else kept.set(key, value);
}

/** Forget everything kept under a key prefix (tests; a workspace that's gone). */
export function forgetKept(prefix = ""): void {
  for (const k of [...kept.keys()]) if (k.startsWith(prefix)) kept.delete(k);
}

export function useKept<T>(key: string | null, initial: T | (() => T)): [T, SetKept<T>] {
  const [first] = useState(() => typeof initial === "function" ? (initial as () => T)() : initial);
  const [held, setHeld] = useState(() => ({ key, value: key === null ? first : readKept(key, first) }));
  // A new key (another workspace or question in the same component): its own kept value.
  const value = held.key === key ? held.value : key === null ? first : readKept(key, first);
  // The newest value, set or rendered, so a set reads what the one before it wrote.
  const latest = useRef({ key, value }); latest.current = { key, value };
  const set = useCallback<SetKept<T>>(next => {
    // Computed and kept now, never inside setHeld's updater: React runs that on the next render, and a component that
    // unmounts in the same go (Dispatch clears its words and closes after a send) has none, so the write was lost
    // (`a-clear-before-close-is-kept`).
    const base = latest.current.key === key ? latest.current.value : key === null ? first : readKept(key, first);
    const v = typeof next === "function" ? (next as (p: T) => T)(base) : next;
    latest.current = { key, value: v };
    if (key !== null) writeKept(key, v, first);
    setHeld({ key, value: v });
  }, [key, first]);
  return [value, set];
}
