import { groupLines, type HomeGroup, type HomeModel, type Workstream } from "./home";

/**
 * Focus (docs/needs-you.md#focus): Display's Project and Labels filter, named and carried to every count. It lives in
 * `home_view.projects` and `home_view.labels` (host-scoped, so a focus set at the desk also focuses the phone), and
 * `set_display` sets, changes and ends it. There is no other focus setting and no other test: `focusKeeps` is the one
 * rule, read by Home's arrangement, the agent tools and any path that sends the developer a notification
 * (focus-is-one-test, invariant 314).
 */
export type FocusView = { projects: readonly string[]; labels: readonly string[] };
/** What the test reads about a workspace: its project's display name and Paseo's labels. */
export type FocusTarget = { project?: string | null; labels?: readonly string[] | null };

/** A focus is on: a project or a label is picked. */
export const focusOn = (v: FocusView): boolean => v.projects.length > 0 || v.labels.length > 0;

/**
 * The focus test: does this workspace's work belong to the focus? With Focus off everything does. Picked projects and
 * picked labels combine: a row must be in one of the projects (when any is picked) and carry one of the labels (when
 * any is picked), so "app" with the label "billing" keeps app's billing work. A notification path calls this with the
 * row's workspace and the saved `home_view`, and sends only when it returns true.
 */
export function focusKeeps(view: FocusView, target: FocusTarget | null | undefined): boolean {
  if (!focusOn(view)) return true;
  const project = target?.project ?? null, labels = target?.labels ?? [];
  return (!view.projects.length || (!!project && view.projects.includes(project)))
    && (!view.labels.length || labels.some(l => view.labels.includes(l)));
}

/** The focus in words: "app", "app, web", "app · billing". */
export const focusName = (v: FocusView): string => [v.projects.join(", "), v.labels.join(", ")].filter(Boolean).join(" · ");

/** The same view with the focus ended (End, Display → Focus → Off). Only the focus's fields change. */
export const unfocused = <V extends FocusView>(v: V): V => ({ ...v, projects: [], labels: [] });

/** What agent tools report: the picked projects and labels, or null with Focus off. */
export const focusOf = (v: FocusView): { projects: string[]; labels: string[]; name: string } | null =>
  focusOn(v) ? { projects: [...v.projects], labels: [...v.labels], name: focusName(v) } : null;

/** "2 need you elsewhere": the focus line's count of Needs-you rows the focus hides. */
export const elsewhereText = (n: number): string => `${n} need${n === 1 ? "s" : ""} you elsewhere`;

/**
 * The words on the one line above Home's and the sidebar view's lists while the list is narrowed. Each narrowing
 * names itself as one part: the focus first ("Focus: app"), then this surface's Active window (`activeLine`, "Active in
 * the last week · 19 hidden"). One line keeps one count (`elsewhereText`, Needs you the focus hid; Active never hides
 * Needs you) and one action.
 */
export function narrowParts(v: FocusView, active: string | null = null): string[] {
  return [focusOn(v) ? `Focus: ${focusName(v)}` : null, active].filter((p): p is string => !!p);
}

/** Catch up's last screen under a focus: what it dealt and how many still wait outside it. */
export function catchUpFocusLine(v: FocusView, outside: number): string | null {
  if (!focusOn(v)) return null;
  return `Focus: ${focusName(v)}.${outside ? ` ${outside} more need${outside === 1 ? "s" : ""} you elsewhere, after the focus.` : ""}`;
}

/**
 * Home's model as the focus sees it: each status group holds only the rows the arrangement kept (`byGroup`), and
 * Needs you's and Working's counts follow. The brief pane's headline, "Sign off & next" and Catch up read this, so
 * none of them leads with a row the list hides. With Focus off it is the model itself.
 */
export function focusedModel<M extends Pick<HomeModel, "groups" | "needs" | "running">>(model: M, byGroup: readonly HomeGroup[], view: FocusView): M {
  if (!focusOn(view)) return model;
  const items = byGroup.flatMap(g => g.items);
  const needs = byGroup.find(g => g.id === "needs")?.items ?? [];
  return { ...model, groups: [...byGroup], needs: groupLines(needs), running: new Set(items.filter(s => s.running || s.group === "running").map(s => s.workspaceId ?? s.key)).size };
}

/** Workspaces the focus keeps, by their Paseo facts (Done while you were away, the server's tools). */
export function focusWorkspaces<W extends { id: string }>(workspaces: readonly W[], view: FocusView, facts: (id: string) => FocusTarget | null | undefined): W[] {
  return focusOn(view) ? workspaces.filter(w => focusKeeps(view, facts(w.id))) : [...workspaces];
}

/** Needs-you rows outside the focus, counted the way Home counts Needs you (a backlog folds to one line). */
export const outsideLines = (hidden: readonly Pick<Workstream, "backlog">[]): number => groupLines(hidden);
