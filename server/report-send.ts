import { dirname } from "node:path";
import type { DirectoryRows } from "./directory";
import { JsonFileStore } from "./json-file-store";
import { reportPrompt } from "./report-issue-adapter";
import { ReportSessions, agentTitleFor as kitAgentTitleFor, reportsFileSchema, type ReportPaseo, type ReportsFile } from "./report-issue/session";
import type { ReportKind } from "./report-issue/render";
import { isDismissed, isOpen, type Question } from "../shared/questions";
import { reportWorkspaceTitle } from "../shared/report-send";

export { DISMISS_GRACE_MS, type ReportRecord, type ReportSendInput, type ReportSendResult } from "./report-issue/session";

/**
 * Report an issue's Send (follow.report-issue-send, and an agent's report_send): every report gets a workspace of its
 * own with one agent that does the work (docs/report-issue.md). 2026-12-05, the developer: the sheet offered too much
 * choice; nobody needs to pick an agent for a report.
 *
 * The work is the kit's `ReportSessions` (server/report-issue/session.ts, vendored from paseo-plugin-kit): this file
 * is Follow-up's adapter. It finds the project from the directory, keeps the records in Follow-up's own JSON store
 * (`reports.json` in the plugin's data directory, a-mutation-copies-only-what-it-changes), starts the agent with
 * Follow-up's prompt, and reads its questions for Don't file it.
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

const projectName = (p: DirectoryRows["projects"][number]) => p.projectCustomName || p.projectDisplayName;

/** The project a report's workspace starts in: the one `workspaceId` (where the sheet was opened) belongs to. */
export function reportPlace(rows: DirectoryRows | null, workspaceId: string | null | undefined, multiplicity: boolean): { projectId: string; title: string } | null {
  if (!multiplicity || !rows || !workspaceId) return null;
  const projectId = rows.workspaces.find(w => w.id === workspaceId)?.projectId;
  const project = projectId ? rows.projects.find(p => p.projectId === projectId) : undefined;
  return project ? { projectId: project.projectId, title: projectName(project) } : null;
}

export const agentTitleFor = (kind: ReportKind) => kitAgentTitleFor("Follow-up", kind);

/** Follow-up's question fields the report session reads. */
type ReportQuestionOf = Pick<Question, "askedBy" | "answer" | "closed">;

export class ReportWorkspaces extends ReportSessions<ReportQuestionOf> {
  constructor(d: ReportWorkspaceDeps) {
    super({
      name: "Follow-up", dataDir: dirname(d.path), askTool: "follow_ask_question", title: reportWorkspaceTitle,
      store: new JsonFileStore<ReportsFile>({ path: d.path, schema: reportsFileSchema, empty: () => ({ reports: [] }) }),
      prompt: (kind, text, error, subjectId) => reportPrompt(kind, text, error, subjectId, { session: true }),
      project: async workspaceId => {
        const rows = await d.rows();
        const projectId = rows?.workspaces.find(w => w.id === workspaceId)?.projectId;
        const project = projectId ? rows?.projects.find(p => p.projectId === projectId) : undefined;
        return project ? { projectId: project.projectId, path: project.projectRootPath } : null;
      },
      question: q => ({ askedBy: q.askedBy ?? null, open: isOpen(q), dismissed: isDismissed(q), closedAt: q.closed?.at ?? null }),
      multiplicity: d.multiplicity, provider: d.provider, track: d.track, paseo: d.paseo, now: d.now,
    });
  }
}
