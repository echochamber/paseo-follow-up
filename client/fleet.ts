import { useMemo } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { PaseoWorkspaceLite } from "../shared/home";
import { labeledHosts, type SidebarHost } from "../shared/sidebar-hosts";
import type { HomeSources } from "./home-data";

/**
 * one-list-covers-every-host (invariant 356), fleet-sources-route-to-the-owner (invariant 363). Each host runs its own
 * copy of Follow-up; every copy registers a fleet entry (`FleetCopy`, through the sidebar registry on `globalThis`), and
 * the mounted view merges them into one `HomeSources`: lists concatenate, anything about one workspace or agent goes to
 * the copy that owns it, and the developer-level extras (display, sort, the Overseer, the brief) are the mounted copy's.
 * The list code reads it as it reads one copy's sources. With one host the copy's own sources are used unchanged.
 */
export type FleetCopy = {
  key: string;
  /** The registry contract: copies without it (an older Follow-up) draw their host as plain rows. */
  contract: number;
  hostId: string;
  label: string;
  online: boolean;
  sources: HomeSources;
  /** This copy's own client, bound to its host: RPCs and Paseo's API for its workspaces. */
  rpc: PluginClientContext["rpc"];
  paseo: PluginClientContext["paseo"];
  openView(workspaceId: string): void;
  dockSide(workspaceId: string): void;
};
/** A workspace on a host with no compatible Follow-up: a plain row, opened on its own host. */
export type PlainWorkspace = { hostId: string; workspace: PaseoWorkspaceLite };
type HostedLite = PaseoWorkspaceLite;

type Store = { subscribe(listener: () => void): () => void; version(): number };

/** The sources the view draws: its own copy's with one host, else every copy merged (the 1a gate). */
export function fleetSourcesFor(lead: FleetCopy, hosts: readonly SidebarHost[], copies: readonly FleetCopy[], plain: readonly PlainWorkspace[]): HomeSources {
  return hosts.length > 1 ? createFleetSources(lead, copies, hosts, plain) : lead.sources;
}

export type FleetSources = HomeSources & {
  /** The copy that owns a workspace; null for a plain host's workspace or one nobody lists. */
  ownerOf(workspaceId: string): FleetCopy | null;
  ownerOfAgent(agentId: string): FleetCopy | null;
  openView(workspaceId: string): void;
  dockSide(workspaceId: string): void;
  lead: FleetCopy;
  /** The host a workspace is on (a copy's or a plain host's), else null. */
  hostOf(workspaceId: string): string | null;
  /** That host's label, every host's included (the-detail-header-names-the-host, invariant 403). */
  hostLabelOf(workspaceId: string): string | null;
};

export function createFleetSources(lead: FleetCopy, given: readonly FleetCopy[], hosts: readonly SidebarHost[], plain: readonly PlainWorkspace[]): FleetSources {
  // The mounted copy first: on a duplicate id (never expected, ids are random per host) its own row wins.
  const copies = [lead, ...given.filter(c => c !== lead)];
  const statusOf = new Map(hosts.map(h => [h.serverId, h.status]));
  const labelOf = new Map(hosts.map(h => [h.serverId, h.label]));
  const online = (hostId: string) => (statusOf.get(hostId) ?? "online") === "online";

  /** One store over the same store of every copy: its version moves when any copy's does. */
  function merged<K extends keyof HomeSources>(k: K) {
    const stores = copies.map(c => c.sources[k] as unknown as Store);
    let sig = "", version = 0;
    const cache = new Map<string, { at: number; value: unknown }>();
    const current = () => {
      const next = stores.map(s => s.version()).join("|");
      if (next !== sig) { sig = next; version++; cache.clear(); }
      return version;
    };
    return {
      subscribe(listener: () => void) { const offs = stores.map(s => s.subscribe(listener)); return () => offs.forEach(off => off()); },
      version: current,
      /** Memoised per version: readers compare what a store returns by identity. */
      memo<T>(name: string, build: () => T): T {
        const v = current();
        const hit = cache.get(name);
        if (hit && hit.at === v) return hit.value as T;
        const value = build();
        cache.set(name, { at: v, value });
        return value;
      },
    };
  }

  // Which hosts' rows carry their label: read when the rows are, from how many workspaces each copy tracks now.
  const labeled = () => labeledHosts(hosts, new Map(copies.map(c => [c.hostId, c.sources.live.all().length])));
  const dress = (hostId: string, w: PaseoWorkspaceLite, labels = labeled()): HostedLite => {
    const label = labels.has(hostId) ? labelOf.get(hostId) : undefined;
    const out: HostedLite = label ? { ...w, host: label } : w;
    return online(hostId) ? out : { ...out, offline: true };
  };

  const ownerOf = (workspaceId: string): FleetCopy | null =>
    copies.find(c => c.sources.live.get(workspaceId) || c.sources.paseo.get(workspaceId)) ?? null;
  const ownerOfAgent = (agentId: string): FleetCopy | null =>
    copies.find(c => c.sources.inbox.rows().some(r => r.agentId === agentId) || c.sources.live.all().some(w => w.mainAgentId === agentId)) ?? null;
  /** Splits agent ids by owner and runs `run` once per copy; unknown ids go to the mounted copy, as before. */
  const byAgent = async (ids: readonly string[], run: (c: FleetCopy, ids: string[]) => Promise<unknown> | unknown) => {
    const groups = new Map<FleetCopy, string[]>();
    for (const id of ids) { const c = ownerOfAgent(id) ?? lead; (groups.get(c) ?? groups.set(c, []).get(c)!).push(id); }
    await Promise.all([...groups].map(([c, group]) => run(c, group)));
  };

  const p = merged("paseo");
  const plainLites = () => p.memo("plain", () => plain.map(x => dress(x.hostId, x.workspace)));
  const paseo = Object.assign(Object.create(null), lead.sources.paseo, {
    subscribe: p.subscribe, version: p.version,
    all: () => p.memo("all", () => { const labels = labeled(); return [...copies.flatMap(c => c.sources.paseo.all().map(w => dress(c.hostId, w, labels))), ...plainLites()]; }),
    get: (id: string) => p.memo(`get:${id}`, () => { const c = ownerOf(id); const w = c?.sources.paseo.get(id); return w ? dress(c!.hostId, w) : plainLites().find(x => x.id === id); }),
    stop: async () => undefined,
  }) as HomeSources["paseo"];

  const l = merged("live");
  const live = Object.assign(Object.create(null), lead.sources.live, {
    subscribe: l.subscribe, version: l.version,
    all: () => l.memo("all", () => copies.flatMap(c => c.sources.live.all())),
    archived: () => l.memo("archived", () => copies.flatMap(c => c.sources.live.archived())),
    get: (id: string) => ownerOf(id)?.sources.live.get(id),
    revisionOf: (id: string) => (ownerOf(id) ?? lead).sources.live.revisionOf(id),
    refresh: () => copies.forEach(c => c.sources.live.refresh()),
    nudge: () => copies.forEach(c => c.sources.live.nudge()),
    resync: () => copies.forEach(c => c.sources.live.resync()),
    stop: () => undefined,
  }) as HomeSources["live"];

  const i = merged("inbox");
  const own = (agentId: string) => (ownerOfAgent(agentId) ?? lead).sources.inbox;
  const ib = lead.sources.inbox;
  const inbox = Object.assign(Object.create(null), ib, {
    subscribe: i.subscribe, version: i.version,
    rows: () => i.memo("rows", () => copies.flatMap(c => c.sources.inbox.rows())),
    subagents: () => i.memo("subagents", () => Object.assign({}, ...copies.map(c => c.sources.inbox.subagents()))),
    refresh: () => copies.forEach(c => c.sources.inbox.refresh()),
    nudge: () => copies.forEach(c => c.sources.inbox.nudge()),
    stop: () => undefined,
    dismiss: (agentId: string, undo?: boolean) => own(agentId).dismiss(agentId, undo),
    signOff: (ids: string[], options?: { muteTurn?: boolean }) => byAgent(ids, (c, g) => c.sources.inbox.signOff(g, options)),
    snooze: (ids: string[], until: string) => byAgent(ids, (c, g) => c.sources.inbox.snooze(g, until)),
    unsnooze: (ids: string[]) => byAgent(ids, (c, g) => c.sources.inbox.unsnooze(g)),
    unsortedFlag: (ids: string[]) => byAgent(ids, (c, g) => c.sources.inbox.unsortedFlag(g)),
    undo: (ids?: string[]) => (ids ? byAgent(ids, (c, g) => c.sources.inbox.undo(g)) : ib.undo()),
    unsortedSignOff: (ids?: string[]) => (ids ? byAgent(ids, (c, g) => c.sources.inbox.unsortedSignOff(g)) : ib.unsortedSignOff()),
    setFinishFlags: (agentId: string, value: boolean) => own(agentId).setFinishFlags(agentId, value),
    holdAnswered: (agentId: string) => own(agentId).holdAnswered(agentId),
    noteDone: (agentId: string, cancel: () => void) => own(agentId).noteDone(agentId, cancel),
    endDone: (agentId: string) => own(agentId).endDone(agentId),
    doneWindow: (agentId: string) => own(agentId).doneWindow(agentId),
  }) as HomeSources["inbox"];

  // The developer-level extras (display, sort, Overseer, brief, usage): the mounted copy's (the lead, stage 3). What is
  // about one workspace merges like the lists (one-needs-you-number-fleet-wide, invariant 402): Your questions (an
  // unread answer is a Needs-you row) and each workspace's activity, and a question's Read or More context ask goes to
  // the copy that owns it.
  const ex = lead.sources.extras;
  const extrasOf = (c: FleetCopy) => c.sources.extras as Partial<HomeSources["extras"]>;
  const byIdentity = <T>(read: () => unknown[], build: () => T) => { let held: { parts: unknown[]; value: T } | null = null;
    return () => { const parts = read(); if (held && held.parts.length === parts.length && held.parts.every((p, n) => p === parts[n])) return held.value; held = { parts, value: build() }; return held.value; }; };
  const contexts = () => copies.map(c => extrasOf(c).context?.() ?? null);
  const context = byIdentity(contexts, () => contexts().flatMap(x => x ?? []));
  const activities = () => copies.map(c => extrasOf(c).agentActivity?.() ?? null);
  const agentActivity = byIdentity(activities, () => { const all = activities(); return all.every(a => !a) ? null : Object.assign({}, ...all.map(a => a ?? {})) as Readonly<Record<string, string>>; });
  const ownerOfQuestion = (id: string) => copies.find(c => (extrasOf(c).context?.() ?? []).some(r => r.id === id)) ?? lead;
  const extras = Object.assign(Object.create(null), ex, {
    subscribe(listener: () => void) { const offs = copies.map(c => c.sources.extras.subscribe(listener)); return () => offs.forEach(off => off()); },
    context, agentActivity,
    questionAction: (input: Parameters<HomeSources["extras"]["questionAction"]>[0]) => ownerOfQuestion(input.id).sources.extras.questionAction(input),
    askContext: (input: Parameters<HomeSources["extras"]["askContext"]>[0]) => ((input.workspaceId ? ownerOf(input.workspaceId) : null) ?? lead).sources.extras.askContext(input),
    refreshContext: () => Promise.all(copies.map(c => extrasOf(c).refreshContext?.())).then(() => undefined),
  }) as HomeSources["extras"];
  const hostOf = (id: string): string | null => ownerOf(id)?.hostId || plain.find(x => x.workspace.id === id)?.hostId || null;
  return {
    paseo, live, inbox, extras,
    ownerOf, ownerOfAgent, lead, hostOf,
    hostLabelOf: id => { const h = hostOf(id); return h ? labelOf.get(h) ?? null : null; },
    openView: id => (ownerOf(id) ?? lead).openView(id),
    dockSide: id => (ownerOf(id) ?? lead).dockSide(id),
  };
}

/**
 * Surfaces of the mounted copy call RPCs through Paseo's surface context, which is the mounted host. While a fleet is
 * drawn, an RPC about a workspace or agent another copy owns goes through that copy's own client instead
 * (`useRoutedRpc`). Workspace and agent ids are random per host, so the owner is never ambiguous; with no fleet nothing
 * is rerouted.
 */
let router: FleetSources | null = null;
/** Every fleet on screen (the sidebar view, Home, a badge): the newest routes, and one closing leaves the others'. */
const routers: FleetSources[] = [];
export function setFleetRouter(fleet: FleetSources): () => void {
  routers.push(fleet); router = fleet;
  return () => { const n = routers.lastIndexOf(fleet); if (n >= 0) routers.splice(n, 1); router = routers.at(-1) ?? null; };
}

/**
 * Paseo's screen navigation opens on the mounted host unless told another (`serverId`). With a fleet, an agent or a
 * workspace another host owns opens there (fleet-sources-route-to-the-owner); no fleet, Paseo's own navigation.
 */
type Nav = { openAgent(input: { agentId: string; serverId?: string }): void; openWorkspace(input: { workspaceId: string; serverId?: string }): void };
export function fleetNavigation<N extends Nav>(nav: N, fleet: FleetSources | null): N {
  if (!fleet) return nav;
  const away = (hostId: string | null | undefined) => (hostId && hostId !== fleet.lead.hostId ? hostId : null);
  return { ...nav,
    openAgent: (input: { agentId: string; serverId?: string }) => { const h = input.serverId ? null : away(fleet.ownerOfAgent(input.agentId)?.hostId); nav.openAgent(h ? { ...input, serverId: h } : input); },
    openWorkspace: (input: { workspaceId: string; serverId?: string }) => { const h = input.serverId ? null : away(fleet.hostOf(input.workspaceId)); nav.openWorkspace(h ? { ...input, serverId: h } : input); },
  };
}
export function ownerRpcFor(input: unknown): PluginClientContext["rpc"] | null {
  if (!router || !input || typeof input !== "object") return null;
  const { workspaceId, agentId } = input as { workspaceId?: unknown; agentId?: unknown };
  const owner = typeof workspaceId === "string" ? router.ownerOf(workspaceId) : typeof agentId === "string" ? router.ownerOfAgent(agentId) : null;
  return owner && owner !== router.lead ? owner.rpc : null;
}
/** Paseo's API on the host that owns a workspace (archive, pin), or null for the mounted host's own. */
export function ownerPaseoFor(workspaceId: string): PluginClientContext["paseo"] | null {
  const owner = router?.ownerOf(workspaceId);
  return owner && owner !== router!.lead ? owner.paseo : null;
}

/** Paseo's API on the host that owns an agent (its live handle: permissions, a reply), or null for the mounted host's. */
export function ownerPaseoForAgent(agentId: string): PluginClientContext["paseo"] | null {
  const owner = router?.ownerOfAgent(agentId);
  return owner && owner !== router!.lead ? owner.paseo : null;
}

/** `useRpc`'s call, rerouted to the owning copy's client for a row another host owns (see `ownerRpcFor`). */
export function routed<I, O>(contract: unknown, local: (input: I) => Promise<O>): (input: I) => Promise<O> {
  return input => {
    const rpc = ownerRpcFor(input);
    return rpc ? (rpc as unknown as (c: unknown, i: I) => Promise<O>)(contract, input) : local(input);
  };
}

/**
 * `useRpc` for surfaces the merged list draws (the row menu, chips, question cards, peeks): Paseo's own call, rerouted
 * to the owning copy's client for a row another host owns. With no fleet drawn it is exactly `useRpc`.
 */
export const useRoutedRpc: typeof useRpc = contract => {
  const local = useRpc(contract);
  return useMemo(() => routed(contract, local), [local]);
};
