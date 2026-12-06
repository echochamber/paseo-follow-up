import { GROUP_TITLE, type HomeModel, type Workstream } from "./home";

/**
 * Follow-up's word for each workspace, published as Paseo workspace metadata (Paseo 0.19, `entityMetadata`) so any
 * other surface can show the same word Follow-up's sidebar shows for that workspace (docs/workspace-state.md). A public,
 * generic output: Follow-up never names who reads it.
 *
 * Key `follow-up.state` = `{ v: 1, label, tone }`. A workspace with nothing to say (quiet, untracked, only working)
 * carries no key. `label` is the sidebar row's own word ("Permission", "Merge") or its group's ("Sending", "Waiting on
 * others"), 1 to 40 characters; `tone` is the colour the sidebar paints it with.
 */
export const WORKSPACE_STATE_KEY = "follow-up.state";
export const WORKSPACE_STATE_VERSION = 1;
export const WORKSPACE_STATE_TONES = ["attention", "danger", "success", "accent", "muted"] as const;
export type WorkspaceStateTone = typeof WORKSPACE_STATE_TONES[number];
export type WorkspaceState = { v: 1; label: string; tone: WorkspaceStateTone };
export const LABEL_MAX = 40;

/**
 * The presence marker: while Follow-up's client bundle is loaded, `globalThis[Symbol.for(WORKSPACE_STATE_PRESENCE)]`
 * is `{ v: 1 }`. A reader shows `follow-up.state` only while it's there, so a key left behind by a disabled or
 * uninstalled Follow-up never shows.
 */
export const WORKSPACE_STATE_PRESENCE = "paseo.follow-up.state";

const TONE: Record<Workstream["tone"], WorkspaceStateTone> = { warning: "attention", danger: "danger", accent: "accent", merged: "success", muted: "muted", running: "accent", success: "success" };

const clip = (label: string) => label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;
const state = (label: string, tone: WorkspaceStateTone): WorkspaceState => ({ v: WORKSPACE_STATE_VERSION, label: clip(label), tone });

/**
 * One sidebar row's word, or null when the row has nothing to say. Working rows publish nothing: Paseo's own status
 * ring already shows a running agent, and a turn's start and end would otherwise rewrite the key every turn.
 */
export function rowState(s: Pick<Workstream, "group" | "word" | "tone" | "readyToArchive">): WorkspaceState | null {
  switch (s.group) {
    case "needs": return state(s.word ?? GROUP_TITLE.needs, TONE[s.tone]);
    // An update (a turn that ended, a merge, an answer): news, muted, never the attention tone (invariant 281).
    case "updates": return state(s.word ?? GROUP_TITLE.updates, "muted");
    // Older: an ask the developer let sit, demoted (the sidebar paints it at 60 %): the word, muted.
    case "older": return state(s.word ?? GROUP_TITLE.older, "muted");
    case "sending": return state(GROUP_TITLE.sending, "accent");
    case "waiting": return state(GROUP_TITLE.waiting, "muted");
    case "later": return state(GROUP_TITLE.later, "muted");
    case "quiet": return s.readyToArchive ? state("Done", "success") : null;
    case "running": return null;
  }
}

/**
 * Every workspace's state from the Home model the sidebar draws: the first row of each workspace in group order (the
 * row that speaks for it: Needs you before Working, invariant 240). Workspaces with nothing to say are left out.
 */
export function workspaceStates(model: Pick<HomeModel, "groups">): Map<string, WorkspaceState> {
  const out = new Map<string, WorkspaceState>();
  const seen = new Set<string>();
  for (const g of model.groups) for (const s of g.items) {
    if (!s.workspaceId || seen.has(s.workspaceId)) continue;
    seen.add(s.workspaceId);
    const v = rowState(s);
    if (v) out.set(s.workspaceId, v);
  }
  return out;
}

/** A metadata value as a state, or null when it isn't one (absent, an older or newer shape, junk). */
export function parseWorkspaceState(value: unknown): WorkspaceState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.v !== WORKSPACE_STATE_VERSION || typeof v.label !== "string" || !v.label || v.label.length > LABEL_MAX) return null;
  if (!(WORKSPACE_STATE_TONES as readonly unknown[]).includes(v.tone)) return null;
  return { v: 1, label: v.label, tone: v.tone as WorkspaceStateTone };
}

export const sameState = (a: WorkspaceState | null | undefined, b: WorkspaceState | null | undefined): boolean =>
  !a || !b ? !a && !b : a.label === b.label && a.tone === b.tone && a.v === b.v;
