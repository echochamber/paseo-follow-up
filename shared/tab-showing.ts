/**
 * Whether a surface is on screen, per workspace (invariant 278): each workspace's Follow-up tab, and the side panel's
 * column. Paseo gives a panel no visibility signal, so each instance reports its own root (`watchShown`, web only) and
 * the other side reads the answer here. Unknown is not shown: an instance that hasn't measured, a phone and a host
 * without IntersectionObserver all count as not shown, so the panel keeps its own view and the tab keeps its column.
 */
export class TabShowing {
  private readonly shown = new Map<string, Map<symbol, boolean>>();
  private readonly listeners = new Set<() => void>();

  showing(workspaceId: string): boolean {
    for (const v of this.shown.get(workspaceId)?.values() ?? []) if (v) return true;
    return false;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** One tab instance: `set` what its root shows, `dispose` on unmount. */
  report(workspaceId: string): { set: (shown: boolean) => void; dispose: () => void } {
    const key = Symbol(workspaceId);
    const change = (fn: (m: Map<symbol, boolean>) => void) => {
      const before = this.showing(workspaceId);
      const m = this.shown.get(workspaceId) ?? new Map<symbol, boolean>();
      fn(m);
      if (m.size) this.shown.set(workspaceId, m); else this.shown.delete(workspaceId);
      if (this.showing(workspaceId) !== before) for (const l of this.listeners) l();
    };
    return { set: shown => change(m => m.set(key, shown)), dispose: () => change(m => m.delete(key)) };
  }
}

type ShownEnv = {
  IntersectionObserver?: new (cb: (entries: readonly { isIntersecting: boolean }[]) => void) => { observe(el: unknown): void; disconnect(): void };
  document?: { visibilityState: string; addEventListener(kind: string, f: () => void): void; removeEventListener(kind: string, f: () => void): void };
};
type ShownElement = { isConnected: boolean; offsetParent: unknown };

/**
 * Watches a tab's root: shown while it intersects the viewport and is laid out (Paseo hides a tab behind another with
 * `display: none`, which has no offsetParent). Returns the cleanup; without IntersectionObserver it reports nothing.
 */
export function watchShown(el: ShownElement, onChange: (shown: boolean) => void, env: ShownEnv = globalThis as ShownEnv): () => void {
  const IO = env.IntersectionObserver; const doc = env.document;
  if (!IO) return () => undefined;
  let intersecting = false;
  const emit = () => onChange(intersecting && el.isConnected && el.offsetParent != null && doc?.visibilityState !== "hidden");
  const io = new IO(entries => { const last = entries[entries.length - 1]; if (last) intersecting = last.isIntersecting; emit(); });
  io.observe(el);
  const onVisibility = () => emit();
  doc?.addEventListener("visibilitychange", onVisibility);
  return () => { io.disconnect(); doc?.removeEventListener("visibilitychange", onVisibility); };
}

/**
 * The side panel drives the tab (invariant 278): while a workspace's tab and the panel's column are both on screen, the
 * tab publishes the row its reader shows (the panel highlights it) and the panel sends a pick to the tab's reader. One
 * per client, keyed by workspace; a pick waits until a tab takes it.
 */
export class TabLink<O> {
  private readonly selected = new Map<string, string | null>();
  private readonly picks = new Map<string, { key: string | null; open: O | null; n: number }>();
  private readonly listeners = new Set<() => void>();
  private n = 0;
  private notify() { for (const l of this.listeners) l(); }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  /** The row the tab's reader shows; null when it shows none (the overview, a list). */
  shows(workspaceId: string): string | null { return this.selected.get(workspaceId) ?? null; }
  publish(workspaceId: string, key: string | null): void { if (this.selected.get(workspaceId) === key && this.selected.has(workspaceId)) return; this.selected.set(workspaceId, key); this.notify(); }
  /** Whether a tab draws its reader with the index beside it (wide); a narrow tab draws only its index and never publishes. */
  reading(workspaceId: string): boolean { return this.selected.has(workspaceId); }
  forget(workspaceId: string): void { if (this.selected.delete(workspaceId)) this.notify(); }
  /** A press in the panel's column: the row, or a page with no row (all pull requests, a section's list). */
  pick(workspaceId: string, key: string | null, open: O | null = null): void { this.picks.set(workspaceId, { key, open, n: ++this.n }); this.notify(); }
  pending(workspaceId: string): { key: string | null; open: O | null; n: number } | null { return this.picks.get(workspaceId) ?? null; }
  take(workspaceId: string, p: { n: number }): void { if (this.picks.get(workspaceId)?.n === p.n) { this.picks.delete(workspaceId); this.notify(); } }
}
