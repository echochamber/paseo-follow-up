import type { State, Workspace } from "../shared/model";
import { diffEntry, listEntry, splitReadStamps, type EntryPatch, type ListEntry, type ReadStamps } from "../shared/list";

/** A patch is sent instead of the whole entry only when it is at most this share of the entry's bytes. */
export const PATCH_MAX_SHARE = 0.5;

/**
 * Diffed answers for follow.list (1.3.0-beta.4). Clients send the revision they hold and get back only the
 * workspaces that changed since then, plus the ids that left the list, instead of every tracked workspace's full
 * state on every poll. Work is done once per saved-state change (the store hands out the same object until a
 * mutation), not once per client or poll.
 *
 * Each workspace goes out in its list form (shared/list.ts, a-list-carries-only-what-lists-draw). The store keeps an
 * unchanged workspace's saved object across mutations (a-mutation-copies-only-what-it-changes), so the list form and
 * its JSON are computed once per changed workspace, not for every workspace on every change.
 *
 * Read stamps never count (read-stamps-never-count, invariant 140): an entry is diffed and sent without them
 * (shared/list.ts splitReadStamps); a workspace whose stamps alone moved isn't a changed workspace, its stamps go out
 * in `reads`, and `stampsOnly` tells the feed it may hold them (READS_PUSH_MS).
 */
export class ListCache {
  private state: State | null = null;
  // Revisions start at boot time, so a token from before a worker restart is always older than `floor`.
  private revision = Date.now();
  private json = new Map<string, string>();
  /** The workspace object each `json` entry was serialised from: the same frozen object needs no new serialisation. */
  private objects = new Map<string, Workspace>();
  private changedAt = new Map<string, number>();
  /** Each workspace's read stamps (JSON, to compare), the stamps, and the revision they last moved at. */
  private stampJson = new Map<string, string>();
  private stamps = new Map<string, ReadStamps>();
  private stampsAt = new Map<string, number>();
  private removedAt = new Map<string, number>();
  private current: ListEntry[] = [];
  /** Each listed workspace's list form, as last projected from `objects`. */
  private entries = new Map<string, ListEntry>();
  /**
   * a-change-sends-only-what-changed (invariant 253): each changed workspace's previous entry and the revision it
   * became current at, so a client holding that version gets a patch (shared/list.ts diffEntry) instead of the whole
   * entry. The patch is made once per change and shared by every client (`patchFor`).
   */
  private prev = new Map<string, { entry: ListEntry; at: number }>();
  private patches = new Map<string, EntryPatch | null>();
  /** The oldest revision a diff can be computed from; older clients get the full list. */
  private floor = this.revision;
  constructor(private select: (state: State) => Workspace[] = state => state.workspaces.filter(w => w.enable_tracking)) {}
  private update(state: State): void {
    if (state === this.state) return;
    this.state = state;
    const next: ListEntry[] = [];
    const seen = new Set<string>();
    let changed = false;
    const revision = this.revision + 1;
    for (const w of this.select(state)) {
      seen.add(w.id);
      // a-list-answer-serializes-only-what-changed: the store keeps an unchanged workspace's frozen object
      // (a-mutation-copies-only-what-it-changes), so the same object is the same workspace and isn't projected or
      // serialised again. 2026-11-13 (run W, live copy under live load): every state change stringified every tracked
      // workspace (1.4 MB) to find the one a turn touched, 23 MB of garbage every 5 minutes.
      const held = this.entries.get(w.id);
      if (held && this.objects.get(w.id) === w && Object.isFrozen(w)) { next.push(held); continue; }
      this.objects.set(w.id, w);
      const { bare: entry, stamps } = splitReadStamps(listEntry(w));
      const text = JSON.stringify(entry);
      const before = this.entries.get(w.id);
      this.entries.set(w.id, entry);
      next.push(entry);
      if (this.json.get(w.id) !== text) {
        const at = this.changedAt.get(w.id);
        if (before && at !== undefined && this.json.has(w.id)) this.prev.set(w.id, { entry: before, at }); else this.prev.delete(w.id);
        this.patches.delete(w.id);
        this.json.set(w.id, text); this.changedAt.set(w.id, revision); this.removedAt.delete(w.id); changed = true;
      }
      const stampText = stamps ? JSON.stringify(stamps) : "";
      if ((this.stampJson.get(w.id) ?? "") !== stampText) {
        this.stampJson.set(w.id, stampText); this.stampsAt.set(w.id, revision); changed = true;
        if (stamps) this.stamps.set(w.id, stamps); else this.stamps.delete(w.id);
      }
    }
    for (const id of [...this.json.keys()]) if (!seen.has(id)) { this.json.delete(id); this.objects.delete(id); this.entries.delete(id); this.changedAt.delete(id); this.stampJson.delete(id); this.stamps.delete(id); this.stampsAt.delete(id); this.prev.delete(id); this.patches.delete(id); this.removedAt.set(id, revision); changed = true; }
    // Removal records are kept for a while so slow clients still learn about them; past that they resync fully.
    if (this.removedAt.size > 500) { const cut = [...this.removedAt.values()].sort((a, b) => a - b)[this.removedAt.size - 500]; for (const [id, at] of this.removedAt) if (at < cut) this.removedAt.delete(id); this.floor = cut; }
    this.current = next;
    if (changed) this.revision = revision;
  }
  /**
   * Everything when `since` is absent, unknown or too old; otherwise only what changed after it. `reads`: the read
   * stamps of every listed workspace (full) or of those whose stamps moved since (diff), whose entries the client
   * fills them into. `stampsOnly`: a diff that carries nothing but stamps.
   */
  /** The list revision `state` is at: what follow.get names, so a client can tell its read from a newer list copy (invariant 290). */
  revisionAt(state: State): number { this.update(state); return this.revision; }
  answer(state: State, since?: number, opts: { patch?: boolean } = {}): { revision: number; since?: number; full: boolean; workspaces: ListEntry[]; patches?: EntryPatch[]; removed: string[]; reads: Record<string, ReadStamps>; stampsOnly: boolean } {
    this.update(state);
    if (since === undefined || since > this.revision || since < this.floor) return { revision: this.revision, full: true, workspaces: this.current, removed: [], reads: Object.fromEntries(this.stamps), stampsOnly: false };
    const changed = this.current.filter(w => (this.changedAt.get(w.id) ?? 0) > since);
    // A client that asks for patches and holds the previous version gets what moved inside it, not the whole entry.
    const patches = opts.patch ? changed.flatMap(w => { const p = this.patchFor(w.id, since); return p ? [p] : []; }) : [];
    const patched = new Set(patches.map(p => p.id));
    const workspaces = patched.size ? changed.filter(w => !patched.has(w.id)) : changed;
    const removed = [...this.removedAt].filter(([, at]) => at > since).map(([id]) => id);
    // A workspace sent whole carries its stamps too, so the client never holds a bare entry. A patched one keeps the
    // stamps the client holds; they go only if they moved.
    const ids = new Set(workspaces.map(w => w.id));
    const reads = Object.fromEntries([...this.stamps].filter(([id]) => ids.has(id) || (this.stampsAt.get(id) ?? 0) > since));
    // `since`: the copy this diff applies to (a-delta-feed-heals-itself): a client holding an older one reads whole.
    return { revision: this.revision, since, full: false, workspaces, ...(opts.patch ? { patches } : {}), removed, reads, stampsOnly: !changed.length && !removed.length && Object.keys(reads).length > 0 };
  }
  /** The patch from the version a client held at `since` to the current one, or null (no such version kept, or the patch isn't smaller). */
  private patchFor(id: string, since: number): EntryPatch | null {
    const prev = this.prev.get(id); const to = this.changedAt.get(id);
    if (!prev || to === undefined || since < prev.at || since >= to) return null;
    if (!this.patches.has(id)) {
      const body = diffEntry(prev.entry, this.entries.get(id)!);
      const patch = body && { id, from: prev.at, to, ...body };
      this.patches.set(id, patch && JSON.stringify(patch).length <= PATCH_MAX_SHARE * (this.json.get(id)?.length ?? 0) ? patch : null);
    }
    return this.patches.get(id) ?? null;
  }
}
