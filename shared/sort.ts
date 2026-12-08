import type { HomeGroupId, Workstream } from "./home";
import type { Priority } from "./priorities";

/**
 * Home's sort orders (1.3.0-beta.2). They apply inside each group; the group order never changes, and search
 * results ignore them (they rank by match).
 */
export const SORT_MODES = ["priority", "recent", "oldest", "name", "project"] as const;
export type SortMode = typeof SORT_MODES[number];
export const SORT_LABEL: Record<SortMode, string> = { priority: "Priority", recent: "Recent", oldest: "Oldest waiting", name: "Name", project: "By project" };
export const SORT_HINT: Record<SortMode, string> = {
  priority: "Most important first",
  recent: "Latest activity first",
  oldest: "Longest-waiting first",
  name: "A to Z",
  project: "Project, then most important",
};
export const DEFAULT_SORT: SortMode = "priority";
/**
 * The sorts the Display menu offers. "By project" became Grouping › Project (shared/home-arrange.ts): a saved
 * `home_sort: "project"` still parses and is moved to that grouping with Priority on first read (`legacyProjectSort`).
 */
export const MENU_SORTS = ["priority", "recent", "oldest", "name"] as const satisfies readonly SortMode[];
export const isMenuSort = (v: unknown): v is typeof MENU_SORTS[number] => typeof v === "string" && (MENU_SORTS as readonly string[]).includes(v);
export const isSortMode = (v: unknown): v is SortMode => typeof v === "string" && (SORT_MODES as readonly string[]).includes(v);

/**
 * The one tie-break for rows at the same time (Activity's timeline and its Questions tab): newest first by id, numbers
 * read as numbers, so Q140 comes before Q17 and Q17 before Q9. 2026-11-26 review: the timeline broke ties by key as a
 * string, oldest first ("…Q140, Q17"), while the Questions tab went newest first by number.
 */
export const newestId = (a: string, b: string) => b.localeCompare(a, "en", { numeric: true });

const time = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null; };
const oldestFirst = (a: string | null | undefined, b: string | null | undefined) => (time(a) ?? Infinity) - (time(b) ?? Infinity);
const newestFirst = (a: string | null | undefined, b: string | null | undefined) => (time(b) ?? -Infinity) - (time(a) ?? -Infinity);
const byName = (a: Workstream, b: Workstream) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }) || (a.agent ?? "").localeCompare(b.agent ?? "");
const tie = (a: Workstream, b: Workstream) => a.key.localeCompare(b.key);
const score = (s: Workstream, p: Map<string, Priority>) => s.workspaceId ? p.get(s.workspaceId)?.score ?? -1 : -1;

/**
 * Important leads Needs you (invariant 315, `important-leads-needs-you`): the rows of workspaces the developer marked
 * important come first in Needs you. The Priority sort (the default, and the ranker's) keeps blocking asks above them
 * (`byPriority`: blocking, Important, the score, urgency); Recent, Oldest waiting and Name put them first and order the
 * rest as before. Outside Needs you it says nothing. Every surface that lists Needs you (Home, the sidebar view, Catch
 * up's deck) sorts through `compareFor`, so this is the one place the order is decided.
 */
const importantFirst = (group: HomeGroupId) => (a: Workstream, b: Workstream): number =>
  group === "needs" ? Number(!!b.important) - Number(!!a.important) : 0;

/**
 * Urgency, the Priority sort without a ranker: blocking asks, then decisions only the developer makes, then finished
 * turns (the tier). Inside a tier: important ones (a big open question), then the nearest task deadline, then the
 * oldest ask. Outside Needs you, the default order of each group.
 */
export function byUrgency(group: HomeGroupId) {
  return (a: Workstream, b: Workstream): number => {
    if (group === "needs") return (a.tier ?? 4) - (b.tier ?? 4) || Number(b.urgent) - Number(a.urgent) || oldestFirst(a.due, b.due) || oldestFirst(a.at, b.at) || tie(a, b);
    if (group === "waiting") return oldestFirst(a.at, b.at) || tie(a, b);
    if (group === "quiet") return Number(b.readyToArchive) - Number(a.readyToArchive) || newestFirst(a.activityAt ?? a.at, b.activityAt ?? b.at) || tie(a, b);
    return newestFirst(a.at, b.at) || tie(a, b);
  };
}

/**
 * Priority with fresh external priorities: blocking asks stay above everything, then Important workspaces (invariant
 * 315); inside each, the ranker's score decides, then urgency. Rows without a score keep their urgency order after the
 * scored ones. Without priorities the order is urgency's, which already puts blocking asks (tier 0) first.
 */
export function byPriority(group: HomeGroupId, priorities: Map<string, Priority>) {
  const urgency = byUrgency(group), important = importantFirst(group);
  return (a: Workstream, b: Workstream): number => {
    const blockA = group === "needs" && a.tier === 0, blockB = group === "needs" && b.tier === 0;
    return Number(blockB) - Number(blockA) || important(a, b) || (priorities.size ? score(b, priorities) - score(a, priorities) : 0) || urgency(a, b);
  };
}

export function compareFor(mode: SortMode, group: HomeGroupId, priorities: Map<string, Priority> = new Map()) {
  const priority = byPriority(group, priorities);
  if (mode === "priority" || mode === "project") return compareWithin(mode, priority);
  const lead = importantFirst(group), inner = compareWithin(mode, priority);
  return (a: Workstream, b: Workstream): number => lead(a, b) || inner(a, b);
}

function compareWithin(mode: SortMode, priority: (a: Workstream, b: Workstream) => number) {
  switch (mode) {
    case "priority": return priority;
    case "recent": return (a: Workstream, b: Workstream) => newestFirst(a.activityAt ?? a.at, b.activityAt ?? b.at) || tie(a, b);
    case "oldest": return (a: Workstream, b: Workstream) => oldestFirst(a.at, b.at) || tie(a, b);
    case "name": return (a: Workstream, b: Workstream) => byName(a, b) || tie(a, b);
    case "project": return (a: Workstream, b: Workstream) => (a.project ?? "￿").localeCompare(b.project ?? "￿") || priority(a, b);
  }
}

export function sortItems(items: Workstream[], mode: SortMode, group: HomeGroupId, priorities?: Map<string, Priority>): Workstream[] {
  return [...items].sort(compareFor(mode, group, priorities));
}
