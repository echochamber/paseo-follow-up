import { countedAlerts, isInvite } from "../shared/source-setup";
import * as sdk from "@getpaseo/plugin/client";
import type { PluginClientContext, PluginHostProps } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useMemo, useReducer, useState, useSyncExternalStore, type ComponentType } from "react";
import { ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { ROW_GONE, rowTarget } from "../shared/row-target";
import { assignHostSections, hostListNote, LIST_SETTLE_MS, type SidebarHost } from "../shared/sidebar-hosts";
import { CardBoundary } from "./card-boundary";
import { AlertRows } from "./alert-rows";
import { Platform, View } from "react-native";
import { displayValues } from "./display-store";
import { rowOpenSteps } from "../shared/display";
import { dockBesideChat, runOpenSteps } from "./open-steps";
import { Pressable, Text } from "./text";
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
import type { HomeGroupId } from "../shared/home";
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
export function inboxSidebarView(sources: HomeSources, openOverseer: () => void, openView: (workspaceId: string) => void, dockSide: (workspaceId: string) => void, searchKey?: SearchKey) {
  /** This copy's list, bound to its own host (`hostId`, null when it is the only host drawn). */
  function NeedsYouBody({ view, hostId }: { view: SidebarViewProps; hostId: string | null }) {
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
    return <View style={{ flex: 1 }}>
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
      <View style={{ position: "absolute", left: 8, right: 8, bottom: 8 }}><UndoBar store={sources.inbox} theme={view.theme} touch={touch} /></View>
      <RenameHost theme={view.theme} compact={touch} />
      </PeekHost>
    </View>;
  }
  const Body = NeedsYouBody as SidebarSection["Body"];
  return Object.assign(function NeedsYouSidebar(view: SidebarViewProps) {
    // app-wide-surfaces-cover-every-host: with two hosts or more, a section per host, each drawn by its own copy.
    const hosts = (sdk as unknown as RefSdk).useHosts?.() ?? [];
    return hosts.length > 1 ? <HostSections {...view} /> : <NeedsYouBody view={view} hostId={null} />;
  }, { Body });
}

/**
 * app-wide-surfaces-cover-every-host (invariant 356). Paseo mounts the sidebar view from one installation, but each
 * host runs its own copy of Follow-up (its own bundle, sources and RPCs). Every copy registers its section here, on
 * `globalThis` (the one thing the copies share), and the mounted view draws one section per host: a host whose copy
 * registered draws that copy's own list, bound to its own model and actions; any other host (no Follow-up, or an older
 * one) draws its workspaces as plain rows that open on that host. Nothing is merged across hosts.
 */
export type SidebarSection = {
  /** The workspace ids this copy's host lists (its own model's source). */
  workspaceIds(): readonly string[];
  subscribe(listener: () => void): () => void;
  /** The host a mounted surface of this copy was given, if any. */
  knownHost(): string | null;
  Body: ComponentType<{ hostId: string | null; view: SidebarViewProps }>;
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

export function HostSections(view: SidebarViewProps) {
  const refs = sdk as unknown as RefSdk;
  const hosts = refs.useHosts?.() ?? [];
  const all = refs.useWorkspaces({});
  const sections = useSections();
  const placed = assignHostSections(hosts, all, [...sections].map(([key, s]) => ({ key, workspaceIds: s.workspaceIds(), knownHost: s.knownHost() })));
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const c = view.theme.colors;
  const touch = view.layout.compact;
  return <View style={{ flex: 1 }}>
    {placed.map(({ host, section }) => {
      const open = !folded.has(host.serverId);
      const Body = section ? sections.get(section)?.Body : undefined;
      const offline = host.status !== "online";
      return <View key={host.serverId} style={{ flex: open ? 1 : 0, minHeight: 0 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${host.label}${offline ? ", offline" : ""}`}
          onPress={() => setFolded(f => { const n = new Set(f); if (n.has(host.serverId)) n.delete(host.serverId); else n.add(host.serverId); return n; })}
          style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: touch ? 44 : 28, paddingHorizontal: touch ? 12 : 8, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Text style={{ color: c.foregroundMuted, fontSize: touch ? 13 : 11 }}>{open ? "▾" : "▸"}</Text>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: touch ? 14 : 12, fontWeight: "600" }}>{host.label}</Text>
          {offline ? <Text style={{ color: c.foregroundMuted, fontSize: touch ? 13 : 11 }}>offline</Text> : null}
        </Pressable>
        {open ? (Body
          // Another copy's list: its failure stays inside its own section.
          ? <CardBoundary theme={view.theme} compact={touch} name={`${host.label} section`} resetKey={section}><Body hostId={host.serverId} view={view} /></CardBoundary>
          : <PlainRows hostId={host.serverId} status={host.status} view={view} />) : null}
      </View>;
    })}
  </View>;
}

/** A host without a Follow-up copy here: its workspaces as plain rows, each opening on its own host. */
function PlainRows({ hostId, status, view }: { hostId: string; status: string; view: SidebarViewProps }) {
  const refs = sdk as unknown as RefSdk;
  const workspaces = refs.useWorkspaces({ hosts: [hostId] });
  const c = view.theme.colors;
  // Since when this section has seen the host online: an empty list right after it connects may not have arrived yet.
  const [onlineAt, setOnlineAt] = useState<number | null>(() => status === "online" ? Date.now() : null);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { setOnlineAt(status === "online" ? Date.now() : null); }, [status]);
  useEffect(() => { if (onlineAt === null) return; const t = setTimeout(tick, LIST_SETTLE_MS); return () => clearTimeout(t); }, [onlineAt]);
  const note = hostListNote(status, workspaces.length, onlineAt === null ? 0 : Date.now() - onlineAt);
  return <ScrollView style={{ flex: 1 }}>
    {workspaces.length ? workspaces.map(r => <PlainRow key={r.key} r={r} view={view} />)
      : <Text style={{ color: c.foregroundMuted, fontSize: view.layout.compact ? 13 : 11, padding: 8 }}>{note}</Text>}
  </ScrollView>;
}

function PlainRow({ r, view }: { r: Ref; view: SidebarViewProps }) {
  const w = (sdk as unknown as RefSdk).useWorkspace(r);
  const title = w?.title || w?.name || r.id;
  const touch = view.layout.compact;
  const active = view.active.workspace?.key === r.key;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={() => view.navigation.openWorkspace(r)}
    style={{ minHeight: touch ? 44 : 28, justifyContent: "center", paddingHorizontal: touch ? 12 : 8, backgroundColor: active ? sidebarSelected(view.theme.colors) : undefined }}>
    <Text numberOfLines={1} style={{ color: view.theme.colors.foreground, fontSize: touch ? 14 : 12 }}>{title}</Text>
  </Pressable>;
}
