// A PR's tone: one colour language for the stack bar, rail nodes and overview bars. A leaf, so attention and
// overview-waits both read it without importing each other (invariant 357).
import type { ListPr as Pr } from "./list";

/** One colour language for the stack bar, rail nodes and overview bars. */
export type PrTone = "merged" | "approved" | "danger" | "warning" | "pending" | "draft" | "closed" | "unknown";

export function prTone(pr: Pr): PrTone {
  const s = pr.snapshot;
  if (!s?.complete) return "unknown";
  if (s.state === "MERGED") return "merged";
  if (s.state === "CLOSED") return "closed";
  if (s.conflict || s.failedChecks?.length) return "danger";
  if (s.threads?.length || s.reviewDecision === "CHANGES_REQUESTED" || s.otherFailedChecks?.length) return "warning";
  if (s.draft) return "draft";
  return s.reviewDecision === "APPROVED" ? "approved" : "pending";
}
