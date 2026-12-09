/**
 * The turn-end checks, decided once for every provider (one-turn-end-decision): the sync reminder after a turn that
 * changed something, the needs_you nudge, and the due tasks. Two triggers run this one function: Claude Code's and
 * Codex's Stop hook (server/agent-hook.mjs, in the turn, free), and Paseo's turn-end event for every other provider
 * (server/turn-end.ts, one queued message). They differ only in what each can see, passed in as facts.
 *
 * Plain JS that imports only ./agent-text.mjs, so scripts/build.mjs can inline it into the hook (types:
 * turn-checks.d.mts). Internal helpers carry a `tc` prefix so the inlined copy can't collide with the file it lands in.
 */
import { dueHeader, named, nudgeReason, stillOpenLine, stopReason, syncBookkeeping, syncCall, turnEndPrefix } from "./agent-text.mjs";

const tcRecord = v => typeof v === "object" && v !== null && !Array.isArray(v);
const tcAsks = v => tcRecord(v) && typeof v.question === "string" && v.question.trim().length > 0 && Array.isArray(v.options) && v.options.length > 0;
/**
 * Another tool's ask to the developer (other-ask-tool-counts-as-asked): a question with choices, `{question, options[]}`
 * or `{questions: [{question, options[]}, …]}`, told by shape, never by tool name. A bare `question` with no choices is
 * a lookup (a docs or code search), not an ask.
 */
/**
 * A tool that only reads or loads tool schemas: calling it changes nothing, so it doesn't make a turn "changed"
 * (sync-only-after-a-changing-turn). A closed list: any other tool, Codex's code-mode exec included, counts as a change.
 */
export const READ_ONLY_TOOL = /^(ToolSearch|Read|Grep|Glob|LS|WebFetch|WebSearch|view_image)$/;
export function isAskInput(input) {
  if (tcAsks(input)) return true;
  return tcRecord(input) && Array.isArray(input.questions) && input.questions.length > 0 && input.questions.every(tcAsks);
}

const tcSettled = s => s === "completed" || s === "failed" || s === "canceled";
/**
 * The turn's tool calls, one per call (a-turn-end-check-reads-only-its-turn): a timeline can carry the same call twice,
 * an unfinished copy read mid-turn and its finished copy, under one `callId`. The finished copy decides (else the
 * later one), so an ask that finished is never also counted as an unfinished call that changed something. Items
 * without a `callId` are their own call.
 */
export function turnCalls(items) {
  const calls = [];
  const at = new Map();
  for (const i of items ?? []) {
    if (!tcRecord(i) || i.type !== "tool_call") continue;
    const id = typeof i.callId === "string" && i.callId ? i.callId : null;
    const seen = id === null ? undefined : at.get(id);
    if (seen === undefined) { if (id !== null) at.set(id, calls.length); calls.push(i); continue; }
    if (!tcSettled(calls[seen].status) || tcSettled(i.status)) calls[seen] = i;
  }
  return calls;
}

/**
 * The due tasks to name at this turn end (due-by-fact): due entries whose time passed, not yet named twice for this
 * fact and revision and not within a day, oldest first, at most 3; and the receipt counting them.
 */
export function pickNudges(entries, receipt, now) {
  const next = { ...receipt };
  const lines = [];
  for (const e of [...entries].sort((x, y) => String(x.dueAt).localeCompare(String(y.dueAt)))) {
    if (lines.length >= 3 || Date.parse(e.dueAt) > now) continue;
    const r = receipt[e.id];
    const same = r && r.key === e.key && r.revision === e.revision;
    if (same && (r.count >= 2 || now - Date.parse(r.at) < 86_400_000)) continue;
    next[e.id] = { key: e.key, revision: e.revision, count: same ? r.count + 1 : 1, at: new Date(now).toISOString() };
    lines.push(e.line);
  }
  return { lines, receipt: next };
}

/**
 * What a turn end says, from facts either trigger can give. Pure.
 * - sync: a tracked agent (main or contributor) whose turn changed something it didn't sync_workspace after.
 * - nudge: a root agent that isn't a contributor (a tracked main, or a root agent outside any tracked workspace), with
 *   the inbox and its nudge on and no permission prompt showing, that didn't call needs_you this turn and didn't ask
 *   the developer through another tool. The same for every provider: the provider never decides it. The event trigger
 *   costs the agent a whole turn, so there it also needs a turn the developer started (`developerTurn`).
 * - due: the tracked agent's due tasks (pickNudges).
 * - stillOpen: questions the agent's card links that are still open after the developer wrote free text this turn
 *   (invariant 280); only for the agent that owns the card (a main or root agent), and the line names them.
 */
/**
 * The paths `git status --porcelain=v2 --branch` names (changed, renamed, unmerged, untracked), so a fingerprint can
 * add each one's size and mtime: the status alone doesn't change when an already-changed file changes again.
 */
export function statusPaths(text) {
  const paths = [];
  for (const line of String(text ?? "").split("\n")) {
    const skip = line.startsWith("1 ") ? 8 : line.startsWith("2 ") ? 9 : line.startsWith("u ") ? 10 : line.startsWith("? ") ? 1 : -1;
    if (skip < 0) continue;
    const parts = line.split(" ");
    paths.push(parts.slice(skip).join(" ").split("\t")[0]);
  }
  return paths.slice(0, 200);
}
/**
 * The working tree's fingerprint for a bookkeeping turn: git status with the branch line (a commit or push changes it),
 * plus each changed path's size and mtime. One implementation for the hook and the worker, which pass their own IO
 * (`exists`, `git` running `git status --porcelain=v2 --branch` in a directory, `stat`, `hash`, `dirname`, `join`).
 * Null without a checkout or git.
 */
export async function treeFingerprint(cwd, io) {
  if (typeof cwd !== "string" || !cwd) return null;
  let top = cwd;
  for (;;) { if (await io.exists(io.join(top, ".git"))) break; const up = io.dirname(top); if (up === top) return null; top = up; }
  const out = await io.git(top);
  if (typeof out !== "string") return null;
  const parts = [out];
  for (const p of statusPaths(out)) { const s = await io.stat(io.join(top, p)); parts.push(`${p} ${s?.size ?? "-"} ${s?.mtimeMs ?? "-"}`); }
  return io.hash(parts.join("\n"));
}
/**
 * a-bookkeeping-turn-asks-nothing: a turn that moved only the outside run's file (its ticket moves, activity,
 * deliverables, finish) changed nothing Follow-up follows. Told by the run file moving while the working tree's
 * fingerprint (status, branch, each changed path's size and mtime) stayed the same and no Follow-up tool ran; never by
 * tool names. A run file that didn't exist at the turn's start reads as RUN_ABSENT (runStat), so the turn that starts
 * the run counts too; facts that couldn't be read (a stat error other than absence, git unavailable) never do.
 */
export const RUN_ABSENT = Object.freeze({ size: -1, mtimeMs: -1 });
/**
 * The tree print's git budget. A timeout or a git error is a fact unknown (tree null), so the turn is judged as it would
 * be without a run (the usual reminder), never as bookkeeping. Run with GIT_OPTIONAL_LOCKS=0: it never takes the index lock
 * in the developer's repo (git status's opportunistic index refresh), so it can't collide with the agent's own git.
 */
export const TREE_GIT_TIMEOUT_MS = 1000;
/** The run file's size and mtime; RUN_ABSENT when it doesn't exist; null when it couldn't be read. */
export async function runStat(file, stat) {
  try { const s = await stat(file); return { size: s.size, mtimeMs: s.mtimeMs }; }
  catch (error) { return error?.code === "ENOENT" ? RUN_ABSENT : null; }
}
export function bookkeepingTurn(before, after, followToolRan) {
  if (followToolRan || !before?.run || !after?.run || !before.tree || before.tree !== after.tree) return false;
  return before.run.size !== after.run.size || before.run.mtimeMs !== after.run.mtimeMs;
}
export function turnEndDecision(f) {
  const tracked = f.role === "main" || f.role === "contributor";
  const sync = tracked && f.changed && !f.synced && !f.needsYouCalled && !f.bookkeeping;
  const nudge = f.role !== "contributor" && f.role !== "recovery" && f.root && f.nudgeOn && !f.needsYouCalled && !f.askedElsewhere && !f.bookkeeping
    && (f.trigger === "hook" || f.developerTurn === true);
  const picked = tracked && f.due?.length ? pickNudges(f.due, f.receipt ?? {}, f.now) : { lines: [], receipt: null };
  const stillOpen = f.role !== "contributor" && f.role !== "recovery" && (f.role === "main" || f.root) && Array.isArray(f.stillOpen) ? f.stillOpen : [];
  return { sync, nudge, due: picked.lines, receipt: picked.lines.length ? picked.receipt : null, stillOpen, any: sync || nudge || picked.lines.length > 0 || stillOpen.length > 0 };
}

/** The due tasks' block, named for the agent's tools. */
export const dueBlock = (lines, native) => named(dueHeader, native) + "\n" + lines.map(l => `- ${l}`).join("\n");

/** The turn-end message a provider without the hook gets (server/turn-end.ts): one message, its first line the prefix. */
export function turnEndMessage(d, native = true) {
  const parts = [
    d.due.length ? dueBlock(d.due, native) : null,
    d.sync ? `${stopReason} ${syncBookkeeping} ${named(syncCall, native)}` : null,
    d.nudge ? named(nudgeReason, native) : null,
    d.stillOpen?.length ? named(stillOpenLine(d.stillOpen), native) : null,
  ].filter(Boolean);
  return `${turnEndPrefix} your turn ended with this still open. Handle it, then stop without repeating your reply.\n\n${parts.join("\n\n")}`;
}
