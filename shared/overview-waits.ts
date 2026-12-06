import type { ListPr as Pr, ListWorkspace as Workspace } from "./list";
import { prTone, type PrTone } from "./attention";
import { checksState, compactPrStatus } from "./pr-status";
import { whoMerges } from "./pr-workflow";
import { taskSchedule } from "./task-trigger";
import { finishedTask } from "./finished";
import { lowerLead } from "./now";

/**
 * an-overview-row-says-what-it-waits-on (invariant 295): the Overview's "Waiting on" rows, the one source of their words
 * on every surface (the tab, the side panel, a phone). Each open PR that isn't approved says what it waits on and who
 * moves it, from what Follow-up already holds, first match wins:
 *   a repair the agent has (sent, or queued for the Send) › an open task that names it (its timing: a re-check date,
 *   a time, the PRs it waits for) › its repository's maintainers (they start checks or merge) › running checks ›
 *   an unhandled conflict or failed check (the only red) › review threads › a draft › reviewers › checks not started.
 * Rows that wait on the same thing in the same repository collapse to one row with a count once there are GROUP_MIN.
 */
export const GROUP_MIN = 3;

type Why = { code: "agent" | "queued" | "task" | "maintainers-checks" | "maintainers" | "running" | "fix" | "threads" | "draft" | "reviewers" | "not-started"; words: string };
export type PrWait = { key: string; number: number; repo: string; title: string; state: string; why: Why; words: string; tone: PrTone };
export type WaitRow = ({ kind: "pr" } & PrWait) | { kind: "group"; key: string; repo: string; words: string; tone: PrTone; prs: PrWait[] };

const LIVE = new Set(["pending", "sending", "sent", "uncertain"]);
// "#512" as a whole reference: never "#5120", never inside another word.
const names = (title: string, n: number) => new RegExp(`(^|[^\\w/])#${n}(?!\\d)`).test(title);

function why(p: Pr, w: Workspace, now: number): Why {
  const s = p.snapshot!;
  const batch = w.batches.find(b => LIVE.has(b.state) && b.tasks.some(x => x.target === p.key));
  if (batch) return batch.state === "sent" ? { code: "agent", words: "the agent is fixing it" } : { code: "queued", words: "queued, goes with your Send" };
  const task = w.obligations.find(o => !finishedTask(o) && names(o.title, p.number));
  if (task) return { code: "task", words: `held by a task: ${lowerLead(taskSchedule(task, w, now).label)}` };
  const checks = checksState(s);
  if (whoMerges(p) === "maintainers") return checks === "not-started"
    ? { code: "maintainers-checks", words: `waiting for ${p.repo}'s maintainers to start its checks` }
    : { code: "maintainers", words: `waiting for ${p.repo}'s maintainers to merge it` };
  if (checks === "running") return { code: "running", words: "checks running" };
  if (s.conflict || s.failedChecks?.length) return { code: "fix", words: "needs a fix" };
  if (s.threads?.length || s.reviewDecision === "CHANGES_REQUESTED" || s.otherFailedChecks?.length) return { code: "threads", words: "waits on the agent's reply" };
  if (s.draft) return { code: "draft", words: "its agent marks it ready" };
  if (checks === "not-started") return { code: "not-started", words: "checks not started" };
  return { code: "reviewers", words: "waiting for reviewers" };
}

/** One PR's row: its state in the index's words, then what it waits on. Red only for what nobody handles. */
export function prWait(p: Pr, w: Workspace, now: number): PrWait {
  const y = why(p, w, now);
  const raw = prTone(p);
  const state = compactPrStatus(p).label;
  const word = ({ Conflicts: "conflict", "Checks failed": "check failed", Checking: "checks running", "Checks not started": "checks not started" } as Record<string, string>)[state] ?? state.toLowerCase();
  // The state word only when it adds something the reason doesn't say.
  const quiet = y.code === "running" || y.code === "maintainers-checks" || y.code === "maintainers" || y.code === "reviewers" || y.code === "not-started" || (y.code === "draft" && word === "draft");
  const words = y.code === "draft" ? `draft · ${y.words}` : quiet ? y.words : `${word} · ${y.words}`;
  const tone: PrTone = y.code === "fix" ? "danger" : raw === "danger" ? "pending" : raw === "warning" && y.code !== "threads" ? "pending" : raw;
  return { key: p.key, number: p.number, repo: p.repo, title: p.snapshot?.title ?? "", state: word, why: y, words, tone };
}

const GROUP_WORDS: Partial<Record<Why["code"], string>> = {
  "maintainers-checks": "waiting for its maintainers to start their checks",
  maintainers: "waiting for its maintainers to merge them",
};
const RANK: Record<Why["code"], number> = { fix: 0, threads: 1, queued: 2, agent: 3, running: 4, draft: 5, task: 6, reviewers: 7, "not-started": 8, maintainers: 9, "maintainers-checks": 10 };

/** The Overview's PR rows: open and not approved, alike ones grouped, what needs action first. */
export function overviewWaits(w: Workspace, now: number): WaitRow[] {
  const waits = w.prs.filter(p => p.snapshot?.state === "OPEN" && prTone(p) !== "approved").map(p => prWait(p, w, now));
  const byParty = new Map<string, PrWait[]>();
  for (const x of waits) { const k = `${x.repo}|${x.why.code}|${x.words}`; byParty.set(k, [...byParty.get(k) ?? [], x]); }
  const rows: WaitRow[] = [];
  for (const [k, prs] of byParty) {
    if (prs.length < GROUP_MIN) { rows.push(...prs.map(x => ({ kind: "pr" as const, ...x }))); continue; }
    const first = prs[0]!;
    rows.push({ kind: "group", key: `group:${k}`, repo: first.repo, tone: first.tone, prs, words: `${prs.length} PRs on ${first.repo} · ${GROUP_WORDS[first.why.code] ?? first.why.words}` });
  }
  const code = (r: WaitRow) => r.kind === "pr" ? r.why.code : r.prs[0]!.why.code;
  return rows.sort((a, b) => RANK[code(a)] - RANK[code(b)] || Number(a.kind === "group") - Number(b.kind === "group"));
}
