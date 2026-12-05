import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DirectoryRows } from "./directory";
import { JsonFileStore } from "./json-file-store";
import { reportPrompt } from "./report-issue-adapter";
import type { ReportOutcome } from "./report-issue";
import { reportWorkspaceTitle, type ReportKind } from "../shared/report-send";
import { isDismissed, isOpen, type Question } from "../shared/questions";

/**
 * Report an issue's Send (follow.report-issue-send, and an agent's report_send): every report gets a workspace of its
 * own with one agent that does the work (docs/report-issue.md). 2026-12-05, the developer: the sheet offered too much
 * choice; nobody needs to pick an agent for a report.
 *
 * The workspace is what Paseo's own New workspace creates by default: a `directory` workspace on the root of the
 * project the sheet was opened in (its "local" isolation), never a new worktree or branch. Several directory
 * workspaces on one root need the host's `features.workspaceMultiplicity`; without it there's no place
 * (`reportPlace` answers null) and the sheet offers Open on GitHub instead. Follow-up follows it at once, so its agent,
 * the main agent there, can ask through the question card: the developer isn't watching that chat.
 *
 * The workspace the sheet was opened from is the report's subject (structure only, invariant 154), never its
 * recipient. When the report is filed, cancelled or fails (`end`, from report_issue), the outcome is kept in
 * `reports.json` for the developer's toast and the workspace is archived once its agent's turn ends (`turnEnded`), or
 * at the next worker start (`sweep`). A question of the report agent's the developer dismissed counts as Don't file it
 * (`questionsChanged`): cancelled once and archived from here, past Undo's window, without a turn of the agent's.
 * Those and a failed start's rollback are the only archives here (invariant 87).
 */
export type ReportSendInput = { kind: ReportKind; text: string; error?: string | null; fromWorkspaceId?: string | null; subjectId?: string | null };
export type ReportSendResult = { reportId: string; agentId: string; workspaceId: string; title: string };
type AgentCreate = { config: unknown; title?: string; prompt?: string };
type ReportPaseo = { workspaces: {
  create(o: { title?: string; source: { kind: "directory"; path: string; projectId?: string } }): Promise<{ id: string; agents: { create(o: AgentCreate): Promise<{ id: string }> } }>;
  archive(id: string): Promise<unknown>;
} };
export type ReportWorkspaceDeps = {
  /** reports.json in the plugin's data directory. */
  path: string;
  rows: () => Promise<DirectoryRows | null>;
  multiplicity: () => Promise<boolean>;
  /** The agent config a report agent starts with (the Overseer role's provider, its default model). */
  provider: () => Promise<unknown>;
  /** Follow the new workspace (engine.activate: waits for its new agent, invariant 25). */
  track: (workspaceId: string) => Promise<unknown>;
  /** The host's Paseo handle, when one is known. */
  paseo: () => Promise<ReportPaseo | null>;
  now?: () => number;
};

const STATES = ["open", "filed", "link", "cancelled", "failed"] as const;
const recordSchema = z.object({
  id: z.string(), kind: z.enum(["bug", "feature", "feedback"]), title: z.string(), workspaceId: z.string(), agentId: z.string(),
  subjectId: z.string().nullable(), state: z.enum(STATES), url: z.string().nullable().default(null), issueTitle: z.string().nullable().default(null),
  reason: z.string().nullable().default(null), startedAt: z.string(), endedAt: z.string().nullable().default(null),
  archivedAt: z.string().nullable().default(null), seenAt: z.string().nullable().default(null),
});
export type ReportRecord = z.infer<typeof recordSchema>;
const fileSchema = z.object({ reports: z.array(recordSchema) });
type ReportsFile = z.infer<typeof fileSchema>;
/** Records kept: the newest 50, none older than 30 days. */
const KEEP = 50;
const KEEP_MS = 30 * 86_400_000;
/** A dismissal counts once Undo's toast is gone (client UNDO_WINDOW_MS, 6 s), with a margin. */
export const DISMISS_GRACE_MS = 10_000;
/** An outcome toasts while unseen for up to a week. */
const SHOW_MS = 7 * 86_400_000;

const projectName = (p: DirectoryRows["projects"][number]) => p.projectCustomName || p.projectDisplayName;

/** The project a report's workspace starts in: the one `workspaceId` (where the sheet was opened) belongs to. */
export function reportPlace(rows: DirectoryRows | null, workspaceId: string | null | undefined, multiplicity: boolean): { projectId: string; title: string } | null {
  if (!multiplicity || !rows || !workspaceId) return null;
  const projectId = rows.workspaces.find(w => w.id === workspaceId)?.projectId;
  const project = projectId ? rows.projects.find(p => p.projectId === projectId) : undefined;
  return project ? { projectId: project.projectId, title: projectName(project) } : null;
}

export const agentTitleFor = (kind: ReportKind) => kind === "bug" ? "Report a Follow-up bug" : kind === "feature" ? "Follow-up feature request" : "Follow-up feedback";

export class ReportWorkspaces {
  /** reports.json (public for tests' cleanup). */
  readonly store: JsonFileStore<ReportsFile>;
  private now: () => number;
  constructor(private d: ReportWorkspaceDeps) {
    this.store = new JsonFileStore({ path: d.path, schema: fileSchema, empty: () => ({ reports: [] }) });
    this.now = d.now ?? Date.now;
  }

  /** Waits for writes in flight (stop, tests). */
  async flush(): Promise<void> { await this.store.mutate(() => undefined); }

  /** Opens the report's workspace and starts its agent; refuses up front when there's no place for it. */
  async start(input: ReportSendInput): Promise<ReportSendResult> {
    const { kind, text, error, fromWorkspaceId, subjectId } = input;
    const rows = await this.d.rows();
    const projectId = rows?.workspaces.find(w => w.id === fromWorkspaceId)?.projectId;
    const project = projectId ? rows?.projects.find(p => p.projectId === projectId) : undefined;
    if (!project) throw new Error("That workspace has no project to open a report workspace in. Use Open on GitHub instead.");
    if (!await this.d.multiplicity()) throw new Error("This Paseo can't start another workspace in the same project folder. Use Open on GitHub instead.");
    const paseo = await this.d.paseo();
    if (!paseo) throw new Error("Paseo isn't reachable right now. Try again in a moment.");
    const title = reportWorkspaceTitle(kind, text, error);
    const config = await this.d.provider();
    const workspace = await paseo.workspaces.create({ title, source: { kind: "directory", path: project.projectRootPath, projectId: project.projectId } });
    // An agent that can't start (a disabled provider) or a workspace Follow-up can't follow would leave an empty
    // workspace behind, and each retry another: archive it again and show the error, so the sheet keeps the text.
    const undo = async (e: unknown): Promise<never> => { await paseo.workspaces.archive(workspace.id).catch(() => undefined); throw e; };
    const agent = await workspace.agents.create({ config, title: agentTitleFor(kind), prompt: reportPrompt(kind, text, error, subjectId ?? null, { session: true }) }).catch(undo);
    await this.d.track(workspace.id).catch(undo);
    const id = randomUUID();
    const at = new Date(this.now()).toISOString();
    await this.store.mutate(f => {
      f.reports = [...f.reports.filter(r => this.now() - Date.parse(r.startedAt) < KEEP_MS).slice(-(KEEP - 1)),
        { id, kind, title, workspaceId: workspace.id, agentId: agent.id, subjectId: subjectId ?? null, state: "open", url: null, issueTitle: null, reason: null, startedAt: at, endedAt: null, archivedAt: null, seenAt: null }];
    });
    return { reportId: id, agentId: agent.id, workspaceId: workspace.id, title };
  }

  private async open(agentId: string) { return (await this.store.read()).reports.find(r => r.agentId === agentId && r.state === "open") ?? null; }

  /** report_issue's session hook: the agent of an open report asks through the question card. */
  async sessionOf(agentId: string): Promise<{ askTool: string } | null> {
    return await this.open(agentId) ? { askTool: "follow_ask_question" } : null;
  }

  /** report_issue's end hook: keeps the outcome; the workspace is archived when the agent's turn ends. */
  async end(agentId: string, outcome: ReportOutcome): Promise<void> {
    const at = new Date(this.now()).toISOString();
    await this.store.mutate(f => {
      const r = f.reports.find(x => x.agentId === agentId && x.state === "open");
      if (!r) return;
      r.state = outcome.state; r.endedAt = at;
      if ("url" in outcome) { r.url = outcome.url; r.issueTitle = outcome.title || null; }
      if (outcome.state === "failed") r.reason = outcome.reason;
    });
  }

  /** The agent's turn ended: an ended report's workspace is archived now, once. */
  async turnEnded(agentId: string): Promise<void> {
    const r = (await this.store.read()).reports.find(x => x.agentId === agentId && x.state !== "open" && !x.archivedAt);
    if (r) await this.archive(r.id, r.workspaceId);
  }

  /**
   * The store changed (store.onChanged): an open report whose agent's question the developer dismissed, with none of
   * its questions open again, is "Don't file it": cancelled and archived now; the agent is waiting on that question, so
   * it needs no turn to hear it. Inside Undo's window it looks again once the window has passed.
   */
  async questionsChanged(workspaces: readonly { id: string; questions?: readonly Pick<Question, "askedBy" | "answer" | "closed">[] }[]): Promise<void> {
    const open = (await this.store.read()).reports.filter(r => r.state === "open");
    for (const r of open) {
      const mine = workspaces.find(w => w.id === r.workspaceId)?.questions?.filter(q => q.askedBy === r.agentId) ?? [];
      if (!mine.length || mine.some(isOpen)) continue;
      // Only the latest closed question speaks: a dismissed one the developer answered after doesn't cancel.
      const latest = mine.filter(q => q.closed).sort((a, b) => Date.parse(a.closed!.at) - Date.parse(b.closed!.at)).at(-1);
      if (!latest || !isDismissed(latest)) continue;
      const wait = Date.parse(latest.closed!.at) + DISMISS_GRACE_MS - this.now();
      if (wait > 0) { this.later?.(wait); continue; }
      await this.end(r.agentId, { state: "cancelled" });
      await this.turnEnded(r.agentId);
    }
  }
  /** Set by the worker: look at the questions again after `ms` (a dismissal still inside Undo's window). */
  later: ((ms: number) => void) | null = null;

  /** At worker start: archives what a stop between an end and its turn end left. */
  async sweep(): Promise<void> {
    for (const r of (await this.store.read()).reports) if (r.state !== "open" && !r.archivedAt) await this.archive(r.id, r.workspaceId);
  }

  private async archive(id: string, workspaceId: string) {
    const paseo = await this.d.paseo();
    if (!paseo) return;
    // Marked first, so two turn ends never archive twice; a failed archive is logged and left for the developer.
    await this.store.mutate(f => { const r = f.reports.find(x => x.id === id); if (r) r.archivedAt = new Date(this.now()).toISOString(); });
    await paseo.workspaces.archive(workspaceId).catch((e: unknown) => console.warn(`[follow-up] report workspace archive failed: ${e instanceof Error ? e.message : String(e)}`));
  }

  /** Outcomes the developer hasn't been shown yet (the sheet's toast), oldest first. */
  async outcomes(): Promise<ReportRecord[]> {
    return (await this.store.read()).reports.filter(r => r.state !== "open" && !r.seenAt && r.endedAt && this.now() - Date.parse(r.endedAt) < SHOW_MS);
  }
  /** Reports still being worked on, for the sheet to know whether to look again. */
  async openCount(): Promise<number> { return (await this.store.read()).reports.filter(r => r.state === "open").length; }

  async seen(ids: readonly string[]): Promise<void> {
    const at = new Date(this.now()).toISOString();
    await this.store.mutate(f => { for (const r of f.reports) if (ids.includes(r.id) && !r.seenAt) r.seenAt = at; });
  }
}
