/**
 * The one PR the PR detail draws (client/pr-detail.tsx, invariant 377 `one-pr-detail`): the Pull requests page's pane
 * and the workspace view's PR sheet draw the same description, conversation and files from the same read
 * (`follow.pr-detail`, invariants 328, 329 and 331). This is what that detail needs to know about the PR, from either
 * side's own model. Pure.
 */
import { editLink, type InboxPr } from "./pr-inbox";
import type { Pr } from "./model";
import { prKeyOf } from "./forge";

export type PrSubject = {
  key: string; repo: string; number: number; url: string;
  /** The head the read is kept for: a push reads again. */
  headSha: string;
  /** The latest activity the caller knows of (ms): a newer comment reads again. 0 when unknown. */
  updatedAt: number;
  /** Totals for the Files heading; without them it sums the files read. */
  additions?: number; deletions?: number;
};

export const subjectOfInbox = (p: InboxPr): PrSubject => ({
  key: prKeyOf(p.repo, p.number), repo: p.repo, number: p.number, url: p.url, headSha: p.headSha, updatedAt: p.updatedAt, additions: p.additions, deletions: p.deletions,
});

/**
 * A tracked workspace's PR as the detail's subject, or null while Follow-up has never read it (no snapshot: nothing to
 * key the read on). Its activity time is the newest unresolved thread's, the one the snapshot carries.
 */
export function subjectOfWorkspacePr(pr: Pr): PrSubject | null {
  const s = pr.snapshot;
  if (!s || !s.url) return null;
  const updatedAt = Math.max(0, ...s.threads.map(t => Date.parse(t.updatedAt)).filter(Number.isFinite));
  return { key: pr.key, repo: pr.repo, number: pr.number, url: s.url, headSha: s.head, updatedAt };
}

/**
 * Whether the PR sheet reads the detail: only while it is open (the caller mounts it only then), only while the Pull
 * requests feature is on (invariant 328: nothing reads for the page's detail while its switch is off; the sheet then
 * shows its status as before), and only for a PR Follow-up has read.
 */
export const sheetReads = (pr: Pr | null, prsOn: boolean): boolean => prsOn && !!pr && subjectOfWorkspacePr(pr) !== null;

/**
 * Description's Edit in the sheet (`editLink`, invariant 376): a tracked workspace's PR is the developer's own work, so
 * an open one with an address has Edit, the same as the pane's for their own PR.
 */
export const sheetEdit = (pr: Pr): { label: string; url: string } | null => {
  const s = pr.snapshot;
  return s?.state === "OPEN" && s.url ? editLink({ mine: true, pr: { state: "OPEN", url: s.url, repo: pr.repo } }) : null;
};
