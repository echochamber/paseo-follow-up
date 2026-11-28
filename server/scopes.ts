import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { State, Workspace } from "../shared/model";
import type { AgentWorkflow, PrWorkflow } from "../shared/pr-workflow";
import { dueByAgent, type DueEntry } from "../shared/task-due";
import { askAgent, runOpen } from "../shared/outside-run";

export type Role = "main" | "contributor" | "recovery";
/**
 * Which agents Follow-up tracks and in what role, for the MCP bridge and the agent hook (1.3.0-beta.4). Every
 * agent runs both; they used to parse the whole state.json (5.3 MB on the VM) every 2 seconds and on every tool
 * call. This file is a few KB and rewritten only when a role changes.
 */
/** `demoted` (1.4.0-beta.22): the newest time this contributor lost the main role, so its hook can say so on its next turn. */
/**
 * `due` (due-by-fact): the agent's tasks with a due time, oldest first, at most 5, each with its nudge line. The hook
 * nudges the ones whose time has passed at the agent's turn end; a future re-check date waits in the list, so a date
 * passing needs no rewrite.
 */
/**
 * `run` (docs/outside-runs.md): the workspace's outside run, for the hook's agent line and turn end. `file` is the run
 * file a turn stats (a bookkeeping turn moves it and nothing else); `open` while the run is open; `asks` the owner's
 * ids of this agent's open asks (each counts as asked at every turn end); `sameIds` the ids open in both Follow-up and
 * the run, which the line names.
 */
export type RunEntry = { plugin: string; open: boolean; asks: string[]; sameIds: string[] };
type Entry = { role: Role; workspaceId: string; workflow?: AgentWorkflow; demoted?: { to: string; at: string; reason: string | null; by: string }; due?: DueEntry[]; run?: RunEntry; runFile?: string };
/**
 * `workflow` (1.4.0-beta.14) is the workspace's PR workflow and review-fix command, so the hook and bridge give
 * GitHub-only workspaces GitHub instructions. Absent: Graphite with /fix-pr, as every earlier version said.
 */
export function scopes(state: State, workflow?: (w: Workspace) => AgentWorkflow, now = Date.now(), runFile?: (w: Workspace) => string | null): Record<string, Entry> {
  const agents: Record<string, Entry> = {};
  for (const w of state.workspaces) {
    if (!w.enable_tracking || w.archived) continue;
    const flow = workflow ? { workflow: workflow(w) } : {};
    for (const id of w.contributorAgentIds ?? []) {
      const lost = w.mainHistory?.findLast(c => c.from === id);
      agents[id] ??= { role: "contributor", workspaceId: w.id, ...flow, ...(lost ? { demoted: { to: lost.to, at: lost.at, reason: lost.reason, by: lost.by } } : {}) };
    }
    for (const b of w.batches) if (b.recipientAgentId && !b.settledAt && ["sending", "sent", "blocked", "uncertain"].includes(b.state) && b.tasks.every(t => t.kind === "inventory")) agents[b.recipientAgentId] = { role: "recovery", workspaceId: w.id, ...flow };
    agents[w.mainAgentId] = { role: "main", workspaceId: w.id, ...flow };
    for (const [id, due] of Object.entries(dueByAgent(w, now))) { const e = agents[id]; if (e && e.workspaceId === w.id && e.role !== "recovery") e.due = due; }
    // Where the workspace's run file is (or would be, before a run starts), so a turn that starts the run is
    // bookkeeping too (a-bookkeeping-turn-asks-nothing); null while the switch is off or the format is unknown.
    const file = runFile?.(w) ?? null;
    const run = w.outsideRun;
    if (!file && !run) continue;
    const open = run ? runOpen(run) : false;
    const followUp = run && open ? new Set((w.questions ?? []).filter(q => !q.answer && !q.closed).map(q => q.id)) : null;
    const sameIds = run && followUp ? run.asks.map(a => a.id).filter(id => followUp.has(id)) : [];
    for (const id of [w.mainAgentId, ...(w.contributorAgentIds ?? [])]) {
      const e = agents[id];
      if (!e || e.workspaceId !== w.id || e.role === "recovery") continue;
      if (file) e.runFile = file;
      if (run) e.run = { plugin: run.plugin, open, asks: open ? run.asks.filter(a => askAgent(a, w.mainAgentId) === id).map(a => a.id) : [], sameIds };
    }
  }
  return agents;
}
/** One word for the action tools' descriptions: every known repository's workflow, or "mixed". */
export function workflowSummary(modes: Iterable<PrWorkflow>): PrWorkflow | "mixed" | null {
  const set = new Set(modes);
  return set.size === 0 ? null : set.size === 1 ? [...set][0] : "mixed";
}
/** Writes scopes.json when it differs from the last write. */
export function scopeWriter(directory: string, workflow?: { agent(w: Workspace): AgentWorkflow; summary(state: State): PrWorkflow | "mixed" | null; runFile?(w: Workspace): string | null }) {
  let last: string | null = null;
  return async (state: State): Promise<void> => {
    const text = JSON.stringify(workflow ? { version: 1, agents: scopes(state, w => workflow.agent(w), Date.now(), workflow.runFile ? w => workflow.runFile!(w) : undefined), workflows: workflow.summary(state) } : { version: 1, agents: scopes(state) });
    if (text === last) return;
    if (last === null && await readFile(join(directory, "scopes.json"), "utf8").catch(() => null) === text) { last = text; return; }
    const temporary = join(directory, `scopes.${randomUUID()}.tmp`);
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, join(directory, "scopes.json"));
    last = text;
  };
}
