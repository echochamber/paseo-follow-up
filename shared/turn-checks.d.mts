// Types for shared/turn-checks.mjs (plain JS: scripts/build.mjs inlines it into the agent hook).
export type DueLine = { id: string; key: string; revision: number; dueAt: string; line: string };
export type NudgeReceipt = Record<string, { key: string; revision: number; count: number; at: string }>;
/** A tool that only reads or loads schemas: it never makes a turn "changed" (sync-only-after-a-changing-turn). */
export const READ_ONLY_TOOL: RegExp;
export function isAskInput(input: unknown): boolean;
/** The turn's tool calls, one per callId: the finished copy decides (a-turn-end-check-reads-only-its-turn). */
export function turnCalls(items: readonly unknown[] | null | undefined): unknown[];
export function pickNudges<E extends DueLine>(entries: readonly E[], receipt: NudgeReceipt, now: number): { lines: string[]; receipt: NudgeReceipt };
export type TurnEndFacts = {
  /** Who decides: the Stop hook (in the turn) or Paseo's turn-end event (a queued message). */
  trigger: "hook" | "event";
  /** The agent's role in a tracked workspace, or null outside one. */
  role: "main" | "contributor" | "recovery" | null;
  /** A root agent (launched with FOLLOW_UP_BRIEF; every tracked main is one). */
  root: boolean;
  /** The inbox and its nudge are on, and no permission prompt is showing. */
  nudgeOn: boolean;
  /** The turn changed something worth syncing. */
  changed: boolean;
  /** It called sync_workspace after the change. */
  synced: boolean;
  needsYouCalled: boolean;
  askedElsewhere: boolean;
  /** Only the outside run's file moved this turn (bookkeepingTurn): no sync reminder and no nudge. */
  bookkeeping?: boolean;
  /** The event trigger only: the developer started this turn. */
  developerTurn?: boolean | null;
  due?: readonly DueLine[];
  receipt?: NudgeReceipt;
  now: number;
  /** Invariant 280: questions the agent's card links, still open after the developer's free text this turn. */
  stillOpen?: readonly string[];
};
export type TurnEndDecision = { sync: boolean; nudge: boolean; due: string[]; receipt: NudgeReceipt | null; stillOpen: readonly string[]; any: boolean };
export function turnEndDecision(f: TurnEndFacts): TurnEndDecision;
export function dueBlock(lines: readonly string[], native: boolean): string;
export function turnEndMessage(d: TurnEndDecision, native?: boolean): string;
export function statusPaths(text: string | null | undefined): string[];
export type TurnPrint = { run: { size: number; mtimeMs: number } | null; tree: string | null };
export type TreeIo = { exists(path: string): Promise<boolean>; git(top: string): Promise<string | null>; stat(path: string): Promise<{ size: number; mtimeMs: number } | null>; hash(text: string): string; dirname(path: string): string; join(...parts: string[]): string };
export function treeFingerprint(cwd: string | null | undefined, io: TreeIo): Promise<string | null>;
export const TREE_GIT_TIMEOUT_MS: number;
export const RUN_ABSENT: { readonly size: -1; readonly mtimeMs: -1 };
export function runStat(file: string, stat: (file: string) => Promise<{ size: number; mtimeMs: number }>): Promise<{ size: number; mtimeMs: number } | null>;
export function bookkeepingTurn(before: TurnPrint | null | undefined, after: TurnPrint | null | undefined, followToolRan: boolean): boolean;
