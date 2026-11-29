// Types for shared/progress-run.mjs (plain JS: scripts/build.mjs inlines it into the agent hook).
export type ProgressEvent = { v: 1; ts: string; by?: string; ws?: string; type: string; [field: string]: unknown };
export type ProgressLine = { line: number; event: ProgressEvent };
export const PROGRESS_VERSION: 1;
export const PROGRESS_EVENT_TYPES: readonly string[];
export function isProgressWorkspaceId(v: unknown): boolean;
export function parseProgressLine(raw: string): { event?: ProgressEvent; skip?: string; unknown?: string };
export class ProgressLog {
  forks: Map<string, { line: number; type: string }>;
  views: Map<string, ProgressLine[]>;
  folder: ProgressLine[];
  line: number;
  unknown: string | null;
  version: number;
  feed(lines: readonly string[]): void;
  folderRunLeftBehind(): boolean;
  view(workspaceId: string | null): ProgressLine[];
}
export function progressLines(text: string): { lines: string[]; rest: string };
export type ProgressOption = { letter: string; label: string; consequence?: string };
export type ProgressAsk = { id: string; title: string; question: string; options: ProgressOption[]; recommend: string | null; big: string | null; background: string | null; mode: "stop" | "work-around" | "keep-building"; askedBy: string | null; askedAt: string };
export type ProgressRun = {
  title: string; now: string | null; done: number; total: number;
  stuck: { id: string; text: string; ticket: string | null; since: string }[];
  asks: ProgressAsk[];
  outputs: { title: string; path?: string; url?: string; kind?: string }[];
  finished: { outcome: string; at: string } | null;
  agentId: string | null; startedAt: string; updatedAt: string;
};
export function reduceProgressRun(view: readonly ProgressLine[]): ProgressRun | null;
export function plainProgressId(id: unknown): boolean;
export function progressAnswerText(ask: { id: string; options?: readonly { letter: string }[] }, answer: { choice?: string | null; words?: string | null }): string | null;
