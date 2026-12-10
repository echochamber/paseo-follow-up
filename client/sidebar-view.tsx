import { countedAlerts, isInvite } from "../shared/source-setup";
import * as sdk from "@getpaseo/plugin/client";
import type { PluginClientContext, PluginHostProps } from "@getpaseo/plugin/client";
import { Component, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { assignHostSections, FLEET_CONTRACT, frameFloor, hostOfflineLine, newestCopy, type SidebarHost } from "../shared/sidebar-hosts";
import { createFleetSources, setFleetRouter, type FleetCopy, type PlainWorkspace } from "./fleet";
import { useToast } from "@getpaseo/plugin/client/ui";
import { ROW_GONE, rowTarget } from "../shared/row-target";
import { AlertRows } from "./alert-rows";
import { Platform, useWindowDimensions, View, type LayoutChangeEvent } from "react-native";
import { displayValues } from "./display-store";
import { rowOpenSteps } from "../shared/display";
import { dockBesideChat, runOpenSteps } from "./open-steps";
import { Text } from "./text";
import { UndoBar, useInbox, useSidebarViewMounted } from "./inbox";
import { livePeekQuestion, useRowChipActions, type ChipRow } from "./row-chips";
import { PeekHost } from "./turn-view";
import { HomeList, OVERSEER_KEY, type OverseerRowState } from "./home-list";
import { sidebarSelected, withAlpha } from "./theme";
import { BADGE_TUCK, DisplayMenu, FilterAgainLine, FilterField, filterKey, FilterLine, OVERSEER_FIRST, StatusBadges, useListFilter } from "./home-chrome";
import { LayoutNotice } from "./layout-notice";
import { searchFooter } from "../shared/search";
import { homeViewFiltered, type ActiveWindow } from "../shared/home-arrange";
import { focusName } from "../shared/focus";
import type { HomeGroupId, PaseoWorkspaceLite } from "../shared/home";
import { useArranged, useHomeCounts, useHomeModel, type HomeSources } from "./home-data";
import { useRowMenu } from "./row-actions";
import { RenameHost } from "./rename";
import { resortHome, type Workstream } from "../shared/home";
import { listOverseerRow } from "../shared/overseer";
import type { SearchKey } from "./search-key";

/**
 * Phase 2: Home's list as Paseo's sidebar (the same HomeList component Home uses). `addSidebarView` and the ref queries exist on Paseo main
 * (merged 2026-11-07) but not in 0.15.2 or the published SDK, so they are typed here and used only
 * when the host provides them. On older hosts nothing is registered and nothing else changes.
 */
type Ref = { readonly kind: string; readonly hostId: string; readonly id: string; readonly key: string };
export type SidebarViewProps = Pick<PluginHostProps, "theme" | "layout"> & {
  active: { workspace: Ref | null; agent: Ref | null };
  navigation: { openWorkspace(ref: Ref): void; openAgent(ref: Ref): void; openTerminal(ref: Ref): void; openProject(ref: Ref): void };
  dismiss(): void;
};
type Query<T> = { hosts?: string[]; where?: (item: T) => boolean; orderBy?: unknown };
type RefSdk = {
  useAgents(query?: Query<{ id: string }>): readonly Ref[];
  useWorkspaces(query?: Query<{ pinnedAt: string | null; project: Ref | null }>): readonly Ref[];
  useProjects(query?: { orderBy?: unknown }): readonly Ref[];
  useWorkspace(ref: Ref): { title: string | null; name: string; indicatorLabel?: string; pinnedAt?: string | null } | null;
  useProject(ref: Ref): { displayName: string } | null;
  /** Every host the app knows (Paseo 0.19+); absent on older hosts, which then draw one host as before. */
  useHosts?(): readonly SidebarHost[];
};
type SidebarViewHost = { addSidebarView(contribution: { id: string; title: string; description?: string; Component: ComponentType<SidebarViewProps> }): () => void };

export function sidebarViewHost(client: PluginClientContext): SidebarViewHost | null {
  const candidate = client as unknown as Partial<SidebarViewHost>;
  const hooks = sdk as unknown as Partial<RefSdk>;
  return typeof candidate.addSidebarView === "function" && typeof hooks.useAgents === "function" && typeof hooks.useWorkspaces === "function" ? candidate as SidebarViewHost : null;
}

/**
 * Cmd/Ctrl on the click that picked a row (web): the list hands its pick over as a key only, so the modifiers of the
 * last pointer press are read here, within a moment of it.
 */
let lastPress = { at: 0, modified: false };
if (Platform.OS === "web") (globalThis as { document?: { addEventListener(t: string, f: (e: { metaKey?: boolean; ctrlKey?: boolean }) => void, capture?: boolean): void } }).document
  ?.addEventListener("pointerdown", e => { lastPress = { at: Date.now(), modified: !!(e.metaKey || e.ctrlKey) }; }, true);
const modifiedPick = () => lastPress.modified && Date.now() - lastPress.at < 1_000;

/**
 * `openOverseer`: the Overseer panel on Follow-up's screen, full width. `openView`: a workspace's
 * view tab. `dockSide`: the workspace view in the side panel, beside a chat (invariant 135).
 */
const noSubscribe = () => () => undefined;
const noLabel = () => null;
export function inboxSidebarView(own: HomeSources, openOverseer: () => void, ownView: (workspaceId: string) => void, ownDock: (workspaceId: string) => void, searchKey?: SearchKey) {
  /**
   * The list, bound to `src`: this copy's own sources with one host (today's view, unchanged), or every copy merged
   * (one-list-covers-every-host). `hostId` keeps the refs to one host (a #627 section an older copy still mounts).
   */
  function NeedsYouBody({ view, hostId, src, foot }: { view: SidebarViewProps; hostId: string | null; src?: { sources: HomeSources; openView(id: string): void; dockSide(id: string): void }; foot?: ReactNode }) {
    const sources = src?.sources ?? own, openView = src?.openView ?? ownView, dockSide = src?.dockSide ?? ownDock;
    const refs = sdk as unknown as RefSdk;
    useSidebarViewMounted();
    // The search key's label: its first press lands in the filter (the-search-key-tries-the-sidebar-filter-first).
    const keyLabel = useSyncExternalStore(searchKey?.subscribe ?? noSubscribe, searchKey?.label ?? noLabel, searchKey?.label ?? noLabel);
    // The sidebar keeps its own order (`sidebar_sort`): the shared model re-sorted, never rebuilt (resortHome).
    const sidebarSort = useSyncExternalStore(sources.extras.subscribe, sources.extras.sidebarSort, sources.extras.sidebarSort);
    // Other plugins' Home-level rows (no workspace Follow-up tracks) head Needs you here as on Home, and count the same.
    const alerts = useSyncExternalStore(sources.extras.subscribe, sources.extras.alerts, sources.extras.alerts);
    const home = useHomeModel(sources);
    const full = useMemo(() => resortHome(home, sidebarSort), [home, sidebarSort]);
    // Home's pinned Overseer row, the same state (one-row-everywhere); a filter keeps it only when it's about it.
    const overseerStatus = useSyncExternalStore(sources.extras.subscribe, sources.extras.overseer, sources.extras.overseer);
    const overseerInbox = useInbox(sources.inbox, () => sources.inbox.overseer());
    // Today's message on the row (invariant 323): its title while idle, the ink dot until it's opened anywhere.
    const daySig = useSyncExternalStore(sources.extras.subscribe, sources.extras.day, sources.extras.day);
    const day = daySig?.line ? daySig : null;
    // "Filter workspaces": while it holds a query, Home's search results for it (sidebar-filter-uses-home-search). The
    // Overseer row, when the query is about it, is drawn first and is the first stop of the arrows and Enter.
    const filter = useListFilter(full, sources, q => !!listOverseerRow(overseerStatus, overseerInbox, q, day));
    const model = full;
    const [filterFocused, setFilterFocused] = useState(false);
    // Display's Pinned (Paseo's own pins), grouping and filters, the same arrangement as Home (shared/home-arrange.ts).
    // A peek at everything while Focus stays on: this list's own, until Back to focus (Home keeps its focus).
    const [peek, setPeek] = useState(false);
    const { arranged, view: display, facts, within } = useArranged(sources, model, "sidebar", peek);
    const setActive = useCallback((w: ActiveWindow) => sources.extras.setActive("sidebar", w), [sources.extras]);
    const focusKey = focusName(display);
    useEffect(() => { setPeek(false); }, [focusKey]);
    // The status badges: counts as the list shows them, and the one-group filter Home's strip sets.
    const [status, setStatus] = useState<HomeGroupId | null>(null);
    const counts = useHomeCounts(sources, model, "sidebar", peek);
    const rank = useSyncExternalStore(sources.extras.subscribe, sources.extras.rank, sources.extras.rank);
    // Refs of this copy's own host only: another host may list a workspace or agent under the same id.
    const agents = refs.useAgents(hostId ? { hosts: [hostId] } : {});
    const workspaces = refs.useWorkspaces(hostId ? { hosts: [hostId] } : {});
    const agentRef = useMemo(() => new Map(agents.map(r => [r.id, r])), [agents]);
    const workspaceRef = useMemo(() => new Map(workspaces.map(r => [r.id, r])), [workspaces]);
    const overseer: OverseerRowState | null = listOverseerRow(overseerStatus, overseerInbox, filter.query, day);
    const overseerAgent = overseerStatus?.agentId ?? null;
    const touch = view.layout.compact;
    const c = view.theme.colors;
    const mine = (r: Ref | null) => (r && (!hostId || r.hostId === hostId) ? r.id : null);
    const activeAgent = mine(view.active.agent);
    const activeWorkspace = mine(view.active.workspace);
    const selectedKey = useMemo(() => {
      if (overseer && activeAgent && activeAgent === overseerAgent) return OVERSEER_KEY;
      const all = [...full.byKey.values()];
      return all.find(s => activeAgent && s.agentId === activeAgent)?.key ?? all.find(s => activeWorkspace && s.workspaceId === activeWorkspace)?.key ?? null;
    }, [full, activeAgent, activeWorkspace, overseer, overseerAgent]);
    const toast = useToast();
    const onSelect = useCallback((key: string) => {
      if (key === OVERSEER_KEY) {
        // The Overseer panel, full width on Follow-up's screen (invariant 338): today's message, What's moving and the
        // conversation. Open full in its header opens the native chat.
        openOverseer();
        return;
      }
      // A row the model no longer has still opens what its key names, else says it's gone (invariant 390): a click
      // never does nothing.
      const target = rowTarget(key, k => full.byKey.has(k));
      // An archived hit (as on Home's search), or a workspace row that left: its workspace's Follow-up view.
      if (target.kind === "workspace") { const workspace = workspaceRef.get(target.id); if (workspace) view.navigation.openWorkspace(workspace); openView(target.id); return; }
      if (target.kind === "agent") { const agent = agentRef.get(target.id); if (agent) view.navigation.openAgent(agent); else toast.show(ROW_GONE); return; }
      if (target.kind === "gone") { toast.show(ROW_GONE); return; }
      const s = full.byKey.get(target.key)!;
      const agent = s.agentId ? agentRef.get(s.agentId) : undefined;
      const workspace = s.workspaceId ? workspaceRef.get(s.workspaceId) : undefined;
      const steps = rowOpenSteps({ agentId: agent ? s.agentId : null, workspaceId: s.workspaceId }, displayValues()?.open_workspace_on, modifiedPick(), touch, dockBesideChat());
      if (steps.length) runOpenSteps(steps, { agent: () => agent && view.navigation.openAgent(agent), workspace: () => workspace && view.navigation.openWorkspace(workspace), view: openView, side: dockSide });
      else if (workspace) view.navigation.openWorkspace(workspace);
    }, [full, agentRef, workspaceRef, view.navigation, overseer, overseerAgent, touch, toast]);
    // The row menu, as on Home (rename among it). No omnibox here, so no Ask; Open and Answer go to the chat.
    const openKey = (s: Workstream) => onSelect(s.key);
    const menu = useRowMenu({ sources, openFull: openKey, openQuestion: openKey, overseerOn: false });
    // #397: chips act in place; +N opens the row (its workspace view shows the question).
    const onChip = useRowChipActions(sources.inbox, useCallback((s: ChipRow) => onSelect(s.key), [onSelect]));
    // Read opens the question card as a sheet here: the sidebar is too narrow for a peek beside the row, and a row's own click opens its chat.
    const peekQuestion = useMemo(() => livePeekQuestion(sources.live), []);
    if (!sources.inbox.enabled()) return <View style={{ padding: 12 }}><Text style={{ color: c.foregroundMuted, fontSize: 12 }}>The Needs-you inbox is off. Turn it on in Follow-up's display settings.</Text></View>;
    return <FrameGuard>
      <PeekHost where="panel" theme={view.theme} compact lines={false} questions={peekQuestion}>
      <HomeList model={model} onChip={onChip} results={filter.results} activeResult={filter.active} onResult={item => onSelect(item.key)} overseerInResults overseerActive={filter.overseerActive}
        // The keyboard cursor in the results: a light tint, lighter than the open chat's fill, on the sidebar's background.
        activeBg={withAlpha(c.foreground, 0.06)} theme={view.theme} dense touch={touch} selectedKey={selectedKey} onSelect={onSelect} menu={menu} overseer={overseer} stackOverseer
        arranged={arranged} view={display} facts={facts} filter={status}
        // Each open loads a chat and moves the main pane, so the keys move the focus and Enter opens.
        keys={{ mode: "focus", onOpen: onSelect }}
        // The open chat's row wears Paseo's own selected-item fill, so it reads like a selected native item.
        selectedBg={sidebarSelected(c)}
        raised={<AlertRows theme={view.theme} compact={touch} stacked alerts={countedAlerts(alerts)} titleOf={id => sources.paseo.all().find(w => w.id === id)?.name ?? null} onDismissed={sources.extras.refreshQueue}
          openAgent={id => { const ref = agentRef.get(id); if (ref) view.navigation.openAgent(ref); }} />}
        // The sources invite: last in Needs you, counted nowhere.
        suggested={alerts.some(isInvite) ? <AlertRows theme={view.theme} compact={touch} stacked alerts={alerts.filter(isInvite)} titleOf={() => null} onDismissed={sources.extras.refreshQueue} /> : undefined}
        // Phones (2.7.0): a thin bar; the filter's and badges' 44 targets give it its rhythm, and the badges' box tucks into
        // the bottom padding, so the first workspace sits right under them.
        // One control row: the filter takes the width, the sort is an icon. A layout hint may sit below. zIndex keeps the
        // sort menu above the list on web, where every View is its own stacking context.
        top={<View style={{ zIndex: 10, paddingHorizontal: touch ? 12 : 8, paddingVertical: touch ? BADGE_TUCK : 6, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: touch ? 8 : 4 }}><FilterField theme={view.theme} filter={filter} dense={touch} step={sources.extras.filterStep} searchKey={keyLabel} onFocusChange={setFilterFocused} onEnter={key => onSelect(key === OVERSEER_FIRST ? OVERSEER_KEY : key)} />
          <DisplayMenu theme={view.theme} mode={full.sort} onSort={sources.extras.setSidebarSort} view={display} onView={sources.extras.setView} projects={arranged.projects} labels={arranged.labels} rankedAt={full.rankedAt} touch={touch} rank={rank} onRerank={sources.extras.rankNow} active={within} onActive={setActive} /></View>
          <FilterAgainLine theme={view.theme} keyLabel={filterKey(touch, sources.extras.filterStep, keyLabel)} shown={filterFocused} />
          {/* As on Home, a search lists past Display's filters, so their line steps aside while it shows. */}
          {!filter.results && <FilterLine theme={view.theme} view={display} onView={sources.extras.setView} touch={touch} active={within} inactive={arranged.inactive} onActive={setActive} outside={arranged.outsideFocus} peek={peek} onPeek={setPeek} />}
          <LayoutNotice theme={view.theme} query={filter.layoutHint} dense={touch} />
          {/* Home hides its status strip while search results show; so does the sidebar. */}
          {!filter.results && <StatusBadges theme={view.theme} counts={counts} filter={status} onFilter={setStatus} touch={touch} />}
        </View>}
        // A search lists every workspace, archived ones and those Display's filters hide too, so the footer says so.
        footer={filter.results ? <Text style={{ color: c.foregroundMuted, fontSize: touch ? 13 : 11, paddingHorizontal: 8, paddingTop: 10, paddingBottom: 32 }}>{searchFooter(homeViewFiltered(display) || within !== "any", touch)}</Text> : undefined} />
      {foot}
      <View style={{ position: "absolute", left: 8, right: 8, bottom: 8 }}><UndoBar store={sources.inbox} theme={view.theme} touch={touch} /></View>
      <RenameHost theme={view.theme} compact={touch} />
      </PeekHost>
    </FrameGuard>;
  }
  const Body = NeedsYouBody as SidebarSection["Body"];
  function OwnSidebar(view: SidebarViewProps) {
    // one-list-covers-every-host (invariant 356): with two hosts or more, one list over every copy; one host, today's.
    const hosts = withVanished((sdk as unknown as RefSdk).useHosts?.() ?? []);
    return hosts.length > 1 ? <FleetList view={view} hosts={hosts} own={own} Body={NeedsYouBody} /> : <NeedsYouBody view={view} hostId={null} />;
  }
  // The newest copy on the page draws the whole view; this copy draws itself when it is the newest.
  const NeedsYouSidebar = (view: SidebarViewProps) => <SidebarHandoff view={view} self={NeedsYouSidebar} Self={OwnSidebar} />;
  return Object.assign(NeedsYouSidebar, { Body });
}

/** The list's frame, measured: a frame with room gives the list its flex share, as before; a collapsed one (a desktop
 * sidebar can hand the view a frame with no height, where a flex share is 0 and only the chips above the list show) gets
 * a height of the list's own from the window (`frameFloor`), starting under Paseo's footer when that footer was laid out
 * over the frame. The probe always measures the frame, never what it holds. */
export function FrameGuard({ children }: { children: ReactNode }) {
  const win = useWindowDimensions();
  const probe = useRef<View>(null);
  const [floor, setFloor] = useState<{ height: number; marginTop: number } | null>(null);
  const floored = floor ? floor.height + floor.marginTop : null;
  const onLayout = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    const put = (next: { height: number; marginTop: number } | null) => setFloor(f => (f === next || (f && next && f.height === next.height && f.marginTop === next.marginTop) ? f : next));
    if (!frameFloor({ frame: h, top: 0, windowHeight: win.height, floored })) { put(null); return; }
    const node = probe.current as unknown as { measureInWindow?: (cb: (x: number, y: number) => void) => void } | null;
    const read = (top: number) => put(frameFloor({ frame: h, top, windowHeight: win.height, footerBottom: footerOver(node, top), floored }));
    if (node?.measureInWindow) node.measureInWindow((_x, y) => read(y)); else read(0);
  };
  return <View ref={probe} testID="follow-up-frame" onLayout={onLayout} style={{ flex: 1, minHeight: 0 }}>
    <View testID="follow-up-frame-list" style={floor ? { height: floor.height, marginTop: floor.marginTop } : { flex: 1, minHeight: 0 }}>{children}</View>
  </View>;
}
/** Web: the bottom of Paseo's sidebar footer when it was laid out over the collapsed frame's top, else null. */
function footerOver(node: unknown, top: number): number | null {
  if (Platform.OS !== "web") return null;
  try {
    type El = { closest?(q: string): El | null; parentElement?: El | null; querySelector?(q: string): El | null; getBoundingClientRect(): { top: number; bottom: number } };
    const el = node as El | null;
    const frame = el?.closest?.('[data-testid="plugin-sidebar-view"]');
    const foot = frame?.parentElement?.querySelector?.('[data-testid="sidebar-footer"]');
    if (!foot) return null;
    const r = foot.getBoundingClientRect();
    return r.top < top + 200 && r.bottom > top ? r.bottom : null;
  } catch { return null; }
}

/** Draws `Fallback` when what it holds throws; tries again when `resetKey` changes. */
class HandoffBoundary extends Component<{ resetKey: string; fallback: ReactNode; children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };
  static getDerivedStateFromError() { return { failed: "error" }; }
  componentDidCatch(error: unknown) { console.warn("[follow-up] the newest copy's sidebar view failed; this copy draws itself", error); }
  componentDidUpdate(prev: { resetKey: string }) { if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: null }); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/**
 * Version handoff (one-list-covers-every-host): Paseo mounts the sidebar view from one copy, maybe an older one. Every
 * copy registers its whole view with its version, and the mounted view draws the newest registered copy's view with the
 * same props (`newestCopy`: semver precedence, a missing or unparsable version never wins, ties stay with the mounted
 * copy, so no loop). A copy whose host left the page isn't eligible, so the next newest draws; a newest view that throws
 * leaves this copy drawing itself, inside the boundary.
 */
export function SidebarHandoff({ view, self, Self }: { view: SidebarViewProps; self: ComponentType<SidebarViewProps>; Self: ComponentType<SidebarViewProps> }) {
  const refs = sdk as unknown as RefSdk;
  const hosts = refs.useHosts?.() ?? [];
  const all = refs.useWorkspaces({});
  const sections = useSections();
  const online = hosts.filter(h => h.status === "online");
  const placed = assignHostSections(online, all, [...sections].map(([key, s]) => ({ key, workspaceIds: s.workspaceIds(), knownHost: s.knownHost() })));
  const onPage = new Set(placed.flatMap(p => (p.section ? [p.section] : [])));
  const selfKey = [...sections].find(([, s]) => s.View === self)?.[0] ?? null;
  const pick = newestCopy([...sections].map(([key, s]) => ({ key, version: s.version, eligible: key === selfKey || onPage.has(key) })), selfKey);
  const Newest = pick && pick !== selfKey ? sections.get(pick)?.View : undefined;
  if (!Newest || Newest === self) return <Self {...view} />;
  return <HandoffBoundary resetKey={pick!} fallback={<Self {...view} />}><Newest {...view} /></HandoffBoundary>;
}

/**
 * one-list-covers-every-host (invariant 356). Paseo mounts the sidebar view from one installation, but each host runs
 * its own copy of Follow-up (its own bundle, sources and RPCs). Every copy registers here, on `globalThis` (the one
 * thing the copies share), with its fleet entry (`contract: FLEET_CONTRACT`): its stores and its host-bound actions.
 * The mounted view merges every compatible copy into one list (client/fleet.ts); a host without one (no Follow-up, or an
 * older copy that registered without the contract) adds its workspaces as plain rows that open on that host.
 */
export type SidebarSection = {
  /** The workspace ids this copy's host lists (its own model's source). */
  workspaceIds(): readonly string[];
  subscribe(listener: () => void): () => void;
  /** The host a mounted surface of this copy was given, if any. */
  knownHost(): string | null;
  Body: ComponentType<{ hostId: string | null; view: SidebarViewProps }>;
  /** The fleet contract; absent on copies before it (2.8.0-beta.0), which then draw as plain rows. */
  contract?: number;
  fleet?: Pick<FleetCopy, "sources" | "rpc" | "paseo" | "openView" | "dockSide">;
  /** This copy's package version and its whole sidebar view: the newest copy on the page draws the view. */
  version?: string;
  View?: ComponentType<SidebarViewProps>;
};
type SectionRegistry = { sections: Map<string, SidebarSection>; listeners: Set<() => void>; version: number; next: number };
const sectionRegistry = (): SectionRegistry =>
  ((globalThis as { __followUpSidebarSections?: SectionRegistry }).__followUpSidebarSections ??= { sections: new Map(), listeners: new Set(), version: 0, next: 0 });
const bumpSections = (reg: SectionRegistry) => { reg.version++; for (const l of [...reg.listeners]) l(); };

export function registerSidebarSection(section: SidebarSection): () => void {
  const reg = sectionRegistry();
  const key = `section-${String(reg.next++).padStart(4, "0")}`;
  reg.sections.set(key, section);
  bumpSections(reg);
  return () => { if (reg.sections.delete(key)) bumpSections(reg); };
}

function useSections(): ReadonlyMap<string, SidebarSection> {
  const reg = sectionRegistry();
  useSyncExternalStore(useCallback((f: () => void) => { reg.listeners.add(f); return () => { reg.listeners.delete(f); }; }, [reg]), () => reg.version, () => reg.version);
  // A copy's workspace list moving can move its placement (its first list arriving), so each one re-renders this.
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const all = [...reg.sections.values()];
  useEffect(() => { const offs = all.map(s => s.subscribe(bump)); return () => offs.forEach(off => off()); }, [reg.version]);
  return reg.sections;
}

/** When each host was last seen online, for the offline foot line (module-wide: the view may remount). */
const lastOnline = new Map<string, number>();
/** Each host's rows as last seen online, and which host each copy was last placed on: a stopped host's copy loses its
 * refs (so it can't be placed) and may lose its rows, yet its rows stay, muted, under the offline foot line. */
const lastRows = new Map<string, PaseoWorkspaceLite[]>();
const lastPlaced = new Map<string, string>();
/** Every host seen this app session. Paseo drops a stopped host from its list altogether, so one that leaves while it
 * still had rows stays here, offline, with its last-seen rows; one that had none leaves no trace (one host: today's). */
const seenHosts = new Map<string, SidebarHost>();
/** The last-seen record outlives a page reload (the harness's, or the developer's): one sessionStorage key per host
 * (invariant 314), its label, rows (the fields a plain row draws, at most `SEEN_MAX_ROWS`) and when it was last seen
 * online, read back once and never past `SEEN_MAX_AGE_MS`. No storage (a phone): memory only, as before. */
const SEEN_PREFIX = "follow-up:fleet-seen:";
const SEEN_MAX_ROWS = 200;
const SEEN_MAX_AGE_MS = 6 * 3600_000;
const SEEN_WRITE_MS = 30_000;
type SeenRecord = { v: 1; label: string; at: number; rows: PaseoWorkspaceLite[] };
const seenStore = (): Storage | null => { try { return (globalThis as { sessionStorage?: Storage }).sessionStorage ?? null; } catch { return null; } };
const seenWritten = new Map<string, { sig: string; at: number }>();
let seenRestored = false;
function restoreSeen(now: number): void {
  if (seenRestored) return;
  seenRestored = true;
  const store = seenStore();
  if (!store) return;
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key?.startsWith(SEEN_PREFIX)) continue;
      const id = key.slice(SEEN_PREFIX.length);
      let rec: SeenRecord | null = null;
      try { rec = JSON.parse(store.getItem(key) ?? "null") as SeenRecord | null; } catch { rec = null; }
      if (!rec || rec.v !== 1 || typeof rec.label !== "string" || typeof rec.at !== "number" || !Array.isArray(rec.rows)) continue;
      if (now - rec.at > SEEN_MAX_AGE_MS || rec.at > now) continue;
      const rows = rec.rows.filter(r => r && typeof r.id === "string" && typeof r.name === "string").slice(0, SEEN_MAX_ROWS);
      if (!seenHosts.has(id)) seenHosts.set(id, { serverId: id, label: rec.label, status: "offline" });
      if (!lastRows.has(id)) lastRows.set(id, rows);
      if (!lastOnline.has(id)) lastOnline.set(id, rec.at);
    }
  } catch { /* storage unreadable: memory only */ }
}
function keepSeen(host: SidebarHost, rows: readonly PaseoWorkspaceLite[], now: number): void {
  const store = seenStore();
  if (!store) return;
  const kept = rows.slice(0, SEEN_MAX_ROWS).map(r => ({ id: r.id, name: r.name, project: r.project ?? null, activityAt: r.activityAt ?? null, ...(r.pinnedAt !== undefined ? { pinnedAt: r.pinnedAt } : {}) }));
  const sig = JSON.stringify([host.label, kept]);
  const was = seenWritten.get(host.serverId);
  if (was && was.sig === sig && now - was.at < SEEN_WRITE_MS) return;
  seenWritten.set(host.serverId, { sig, at: now });
  try { store.setItem(SEEN_PREFIX + host.serverId, JSON.stringify({ v: 1, label: host.label, at: now, rows: kept } satisfies SeenRecord)); } catch { /* full or blocked */ }
}
/** What a page reload does to this module's memory (tests only): the next read comes from sessionStorage. */
export function forgetFleetMemory(): void { lastOnline.clear(); lastRows.clear(); lastPlaced.clear(); seenHosts.clear(); seenWritten.clear(); seenRestored = false; }
export function withVanished(hosts: readonly SidebarHost[]): readonly SidebarHost[] {
  restoreSeen(Date.now());
  for (const h of hosts) seenHosts.set(h.serverId, h);
  const here = new Set(hosts.map(h => h.serverId));
  const gone = [...seenHosts.values()].filter(h => !here.has(h.serverId) && (lastRows.get(h.serverId)?.length ?? 0) > 0);
  return gone.length ? [...hosts, ...gone.map(h => ({ ...h, status: "offline" }))] : hosts;
}
type BodyType = ComponentType<{ view: SidebarViewProps; hostId: string | null; src?: { sources: HomeSources; openView(id: string): void; dockSide(id: string): void }; foot?: ReactNode }>;

/** Two hosts or more: every host's rows in one list, drawn by the mounted copy over the merged sources. */
export function FleetList({ view, hosts, own, Body }: { view: SidebarViewProps; hosts: readonly SidebarHost[]; own: HomeSources; Body: BodyType }) {
  const refs = sdk as unknown as RefSdk;
  const all = refs.useWorkspaces({});
  const sections = useSections();
  const placed = assignHostSections(hosts, all, [...sections].map(([key, s]) => ({ key, workspaceIds: s.workspaceIds(), knownHost: s.knownHost() })))
    .map(p => {
      if (p.section) { lastPlaced.set(p.section, p.host.serverId); return p; }
      if (p.host.status === "online") return p;
      // Offline and unplaced: the copy that was on this host, if it is still registered and not placed elsewhere.
      const was = [...lastPlaced].find(([key, host]) => host === p.host.serverId && sections.has(key));
      return was ? { ...p, section: was[0] } : p;
    });
  for (const h of hosts) if (h.status === "online") lastOnline.set(h.serverId, Date.now());
  const copies: FleetCopy[] = [];
  const older: SidebarHost[] = [];
  const plainHosts: string[] = [];
  for (const { host, section } of placed) {
    const s = section ? sections.get(section) : undefined;
    if (s?.contract === FLEET_CONTRACT && s.fleet) copies.push({ key: section!, contract: FLEET_CONTRACT, hostId: host.serverId, label: host.label, online: host.status === "online", ...s.fleet });
    else { plainHosts.push(host.serverId); if (s) older.push(host); }
  }
  // The mounted copy leads (its display, sort and Overseer); not placed on a host yet, it still draws, on no host.
  let lead = copies.find(c => c.sources === own) ?? null;
  if (!lead) { const mine = [...sections].find(([, s]) => s.fleet?.sources === own);
    if (mine?.[1].fleet) { lead = { key: mine[0], contract: FLEET_CONTRACT, hostId: "", label: "", online: true, ...mine[1].fleet }; copies.unshift(lead); } }
  // Plain hosts' workspaces: their refs, titled by Paseo's own descriptor (one probe per row, nothing drawn).
  const plainRefs = useMemo(() => all.filter(r => plainHosts.includes(r.hostId)), [all, plainHosts.join("|")]);
  const [titles, setTitles] = useState<ReadonlyMap<string, { title: string; pinnedAt?: string | null }>>(new Map());
  const note = useCallback((id: string, info: { title: string; pinnedAt?: string | null } | null) => setTitles(m => {
    const was = m.get(id);
    if (info && was?.title === info.title && was?.pinnedAt === info.pinnedAt) return m;
    if (!info && !was) return m;
    const next = new Map(m); if (info) next.set(id, info); else next.delete(id); return next;
  }), []);
  const live = useMemo<PlainWorkspace[]>(() => plainRefs.map(r => { const t = titles.get(r.id);
    return { hostId: r.hostId, workspace: { id: r.id, name: t?.title ?? r.id, project: null, activityAt: null, ...(t && "pinnedAt" in t ? { pinnedAt: t.pinnedAt ?? null } : {}) } };
  }), [plainRefs, titles]);
  // What each host shows now; online, that is remembered; offline with nothing left, its last-seen rows stand in.
  const shown = (hostId: string): PaseoWorkspaceLite[] => [
    ...(copies.find(x => x.hostId === hostId)?.sources.paseo.all() ?? []),
    ...live.filter(x => x.hostId === hostId).map(x => x.workspace),
  ];
  for (const h of hosts) if (h.status === "online") { const rows = shown(h.serverId); lastRows.set(h.serverId, rows); keepSeen(h, rows, Date.now()); }
  const stale = hosts.filter(h => h.status !== "online" && shown(h.serverId).length === 0 && (lastRows.get(h.serverId)?.length ?? 0) > 0);
  const staleKey = stale.map(h => h.serverId).join("|");
  const plain = useMemo<PlainWorkspace[]>(() => [...live, ...stale.flatMap(h => lastRows.get(h.serverId)!.map(workspace => ({ hostId: h.serverId, workspace })))], [live, staleKey]);
  const copyKey = copies.map(c => `${c.key}@${c.hostId}`).join("|");
  const hostKey = hosts.map(h => `${h.serverId}:${h.status}:${h.label}`).join("|");
  const fleet = useMemo(() => lead ? createFleetSources(lead, copies, hosts, plain) : null, [lead, copyKey, hostKey, plain]);
  useEffect(() => (fleet ? setFleetRouter(fleet) : undefined), [fleet]);
  const c = view.theme.colors, touch = view.layout.compact;
  const rowsOn = (hostId: string) => (copies.find(x => x.hostId === hostId)?.sources.paseo.all().length ?? 0) + plain.filter(r => r.hostId === hostId).length;
  const lines = [
    // A host down says so only when it shows rows: a host with nothing adds nothing, not even a line.
    ...hosts.filter(h => h.status !== "online" && rowsOn(h.serverId) > 0).map(h => hostOfflineLine(h.label, lastOnline.get(h.serverId) ?? Date.now())),
    ...older.filter(h => rowsOn(h.serverId) > 0).map(h => `${h.label} runs an older Follow-up; update it to see its asks here.`),
  ];
  const foot = lines.length ? <View testID="follow-up-host-foot" style={{ paddingHorizontal: touch ? 12 : 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: c.border, gap: 2 }}>
    {lines.map(l => <Text key={l} style={{ color: c.foregroundMuted, fontSize: touch ? 13 : 11 }}>{l}</Text>)}
  </View> : null;
  return <>
    {plainRefs.map(r => <PlainProbe key={r.key} r={r} note={note} />)}
    {fleet ? <Body view={view} hostId={null} src={{ sources: fleet, openView: fleet.openView, dockSide: fleet.dockSide }} foot={foot} /> : <Body view={view} hostId={null} foot={foot} />}
  </>;
}

/** Reads one plain row's title (and pin) from Paseo's descriptor; draws nothing. */
function PlainProbe({ r, note }: { r: Ref; note(id: string, info: { title: string; pinnedAt?: string | null } | null): void }) {
  const w = (sdk as unknown as RefSdk).useWorkspace(r);
  const title = w ? w.title || w.name || null : null;
  const pinnedAt = w && "pinnedAt" in w ? w.pinnedAt ?? null : undefined;
  useEffect(() => { note(r.id, title ? { title, ...(pinnedAt !== undefined ? { pinnedAt } : {}) } : null); }, [r.id, title, pinnedAt]);
  return null;
}
