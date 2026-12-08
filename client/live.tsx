import { useSyncExternalStore } from "react";
import { ChatAnswersSeen } from "./chat-seen";
import { View } from "react-native";
import { Pressable, Text } from "./text";
import type { PluginButtonIconProps, PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, SidebarRow } from "@getpaseo/plugin/client/ui";
import { listRpc, workspacesFeed } from "../shared/contracts";
import { openFeed, type Feed } from "./feeds";
import { applyEntryPatch, isArchivedEntry, sameJson, listEntry, listEntrySchema, splitReadStamps, withReadStamps, type ArchivedListWorkspace, type EntryPatch, type ListEntry, type ListWorkspace, type ReadStamps } from "../shared/list";
import type { Workspace } from "../shared/model";
import { activeNeeds, needsYou } from "../shared/attention";
import { useSidebarViewActive } from "./inbox";
import { useHomeCounts, type HomeSources } from "./home-data";
import { onVisible, whileVisible } from "./visibility";
import { FOLLOW_UP_ICON, NEED_DOT, needDotBox } from "./follow-up-icon";
import { WhatsNewGate } from "./release-notes";
import { SetupGate } from "./setup-gate";
import { ViewSync } from "./view-store";
import { ToastHost } from "./toasts";
import { newer, opened, resyncs } from "./live-copies";
import { pendingAnswers, pendingKey, settlePendingAnswers, subscribePendingAnswers } from "./pending-answers";
import { settledAnswers, withPendingAnswers } from "../shared/optimistic-answers";
import { pendingRemovals, settleRemovals, subscribePendingRemovals } from "./pending-removals";
import { settledRemovals, withPendingRemovals } from "../shared/optimistic-removals";
export { acceptWorkspace } from "./live-copies";
import { z } from "zod";
import { recallLastKnown, registerLastKnown } from "./last-known";

/** The backstop poll; agent changes `nudge` it sooner (1.4.0). Nothing while the app is hidden. */
const POLL_MS = 15_000;

/** One shared poll of tracked workspaces for the pills, header-button dots and the sidebar count. */
export function createLiveStore(client: PluginClientContext) {
  /** Each followed workspace in its list form (shared/list.ts); a surface that draws detail reads it with follow.get. */
  let workspaces = new Map<string, ListWorkspace>();
  /** Archived ones, only for search ("Archived" at the bottom of results): name and PRs only. */
  let archived: ArchivedListWorkspace[] = [];
  let version = 0;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let nudged: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** The worker's list revision this store holds; each poll asks only for what changed since (1.3.0-beta.4). */
  let revision: number | undefined;
  let all = new Map<string, ListEntry>();
  const emit = () => { version++; for (const l of listeners) l(); };
  /**
   * answering-is-optimistic: what every surface reads is the worker's copy with the developer's answers in flight
   * overlaid (shared/optimistic-answers.ts). Cached per workspace object and per pending set, so selectors stay stable.
   */
  // every-remove-is-instant: the developer's removals in flight are overlaid the same way (shared/optimistic-removals.ts).
  let shown = new Map<string, { from: ListWorkspace; pending: object; removed: object; w: ListWorkspace }>();
  const view = (w: ListWorkspace): ListWorkspace => {
    const pending = pendingAnswers(); const removed = pendingRemovals(); const hit = shown.get(w.id);
    if (hit && hit.from === w && hit.pending === pending && hit.removed === removed) return hit.w;
    const out = withPendingRemovals(withPendingAnswers(w, pending, pendingKey), removed);
    shown.set(w.id, { from: w, pending, removed, w: out });
    return out;
  };
  /** The worker's copy settled these answers (recorded, or answered or withdrawn elsewhere): drop what was kept. */
  const settle = (list: Iterable<ListEntry>) => {
    const entries = [...list];
    const removed = pendingRemovals();
    if (Object.keys(removed).length) { const gone = entries.flatMap(w => isArchivedEntry(w) ? [] : settledRemovals(w, removed)); if (gone.length) settleRemovals(gone); }
    const pending = pendingAnswers(); if (!Object.keys(pending).length) return;
    const keys = entries.flatMap(w => isArchivedEntry(w) ? [] : settledAnswers(w, pending, pendingKey));
    if (keys.length) settlePendingAnswers(keys);
  };
  const offPending = subscribePendingAnswers(emit);
  const offRemovals = subscribePendingRemovals(emit);
  let feed: Feed | null = null;
  const pushed = () => feed?.live === true;
  /** Each workspace's read stamps (read-stamps-never-count): they arrive apart from its entry and are filled back in here. */
  let stamps = new Map<string, ReadStamps>();
  const hold = (next: Map<string, ListEntry>) => {
    all = next;
    workspaces = new Map([...all.values()].filter((w): w is ListWorkspace => !isArchivedEntry(w)).map(w => [w.id, w]));
    archived = [...all.values()].filter(isArchivedEntry);
  };
  // a-client-restart-never-blanks-follow-up (invariant 213): the last client's list draws the first frame. No revision,
  // so the feed's first event (or the first read) replaces it whole; nothing is settled against it.
  const kept = recallLastKnown("workspaces", z.array(listEntrySchema));
  if (kept) hold(new Map(kept.map(w => [w.id, w])));
  const offKeep = registerLastKnown("workspaces", () => all.size ? [...all.values()] : null);
  /**
   * a-change-sends-only-what-changed (invariant 253): each entry as the worker last sent it (bare, before stamps and
   * before a newer whole read replaced it on screen) and the revision it arrived at. A patch applies to that copy only
   * when its `from`..`to` range includes that revision; otherwise the store reads the list whole once.
   */
  let bases = new Map<string, { entry: ListEntry; at: number }>();
  let resyncing = false;
  const resync = () => {
    if (resyncing || stopped) return;
    resyncing = true;
    void client.rpc(listRpc, { patch: true }).then(r => { if (!stopped) apply(r); }).catch(() => undefined).finally(() => { resyncing = false; });
  };
  const apply = (result: { full?: boolean; workspaces: ListEntry[]; patches?: EntryPatch[]; removed?: string[]; revision?: number; since?: number; reads?: Record<string, ReadStamps> }) => {
      const diff = result.full === false;
      const reads = result.reads ?? {};
      const at = result.revision ?? 0;
      // a-delta-feed-heals-itself (invariant 290): a delta is right only on the copy it was made from. One that starts
      // past what this store holds (an event it never got) reads the list whole; one older than what it holds (late,
      // out of order) changes nothing. A worker that sends no `since` (older) is applied as before.
      if (diff && result.since !== undefined) {
        if (revision === undefined || result.since > revision) { resync(); return; }
        if (result.revision !== undefined && result.revision < revision) return;
      }
      if (diff && !result.workspaces.length && !result.patches?.length && !result.removed?.length && !Object.keys(reads).length) return;
      const next = diff ? new Map(all) : new Map<string, ListEntry>();
      const was = bases;
      if (!diff) { stamps = new Map(); bases = new Map(); }
      for (const [id, s] of Object.entries(reads)) stamps.set(id, s);
      for (const id of result.removed ?? []) { next.delete(id); stamps.delete(id); bases.delete(id); }
      const sent: ListEntry[] = [];
      // An entry a whole list resends unchanged keeps the revision it changed at, so an open view doesn't re-read it.
      for (const w of result.workspaces) { const old = was.get(w.id); bases.set(w.id, { entry: w, at: !diff && old && sameJson(old.entry, w) ? old.at : at }); sent.push(w); }
      let stale = false;
      for (const p of result.patches ?? []) {
        const base = bases.get(p.id);
        if (!base || base.at < p.from || base.at >= p.to) { stale = true; continue; }
        const parsed = listEntrySchema.safeParse(applyEntryPatch(base.entry, p));
        if (!parsed.success) { stale = true; continue; }
        bases.set(p.id, { entry: parsed.data, at }); sent.push(parsed.data);
      }
      for (const w of sent) { const filled = withReadStamps(w, stamps.get(w.id)); next.set(w.id, diff ? newer(all.get(w.id), filled) : filled); }
      // Stamps alone: the held entry with its new stamps (a new object only for those workspaces).
      const ids = new Set(sent.map(w => w.id));
      for (const id of Object.keys(reads)) { const held = next.get(id); if (held && !ids.has(id)) next.set(id, withReadStamps(held, stamps.get(id))); }
      hold(next); revision = result.revision;
      settle(sent);
      emit();
      if (stale) resync();
  };
  // Paseo 0.15: poll the revision diff. 0.16: the worker pushes the same diff (follow.workspaces-feed), and nothing polls.
  const poll = async () => {
    try {
      const result = await client.rpc(listRpc, revision === undefined ? { patch: true } : { since: revision, patch: true });
      if (stopped || pushed()) return;
      apply(result);
    } catch { /* Keep the last answer through restarts and disconnects. */ }
    finally { if (!stopped && !pushed()) { if (timer) clearTimeout(timer); timer = whileVisible(POLL_MS, () => void poll()); } }
  };
  // The feed went down (the worker restarted): read now and poll until it is back.
  feed = openFeed(client, workspacesFeed, { patch: true }, { event: event => { if (!stopped) apply(event); }, down: () => { if (timer) clearTimeout(timer); void poll(); }, up: () => { if (timer) clearTimeout(timer); timer = null; } });
  // The store keeps list forms only: a read's full workspace is projected (shared/list.ts listEntry) before it's held.
  // A read names the list revision it was answered at (a-delta-feed-heals-itself): one older than the list copy never
  // replaces it, whatever its updatedAt says (an alert moves none). An older worker names none: updatedAt decides.
  const accept = (w: Workspace, readRevision?: number) => {
    const held = all.get(w.id);
    if (!held || Date.parse(w.updatedAt) < Date.parse(held.updatedAt)) return;
    const base = bases.get(w.id);
    if (readRevision !== undefined && base && base.at > readRevision) return;
    const entry = listEntry(w);
    // A whole read carries fresh stamps: keep them for the entries the feed sends bare after it.
    const read = splitReadStamps(entry).stamps; if (read) stamps.set(w.id, read);
    hold(new Map(all).set(w.id, entry));
    settle([entry]);
    emit();
  };
  opened.add(accept);
  resyncs.add(resync);
  const offVisible = onVisible(() => { if (pushed()) return; if (timer) clearTimeout(timer); void poll(); });
  if (!feed) void poll();
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    version: () => version,
    get: (id: string) => { const w = workspaces.get(id); return w && view(w); },
    all: () => [...workspaces.values()].map(view),
    archived: () => archived,
    /** After an action: the feed pushes the change by itself; polling hosts read at once. */
    refresh: () => { if (pushed()) return; if (timer) clearTimeout(timer); void poll(); },
    /** Paseo reported an agent change: one diff read soon, however many updates arrive together. */
    nudge: () => { if (nudged || stopped || pushed()) return; nudged = setTimeout(() => { nudged = null; if (timer) clearTimeout(timer); void poll(); }, 1_500); },
    /** A fresh read of one workspace this store follows; kept only if newer (acceptWorkspace). */
    accept,
    /** The list revision this store's copy of a workspace changed at: an open view's read older than it is behind. */
    revisionOf: (id: string): number | undefined => bases.get(id)?.at,
    /** Read the list whole once (an action found its row already gone). */
    resync,
    stop() { stopped = true; offKeep(); offPending(); offRemovals(); shown = new Map(); opened.delete(accept); resyncs.delete(resync); feed?.stop(); offVisible(); if (timer) clearTimeout(timer); if (nudged) clearTimeout(nudged); listeners.clear(); },
  };
}
export type LiveStore = ReturnType<typeof createLiveStore>;

export function useLive<T>(store: LiveStore, select: () => T): T {
  useSyncExternalStore(store.subscribe, store.version, store.version);
  return select();
}

/** The header button's icon: Follow-up's mark. While the workspace needs you, its end dot turns into the warning dot. */
export function headerIcon(store: LiveStore) {
  return function HeaderIcon(props: PluginButtonIconProps) {
    const need = useLive(store, () => { const w = store.get(props.workspaceId); return w ? activeNeeds(w).length : 0; });
    return <View style={{ width: props.size, height: props.size }}>
      <Icon icon={FOLLOW_UP_ICON} size={props.size} color={props.color} />
      {/* On screen whenever this workspace's chats are: a chat answer that lands in view counts as read (client/chat-seen.tsx). */}
      <ChatAnswersSeen workspaceId={props.workspaceId} />
      {need > 0 && <View testID="follow-up-need-dot" accessibilityLabel={`${need} need you`} style={{ position: "absolute", ...needDotBox(props.size), width: NEED_DOT, height: NEED_DOT, borderRadius: NEED_DOT / 2, backgroundColor: props.theme.colors.statusWarning }} />}
    </View>;
  };
}

/**
 * Follow-up's one sidebar item. Its badge is the Needs-you count (agents flagged and not snoozed); with the
 * inbox off it counts workspaces that need you instead. Hidden at zero. While the Phase 2 sidebar view is
 * mounted, that view already lists the same agents right below, so the badge hides and the item stays as the
 * way into the full screen.
 */
export function sidebarItem(sources: HomeSources, screenId: string, links: { openSettings?: (category?: string) => void } = {}) {
  return function FollowSidebarItem({ currentScreen, openScreen, theme, layout }: PluginSidebarItemProps) {
    // The same count as Home's status strip, group header and brief line (useHomeCounts, invariant 249).
    const count = useHomeCounts(sources).needs;
    const inSidebarView = useSidebarViewActive();
    const c = theme.colors;
    const shown = count > 0 && !inSidebarView;
    // What's new and setup's popup mount here too (the sidebar is always there), so they show even if you live in agent chats.
    return <><ViewSync /><WhatsNewGate surface="sidebar" theme={theme} compact={layout.compact} /><SetupGate surface="sidebar" theme={theme} compact={layout.compact} deps={{ openSettings: links.openSettings, openHome: () => openScreen({ screenId }) }} /><ToastHost theme={theme} compact={layout.compact} /><SidebarRow icon={FOLLOW_UP_ICON} active={currentScreen?.screenId === screenId} onPress={() => openScreen({ screenId, params: { section: "needs" } })}
      trailing={<View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {shown && <View accessibilityLabel={`${count} need${count === 1 ? "s" : ""} you`} style={{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: c.statusWarning }}>
          <Text style={{ color: c.surface0, fontSize: 11, lineHeight: 14, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{count}</Text>
        </View>}
        {/* Settings in one press from the sidebar. A button in the row's trailing slot presses on its own, not the row. */}
        {links.openSettings && <Pressable accessibilityRole="button" accessibilityLabel="Follow-up settings" hitSlop={layout.compact ? 10 : 4} onPress={() => links.openSettings?.()}
          style={state => ({ alignItems: "center", justifyContent: "center", width: layout.compact ? 28 : 20, height: layout.compact ? 28 : 20, borderRadius: 4, backgroundColor: (state as { hovered?: boolean }).hovered ? c.surface2 : "transparent" })}>
          <Icon name="Settings" size={layout.compact ? 16 : 13} color={c.foregroundMuted} />
        </Pressable>}
      </View>} /></>;
  };
}
