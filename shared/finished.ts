import { answerStatus, type Question } from "./questions";

/**
 * History lifecycle, shared by wire bounds and their readers. A closed record is terminal even when an old
 * task still points at it. A delivered answer kept as a live task's context remains available until that task ends.
 * A merged or closed PR is finished: the same rule as `settled` (`closed-prs-are-settled`); a merged PR's deploy check
 * is the completion gate's, never history's.
 */
export const finishedPr = (p: { snapshot?: { state: string } | null }): boolean => p.snapshot?.state === "MERGED" || p.snapshot?.state === "CLOSED";
/** Done, waived, or moved with its workspace to another host (`movedTo`): live there, finished here. */
export const finishedTask = (o: { status: string; movedTo?: unknown }): boolean => o.status === "done" || o.status === "waived" || !!o.movedTo;
export function finishedQuestion(q: Pick<Question, "id" | "answer" | "closed">, covers: ReadonlySet<string> = new Set()): boolean {
  if (q.closed) return true;
  if (covers.has(q.id)) return false;
  return !!answerStatus(q)?.delivered || q.answer?.delivery.state === "signed-off";
}
/** Cancelled-before-send and superseded batches need no settlement timestamp to be terminal. */
export const finishedBatch = (b: { settledAt: string | null; state: string; movedOn?: unknown }): boolean =>
  !!b.movedOn || b.state === "completed" || b.state === "cancelled" || b.state === "blocked" && !!b.settledAt;
export const finishedPrAction = (a: { state: string }): boolean => a.state !== "sending";
/** An agent that is archived or closed is history: a count, never a row (a report's local view, invariant 154). */
export const finishedAgent = (a: { status: string; archived?: boolean | null }): boolean => !!a.archived || a.status === "closed";
/** A linked item whose own status says it ended (a Linear issue done or cancelled): settled in the view's lists (invariant 271). */
export const finishedLink = (i: { statusTone?: string | null }): boolean => i.statusTone === "done" || i.statusTone === "cancelled";
