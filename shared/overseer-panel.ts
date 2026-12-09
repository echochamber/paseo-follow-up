// The Overseer panel (docs/morning-brief.md#the-overseer-panel, invariants 338 and 339): one component for Home's
// detail pane, Follow-up's screen from the sidebar (full width) and phones. Pure: what the panel's What's moving lists,
// and when the message and the conversation sit side by side.
//
// the-panel-says-each-thing-once: What's moving never lists a Needs-you row (Needs you is the list beside it, and the
// message's Catch up covers it), nor a workspace Your main tasks or an action item already names.
import type { HomeModel, Workstream } from "./home";
import type { ActionItem, MainTask } from "./daily-message";

/** Running workspaces shown; the rest are a count. */
export const MOVING_MAX = 5;
/** Workspaces finished since this morning shown. */
export const FINISHED_MAX = 3;
/** A pane at least this wide puts the message and the conversation side by side. */
export const PANEL_SIDE_MIN = 1100;

export type MovingLine = { key: string; title: string; line: string; icon: string; tone: "running" | "success" };
export type Moving = { running: MovingLine[]; finished: MovingLine[]; more: number };

const wsOf = (s: Pick<Workstream, "workspaceId" | "key">) => s.workspaceId ?? s.key;

/** Midnight of `now`'s day in `timeZone`, as epoch ms. */
function dayStart(now: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(now));
  const n = (t: string) => Number(parts.find(p => p.type === t)?.value ?? 0) % 24;
  return now - ((n("hour") * 60 + Number(parts.find(p => p.type === "minute")?.value ?? 0)) * 60 + Number(parts.find(p => p.type === "second")?.value ?? 0)) * 1000 - (now % 1000);
}

const clock = (iso: string, timeZone: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });

/**
 * What's moving: workspaces running now with what they're on (the now-line, else the row's line), then those finished
 * since this morning, newest first. Never a Needs-you workspace, never one the message already names.
 */
export function whatsMoving(input: { model: HomeModel; tasks: readonly MainTask[]; actions: readonly ActionItem[] | null; now: number; timeZone: string }): Moving {
  const { model } = input;
  const rows = model.groups.flatMap(g => g.items);
  const taken = new Set<string>();
  for (const s of rows) if (s.group === "needs") taken.add(wsOf(s));
  const named = new Set<string>([
    ...input.tasks.flatMap(t => t.open.kind === "row" ? [t.open.key] : []),
    ...(input.actions ?? []).flatMap(a => a.workspace ? [a.workspace.key] : []),
  ]);
  // A row key (`agent:<id>`, `ws:<id>`) names its workspace; `ws:<id>` names it even when Home keys that workspace's row by agent.
  for (const key of named) { const s = model.byKey.get(key); taken.add(s ? wsOf(s) : key.startsWith("ws:") ? key.slice(3) : key); }
  const running: MovingLine[] = [];
  let more = 0;
  for (const s of rows) {
    if (s.group !== "running" || taken.has(wsOf(s))) continue;
    taken.add(wsOf(s));
    if (running.length >= MOVING_MAX) { more++; continue; }
    const lead = s.lead ? [s.lead.text, s.lead.position].filter(Boolean).join(" · ") : null;
    running.push({ key: s.key, title: s.title, line: lead || s.line, icon: s.icon, tone: "running" });
  }
  const since = dayStart(input.now, input.timeZone);
  const finished = rows
    .filter(s => s.group === "quiet" && s.tone === "success" && !!s.at && Date.parse(s.at) >= since && Date.parse(s.at) <= input.now && !taken.has(wsOf(s)))
    .sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!))
    .filter(s => { if (taken.has(wsOf(s))) return false; taken.add(wsOf(s)); return true; })
    .slice(0, FINISHED_MAX)
    .map(s => ({ key: s.key, title: s.title, line: `Finished ${clock(s.at!, input.timeZone)}${s.line && s.line !== "Done" ? ` · ${s.line.replace(/^Done · /, "")}` : ""}`, icon: "CircleCheck", tone: "success" as const }));
  return { running, finished, more };
}

/** Side by side on a wide desktop pane; stacked (message first, reply box pinned) on narrow panes and phones. */
export const panelLayout = (width: number, compact: boolean): "side" | "stacked" => !compact && width >= PANEL_SIDE_MIN ? "side" : "stacked";
