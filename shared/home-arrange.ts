import { z } from "zod";
import { focusKeeps, focusOn } from "./focus";
import { GROUP_TITLE, HOME_GROUPS, groupLines, homeCounts, type HomeCounts, type HomeGroup, type HomeGroupId, type HomeModel, type PaseoWorkspaceLite, type Workstream } from "./home";

/**
 * How Home's list and the sidebar view arrange their rows: one model for both, saved in Settings → Display
 * (`home_view`, host-scoped, so it follows the developer across devices and `set_display` sets it). It mirrors the
 * choices in Paseo's own sidebar menu (Grouping, Title, Show, Project, Labels, Show background) with Follow-up's sort.
 * Host is not here: each host runs its own Follow-up, so its lists only ever hold that host's workspaces.
 */
export const GROUPINGS = ["status", "project", "none"] as const;
export type Grouping = typeof GROUPINGS[number];
export const GROUPING_LABEL: Record<Grouping, string> = { status: "Status", project: "Project", none: "None" };
export const TITLE_SOURCES = ["title", "branch"] as const;
export type TitleSource = typeof TITLE_SOURCES[number];
export const TITLE_LABEL: Record<TitleSource, string> = { title: "Workspace title", branch: "Branch name" };
/** The facts a row's detail line may show, in the order the line reads (Paseo's meta line order). */
export const SHOW_ITEMS = ["branch", "project", "pr", "labels", "time"] as const;
export type ShowItem = typeof SHOW_ITEMS[number];
export const SHOW_LABEL: Record<ShowItem, string> = { branch: "Branch", project: "Project", pr: "Pull request", labels: "Labels", time: "Last activity" };
/** Paseo's defaults: branch and project off, the rest on. */
export const DEFAULT_SHOW: Record<ShowItem, boolean> = { branch: false, project: false, pr: true, labels: true, time: true };

/**
 * Display's Active filter (invariant 294, `each-surface-keeps-its-own-active-filter`): how recently a workspace must
 * have been active to show, in days, or "any" (the default: an upgrade changes nothing). Per surface like Sort: Home's
 * is the Display field `home_active`, the sidebar view's `sidebar_active`. It thins only rows that ask nothing (Waiting,
 * Quiet); Needs you, Older, Sending, Working, Later and pinned rows always show (`keepsAnyway`).
 */
export const ACTIVE_WINDOWS = ["any", "1", "7", "30"] as const;
export type ActiveWindow = typeof ACTIVE_WINDOWS[number];
export const ACTIVE_LABEL: Record<ActiveWindow, string> = { any: "Any time", "1": "Last day", "7": "Last week", "30": "Last month" };
/** The line's words: "Active in the last week". */
export const ACTIVE_SHORT: Record<ActiveWindow, string> = { any: "any time", "1": "the last day", "7": "the last week", "30": "the last month" };
/** This surface's part of the filter line: "Active in the last week · 19 hidden", or null with Any time. */
export const activeLine = (within: ActiveWindow, hidden: number): string | null =>
  within === "any" ? null : `Active in ${ACTIVE_SHORT[within]}${hidden ? ` · ${hidden} hidden` : ""}`;
export const isActiveWindow = (v: unknown): v is ActiveWindow => typeof v === "string" && (ACTIVE_WINDOWS as readonly string[]).includes(v);
export type Surface = "home" | "sidebar";
/** Each surface's Active window from the Display values; unset or unreadable reads Any time (invariant 7). */
export const activeWindows = (values: { home_active?: unknown; sidebar_active?: unknown }): Record<Surface, ActiveWindow> =>
  ({ home: isActiveWindow(values.home_active) ? values.home_active : "any", sidebar: isActiveWindow(values.sidebar_active) ? values.sidebar_active : "any" });
/** The patch one surface's Active choice writes: only its own key, never the other surface's. */
/**
 * Each workspace's newest agent activity, for Display's Active filter (invariant 294): per agent the newest of its
 * last prompt (`lastUserMessageAt`, which starts every turn), its last turn needing attention (`attentionTimestamp`)
 * and `lastActivityAt` (sent by hosts that carry it; Paseo 0.19's live payload doesn't), the newest per workspace.
 * Never `updatedAt`: Paseo moves it on a rename, a label, marking read and clearing attention, so a sign-off made every
 * workspace read active (2026-12-06 renders). A signed-off workspace has no Needs-you row and Paseo's workspace
 * descriptor sends no `activityAt`, so without this every quiet workspace read as never active.
 */
export type AgentActivityFacts = { workspaceId?: string | null; lastActivityAt?: string | null; lastUserMessageAt?: string | null; attentionTimestamp?: string | null };
export function newestActivity(agents: Iterable<AgentActivityFacts>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of agents) {
    const at = [a.lastActivityAt, a.lastUserMessageAt, a.attentionTimestamp].filter((x): x is string => !!x).sort().at(-1);
    if (a.workspaceId && at && !(out[a.workspaceId] >= at)) out[a.workspaceId] = at;
  }
  return out;
}

export const activeFilterPatch = (surface: Surface, next: ActiveWindow): { home_active: ActiveWindow } | { sidebar_active: ActiveWindow } =>
  surface === "home" ? { home_active: next } : { sidebar_active: next };
const ALWAYS_SHOWN = new Set<HomeGroupId>(["needs", "older", "sending", "running", "later"]);
/** A row Active never hides: it asks something of the developer, runs, sends, was snoozed, or is pinned. */
export const keepsAnyway = (s: Workstream, pinned: boolean) => pinned || ALWAYS_SHOWN.has(s.group) || !!s.running;

export const homeViewSchema = z.object({
  grouping: z.enum(GROUPINGS).default("status"),
  title: z.enum(TITLE_SOURCES).default("title"),
  show: z.object(Object.fromEntries(SHOW_ITEMS.map(k => [k, z.boolean().default(DEFAULT_SHOW[k])])) as Record<ShowItem, z.ZodDefault<z.ZodBoolean>>).default(DEFAULT_SHOW),
  /** Empty: every project. Otherwise only rows of these projects (by display name). */
  projects: z.array(z.string().min(1).max(200)).max(200).default([]),
  /** Empty: every label. Otherwise rows whose workspace carries any of these labels. */
  labels: z.array(z.string().min(1).max(100)).max(100).default([]),
  /** Background workspaces (ones an agent or plugin started in the background) are hidden unless on, as in Paseo. */
  show_background: z.boolean().default(false),
});
export type HomeView = z.infer<typeof homeViewSchema>;
export const DEFAULT_HOME_VIEW: HomeView = homeViewSchema.parse({});
export const parseHomeView = (v: unknown): HomeView => { const r = homeViewSchema.safeParse(v ?? {}); return r.success ? r.data : DEFAULT_HOME_VIEW; };
/**
 * A filter is narrowing the list (the options button's dot, the line above the list, search's "past your filters").
 * Today that is Focus (shared/focus.ts: Project and Labels, named); a later filter joins here, not in a second test.
 */
export const homeViewFiltered = (v: HomeView) => focusOn(v);

/** A section the list draws: a status group, a project, or the whole list (Grouping › None). */
export type HomeSection = { key: string; kind: "group" | "project" | "all"; group: HomeGroupId | null; title: string; items: Workstream[]; count: number };
export type ArrangedHome = {
  /** Rows of pinned workspaces, most recently pinned first. Null when the host has no pins (older Paseo). */
  pinned: Workstream[] | null;
  sections: HomeSection[];
  /** Every project and label the unfiltered list holds, for the Project and Labels pages. */
  projects: string[]; labels: string[];
  /** Rows the filters hid, so an empty list can say why. */
  hidden: number;
  /** Of those, rows only the Active filter hid (the line's count). */
  inactive: number;
  /**
   * Needs-you lines Focus hid (counted as Home counts Needs you), for "N need you elsewhere" on the focus line, Catch
   * up's end and the agent tools' `outsideFocus`. Rows Show background hides aren't the focus's and don't count.
   */
  outsideFocus: number;
  /**
   * Every status group's rows the filters kept, pinned ones included, in Home's group order: what a status filter
   * (the sidebar's status badges, Home's strip) lists and counts, so a count is always the rows it shows.
   */
  byGroup: HomeGroup[];
};

type Facts = Pick<PaseoWorkspaceLite, "pinnedAt" | "labels" | "background" | "branch" | "host" | "offline">;

/**
 * Arranges Home's model for drawing: drops what the filters and Show background hide, lifts rows of pinned workspaces
 * into Pinned (they keep their mark, and their status group's count still counts them), then groups the rest by
 * status (Home's groups), by project, or not at all. Each group's order is the sort's (buildHome); Project keeps it,
 * so a project's most urgent row leads, and projects follow their first row.
 */
export function arrangeHome(model: HomeModel, view: HomeView, workspaces: (id: string) => Facts | undefined, active: { within: ActiveWindow; now: number } = { within: "any", now: 0 }): ArrangedHome {
  const facts = (s: Workstream) => s.workspaceId ? workspaces(s.workspaceId) : undefined;
  const projects = new Set<string>(), labels = new Set<string>();
  let hidden = 0, inactive = 0;
  const outside: Workstream[] = [];
  // Fail open (invariant 7): without the agents' activity map nothing is known to be old, so nothing hides.
  const cutoff = active.within === "any" || model.activityKnown === false ? null : new Date(active.now - Number(active.within) * 86_400_000).toISOString();
  const keep = (s: Workstream, group: HomeGroupId) => {
    const f = facts(s);
    if (s.project) projects.add(s.project);
    for (const l of f?.labels ?? []) labels.add(l);
    const shown = view.show_background || !f?.background;
    // The focus test is focusKeeps, the one a notification path calls (focus-is-one-test, invariant 354).
    const focused = focusKeeps(view, { project: s.project, labels: f?.labels });
    if (shown && !focused && group === "needs") outside.push(s);
    const ok = shown && focused;
    if (!ok) { hidden++; return false; }
    if (cutoff && !keepsAnyway(s, !!f?.pinnedAt) && (s.activeAt ?? "") < cutoff) { hidden++; inactive++; return false; }
    return true;
  };
  const groups = model.groups.map(g => ({ ...g, items: g.items.filter(s => keep(s, g.id)) }));
  const hostHasPins = [...model.byKey.values()].some(s => facts(s)?.pinnedAt !== undefined);
  const pinnedAt = (s: Workstream) => facts(s)?.pinnedAt ?? null;
  const pinned = hostHasPins ? groups.flatMap(g => g.items.filter(s => pinnedAt(s)))
    .sort((a, b) => (pinnedAt(b) ?? "").localeCompare(pinnedAt(a) ?? "") || a.key.localeCompare(b.key)) : null;
  const lifted = new Set(pinned?.map(s => s.key));
  const rest = groups.map(g => ({ ...g, all: groupLines(g.items), items: g.items.filter(s => !lifted.has(s.key)) }));
  let sections: HomeSection[];
  if (view.grouping === "status") {
    // A group whose rows all went to Pinned draws no header; the counts that matter (the badge, the strip) still count them.
    sections = rest.filter(g => g.items.length).map(g => ({ key: g.id, kind: "group", group: g.id, title: GROUP_TITLE[g.id], items: g.items, count: g.all }));
  } else {
    const all = rest.flatMap(g => g.items);
    if (view.grouping === "none") sections = all.length ? [{ key: "all", kind: "all", group: null, title: "Workspaces", items: all, count: all.length }] : [];
    else {
      const by = new Map<string, Workstream[]>();
      for (const s of all) { const k = s.project ?? "Other"; by.set(k, [...by.get(k) ?? [], s]); }
      sections = [...by.entries()].map(([p, items]) => ({ key: `project:${p}`, kind: "project", group: null, title: p, items, count: items.length }));
    }
  }
  // Working lists every workspace with a running agent (invariant 240, working-lists-every-running-workspace): a row in
  // another group (Needs you with "· N running", Sending) joins Working's filter and count, still one row in the list.
  const working = groups.flatMap(g => g.id === "running" ? g.items : g.items.filter(s => s.running));
  const byGroup = groups.map(g => g.id === "running" ? { ...g, items: working } : g)
    .concat(groups.some(g => g.id === "running") || !working.length ? [] : [{ id: "running" as const, title: GROUP_TITLE.running, items: working }])
    .filter(g => g.items.length).sort((a, b) => HOME_GROUPS.indexOf(a.id) - HOME_GROUPS.indexOf(b.id))
    .map(g => ({ id: g.id, title: g.title, items: g.items }));
  return { byGroup, pinned, sections, projects: [...projects].sort((a, b) => a.localeCompare(b)), labels: [...labels].sort((a, b) => a.localeCompare(b)), hidden, inactive, outsideFocus: groupLines(outside) };
}

/** The title a row shows: the workspace's title, or its branch under Title › Branch name (the title when it has none). */
export const rowTitle = (s: Workstream, view: HomeView, workspaces: (id: string) => Facts | undefined) =>
  view.title === "branch" && s.workspaceId ? workspaces(s.workspaceId)?.branch || s.title : s.title;

/**
 * What a row draws beside Follow-up's line, from Display's Title and Show: the title (or the branch), and Paseo's
 * detail line (branch, project, labels) under it, as Paseo's sidebar rows have. Every layout draws what Show turns on
 * (show-means-shown, invariant 368): narrow rows (the sidebar view, phones) put the PR on that line too; wide Home rows
 * keep the PR chip on their rail and draw the rest on the detail line. Under Grouping › Project the section head
 * already names the project, so no row repeats it.
 */
/** `host`: another host's label in the merged sidebar list (a-host-label-names-only-the-others); `offline`: its host is unreachable. */
export type RowDetail = { title: string; branch: string | null; project: string | null; pr: boolean; labels: string[]; time: boolean; meta: boolean; sig: string; host: string | null; offline: boolean };
export function rowDetail(s: Workstream, view: HomeView, facts: ((id: string) => Facts | undefined) | undefined, narrow: boolean): RowDetail {
  const f = s.workspaceId ? facts?.(s.workspaceId) : undefined;
  const title = rowTitle(s, view, id => facts?.(id));
  const branch = view.show.branch ? f?.branch ?? null : null;
  const project = view.show.project && view.grouping !== "project" ? s.project : null;
  const labels = view.show.labels ? f?.labels ?? [] : [];
  const pr = view.show.pr;
  // The host's label shows whatever Show says: with two hosts it says where the row lives (never set with one host).
  const host = f?.host ?? null, offline = !!f?.offline;
  const meta = !!branch || !!project || labels.length > 0 || (narrow && pr && !!s.pr) || !!host;
  return { title, branch, project, pr, labels, time: view.show.time, meta, host, offline, sig: [title, branch, project, pr, labels.join(","), view.show.time, narrow, host, offline].join("|") };
}

/**
 * Each status group's count as the list shows it under Display's filters (pinned rows counted in their group, raised
 * issues in Needs you): what the sidebar's status badges and Home's strip read, so a count equals the rows its tap lists.
 */
export const arrangedCounts = (model: Pick<HomeModel, "raised">, arranged: Pick<ArrangedHome, "byGroup">): HomeCounts => homeCounts({ groups: arranged.byGroup, raised: model.raised });
