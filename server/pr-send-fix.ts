import type { Workspace } from "../shared/model";
import { recoveryBatch } from "../shared/follow-up";

/**
 * Send fix on the Pull requests page (invariant 397, `a-tracked-pr-sends-its-fix-from-the-page`): how many of the
 * workspace's queued repairs are about this PR, or null when none waits to send. Reads the stored workspace only: the
 * queued message (a pending repair batch, never a recovery) whose tasks target the PR's key.
 */
export function repairOf(w: Pick<Workspace, "batches">, key: string): { tasks: number } | null {
  const pending = w.batches.find(b => b.state === "pending" && !recoveryBatch(b));
  const tasks = pending?.tasks.filter(t => t.target === key).length ?? 0;
  return tasks ? { tasks } : null;
}

/** The queued message Send fix sends: the workspace's pending repair batch, as Send now and `send_repairs` pick it. */
export const pendingRepair = (w: Pick<Workspace, "batches">): string | null => w.batches.find(b => b.state === "pending" && !recoveryBatch(b))?.id ?? null;
