import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { cacheAge } from "../shared/cache-age";
import { isGithubOff } from "../shared/github-setup";
import { sniffImageType, MAX_IMAGE_BYTES } from "../shared/images";
import { changeNoun, gitlabUpload, gitlabUploadOfUrl, isGithubRepo, parsePrKey, prKeyOf, refOf, prRef } from "../shared/forge";
import type { Pr } from "../shared/model";
import { checkSections, filtersChanged } from "../shared/pr-sections";
import {
  BATCH_ACTIONS, EMPTY_SECTIONS, FILES_PAGE, FILE_CHANGES, REPLY_MAX, THREAD_COMMENTS, THREADS_PAGE, REVIEWS_PAGE, REVIEW_BODY_MAX, batchPlan, buildInbox, inboxInputOf, mineOf, prKey, prSectionsSchema, threadRefusal, threadWhere,
  type BatchKind, type BatchPlan, type InboxPr, type PrSections, type Reviewer, type PrInboxView, type PrDetail, type PrFile, type PrPatch, type PrCheck, type ReviewThread, type SubmittedReview, type ThreadAction, type ThreadPlan,
  needsYourReview,
} from "../shared/pr-inbox";
import type { ReviewComments } from "../shared/pr-workflow";
import type { Actor } from "../shared/actor";
import { WriteBehind } from "./write-behind";
import { afterWrite, writeSlot, WRITE_KEEP_MS } from "../shared/pr-undo";
import type { InboxAction } from "./pr-actions";
import { PR_ISSUES_MAX, prIssueLinks, type LinkedFile, type PrIssueLink } from "../shared/linked";
import { changeRequestAnswer } from "../shared/pr-ownership";
import { pendingOf } from "./pr-review";
import { REVIEW_STATE, type PendingReview, type ReviewEvent } from "../shared/pr-review";
import { lastAsked as askedNow, mergeAsked, repoKey, reviewerConfig } from "../shared/reviewers";
import { ownAsked, type LastAsked } from "../shared/reviewer-preset";

/**
 * The Pull requests page's reads (docs/prs.md#the-pull-requests-page). One GraphQL request per gh account holds every
 * open PR the developer is on, their merged ones of the last day, the review-requested keys and one alias per custom
 * section (2 points measured). With the feature on, the last search is kept on disk (`pr-inbox-cache.json`) and the
 * worker keeps it warm every BADGE_MS (invariant 398, `the-pr-page-opens-on-its-last-list`), so the page draws its last
 * list at once, even right after a restart; with the feature off nothing is read or kept warm.
 */

type Node = Record<string, any>;
export type AccountApi = { accounts(): Promise<string[]>; graphqlAs?(account: string | null, query: string, variables: Record<string, unknown>): Promise<Node> };
/** `rest` reads a REST path (a patch page, invariant 331); the real one is server/github-api.ts's. */
export type RepoApi = { graphql(repo: string, query: string, variables: Record<string, string>): Promise<Node>; rest?(repo: string, path: string): Promise<unknown> };

/** A fresh read while the page is open: the engine's settled-PR cadence. */
export const OPEN_MS = 60_000;
/** The badge's read, and the worker's warm read while the feature is on (invariant 398). */
export const BADGE_MS = 10 * 60_000;
/** Read marks older than this, for a PR no longer on the page, are pruned. */
const SEEN_KEEP_MS = 30 * 24 * 3600_000;
/** Below this share of the account's limit the page stops reading until GitHub's reset (invariant 60's reserve). */
const RESERVE = 0.2;
/** The last search on disk (invariant 398): its copy and each account's last answer, for these accounts and sections. */
const SAVED_FILE = "pr-inbox-cache.json";
/** How long the saved copy waits for gh's account list before it shows, checked when the list arrives (invariant 398). */
const ACCOUNTS_WAIT_MS = 150;
const savedSchema = z.object({ v: z.literal(1), sig: z.string(), cache: z.record(z.string(), z.any()), replies: z.record(z.string(), z.any()) });
type Saved = z.infer<typeof savedSchema>;
/** Whose list a copy is: the gh accounts searched and the custom sections' filters. Another of either drops it. */
export const savedSig = (accounts: readonly (string | null)[], customs: readonly { id: string; filter: string }[]) =>
  JSON.stringify({ accounts: accounts.map(a => a ?? "").sort(), customs: customs.map(c => [c.id, c.filter]) });
/** Signed image hosts the pane may fetch a description's image from; any other host stays a chip. */
export const SIGNED_HOSTS = ["private-user-images.githubusercontent.com", "user-images.githubusercontent.com"];



const PR_FIELDS = `
  number title url state isDraft updatedAt mergedAt additions deletions changedFiles baseRefName headRefName headRefOid
  author { login ... on User { name } }
  repository { nameWithOwner viewerPermission }
  reviewDecision mergeStateStatus mergeable isInMergeQueue autoMergeRequest { enabledAt }
  commits(last: 1) { nodes { commit { committedDate statusCheckRollup { contexts(first: 50) { nodes {
    __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login name } ... on Team { combinedSlug } ... on Bot { login } } } }
  latestReviews(first: 20) { nodes { state submittedAt commit { oid } author { __typename login ... on User { name } } } }
  reviewThreads(first: 50) { totalCount nodes { isResolved first: comments(first: 1) { nodes { author { login } } } comments(last: 1) { nodes { author { login } } } } }
  labels(first: 10) { nodes { name } }`;

const KEY_FIELDS = "nodes { ... on PullRequest { number repository { nameWithOwner } } }";
const ID_FIELDS = "nodes { ... on PullRequest { id number repository { nameWithOwner } } }";

/**
 * Invariant 400 `a-heavy-account-never-times-out`: the search asks ids only, and each PR's own fields come by id in
 * requests of at most DETAIL_CHUNK PRs. One search carrying ~100 PRs' checks, threads and reviews ran into GitHub's
 * 10 s GraphQL timeout about every other read on a heavy account; a chunk of 20 reads in about 2 s.
 */
export const DETAIL_CHUNK = 20;
export const detailsQuery = `query($ids: [ID!]!) {
  rateLimit { cost remaining limit resetAt }
  nodes(ids: $ids) { ... on PullRequest { id ${PR_FIELDS} } }
}`;

/**
 * A PR's description, its rendered HTML (signed image links), the first page of review threads (invariant 329) and
 * the first page of changed files (invariant 331), in one request: still 1 point. The number is written into the
 * query, never a variable: `RepoApi.graphql` sends every variable as a string (`gh api -f`, and the REST client the
 * same values), and GitHub refuses "631" for an `Int!`.
 */
export const detailQuery = (number: number) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequest(number: ${Math.trunc(number)}) { body bodyHTML headRefOid headRefName viewerDidAuthor
  reviews(states: [PENDING], first: 5) { nodes { id body viewerDidAuthor comments { totalCount } } }
  submitted: reviews(states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED], last: ${REVIEWS_PAGE}) { nodes { id body state url submittedAt author { login ... on User { name } } } }
  reviewThreads(first: ${THREADS_PAGE}) { ${THREAD_FIELDS} }
  files(first: ${FILES_PAGE}) { ${FILE_FIELDS} }
  ${FACT_FIELDS} } } }`;
/** Checks the pane reads at most; the rest are a count and View all opens the forge's Checks tab. */
export const CHECKS_PAGE = 100;
/**
 * The facts column's fields (invariant 376): assignees, the issues the PR closes and up to CHECKS_PAGE checks on its head. They
 * ride the pane's request, which still costs 1 point (measured 12-09 with rateLimit { cost }: 1 before, 1 after).
 */
const FACT_FIELDS = `assignees(first: 10) { nodes { login name } }
  closingIssuesReferences(first: ${PR_ISSUES_MAX}) { nodes { number title url state repository { nameWithOwner } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: ${CHECKS_PAGE}) { totalCount nodes {
    __typename ... on CheckRun { name status conclusion detailsUrl } ... on StatusContext { context state targetUrl } } } } } } }`;

/** The facts the pane's read carries (invariant 376), in the shapes PrDetail keeps. */
export function factsOf(pr: Node): Pick<PrDetail, "assignees" | "checks" | "checksTotal"> & { closing: PrIssueLink[] } {
  const assignees = (pr.assignees?.nodes ?? []).filter((a: Node) => a?.login).map((a: Node) => ({ login: String(a.login), ...(a.name ? { name: String(a.name) } : {}) }));
  const closing: PrIssueLink[] = (pr.closingIssuesReferences?.nodes ?? []).filter((i: Node) => i?.repository?.nameWithOwner && i.number).map((i: Node) => ({
    kind: "issue" as const, key: prKeyOf(String(i.repository.nameWithOwner), Number(i.number)), title: i.title ? String(i.title) : null, url: i.url ? String(i.url) : null,
    status: i.state === "CLOSED" ? "Closed" : "Open", tone: i.state === "CLOSED" ? "done" as const : "active" as const,
  }));
  const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
  const checks: PrCheck[] = (rollup?.nodes ?? []).map((c: Node) => {
    const state = c.__typename === "StatusContext" ? c.state : c.status !== "COMPLETED" ? "PENDING" : c.conclusion;
    const kind: PrCheck["state"] = state === "PENDING" || state === "EXPECTED" || state === "QUEUED" || state === "IN_PROGRESS" || state === "WAITING" || state === "REQUESTED" ? "running"
      : FAILED.has(state) ? "failed" : state === "SKIPPED" || state === "NEUTRAL" ? "skipped" : "passed";
    const url = c.detailsUrl ?? c.targetUrl;
    return { name: String(c.name ?? c.context ?? "check"), state: kind, url: typeof url === "string" && /^https:\/\//.test(url) ? url : null };
  });
  return { assignees, closing, checks, checksTotal: Number(rollup?.totalCount) || checks.length };
}

/** The search: open PRs and merged ones since `since` (ids only, invariant 400), the review-requested keys and each custom section's keys. */
export function searchQuery(customs: readonly { id: string; filter: string }[]): string {
  const custom = customs.map((c, i) => `c${i}: search(type: ISSUE_ADVANCED, query: $c${i}, first: 100) { ${KEY_FIELDS} }`).join("\n  ");
  const vars = customs.map((_, i) => `, $c${i}: String!`).join("");
  return `query($open: String!, $merged: String!, $requested: String!${vars}) {
  viewer { login }
  rateLimit { cost remaining limit resetAt }
  open: search(type: ISSUE_ADVANCED, query: $open, first: 100) { ${ID_FIELDS} }
  merged: search(type: ISSUE_ADVANCED, query: $merged, first: 30) { ${ID_FIELDS} }
  requested: search(type: ISSUE_ADVANCED, query: $requested, first: 100) { ${KEY_FIELDS} }
  ${custom}
}`;
}
export function searchVariables(customs: readonly { filter: string }[], since: number): Record<string, string> {
  const day = new Date(since).toISOString().slice(0, 10);
  return {
    open: "is:pr is:open archived:false (author:@me OR review-requested:@me OR reviewed-by:@me OR assignee:@me)",
    merged: `is:pr is:merged author:@me merged:>=${day}`,
    requested: "is:pr is:open archived:false review-requested:@me",
    ...Object.fromEntries(customs.map((c, i) => [`c${i}`, `is:pr is:open archived:false ${c.filter}`])),
  };
}

const FAILED = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const keyOf = (n: Node) => n?.repository?.nameWithOwner && n?.number ? prKeyOf(n.repository.nameWithOwner, n.number) : null;
const ms = (s: unknown) => typeof s === "string" ? Date.parse(s) || 0 : 0;

/** One search node as the page's PR. Logins are the developer's own (every gh account); `requested` the keys asked of them. */
export function parsePrNode(n: Node, logins: readonly string[], requested: ReadonlySet<string>): InboxPr | null {
  const key = keyOf(n); if (!key) return null;
  const me = (login: unknown) => typeof login === "string" && logins.some(l => l.toLowerCase() === login.toLowerCase());
  const commit = n.commits?.nodes?.[0]?.commit;
  const contexts: Node[] = commit?.statusCheckRollup?.contexts?.nodes ?? [];
  let passed = 0, failed = 0, running = 0; const failedNames: string[] = [];
  for (const c of contexts) {
    const state = c.__typename === "StatusContext" ? c.state : c.status !== "COMPLETED" ? "PENDING" : c.conclusion;
    if (state === "PENDING" || state === "EXPECTED" || state === "QUEUED" || state === "IN_PROGRESS") running++;
    else if (FAILED.has(state)) { failed++; failedNames.push(c.name ?? c.context ?? "check"); }
    else passed++;
  }
  const author = n.author?.login ?? "ghost";
  const reviewers: Reviewer[] = [];
  for (const r of n.reviewRequests?.nodes ?? []) {
    const who = r.requestedReviewer; if (!who) continue;
    if (who.__typename === "Team") reviewers.push({ login: `@${who.combinedSlug}`, team: true, state: "waiting" });
    else if (who.login && who.login !== author) reviewers.push({ login: who.login, ...(who.name ? { name: who.name } : {}), ...(who.__typename === "Bot" ? { bot: true } : {}), state: "waiting" });
  }
  let yourReview: InboxPr["yourReview"] = null;
  for (const r of n.latestReviews?.nodes ?? []) {
    const login = r.author?.login; if (!login || login === author) continue;
    const state = r.state === "APPROVED" ? "approved" : r.state === "CHANGES_REQUESTED" ? "changes" : r.state === "COMMENTED" ? "commented" : null;
    if (!state) continue;
    if (me(login)) yourReview = { state, at: ms(r.submittedAt) };
    if (!reviewers.some(x => x.login === login)) reviewers.push({ login, ...(r.author?.name ? { name: r.author.name } : {}), ...(r.author?.__typename === "Bot" ? { bot: true } : {}), state });
  }
  const threads = n.reviewThreads?.nodes ?? [];
  const resolved = threads.filter((t: Node) => t.isResolved).length;
  const fromOthers = threads.some((t: Node) => !t.isResolved && !me(t.comments?.nodes?.[0]?.author?.login));
  const mine = me(author);
  const ownRequest = (n.reviewRequests?.nodes ?? []).some((r: Node) => me(r.requestedReviewer?.login));
  const team = reviewers.find(r => r.team)?.login ?? null;
  const merge = n.mergeStateStatus;
  // Invariant 383: whether the developer answered the change request, by the same rule the repairs read.
  const asks = (n.latestReviews?.nodes ?? []).filter((r: Node) => r.state === "CHANGES_REQUESTED" && typeof r.submittedAt === "string").sort((a: Node, b: Node) => ms(b.submittedAt) - ms(a.submittedAt));
  const answered = mine && n.reviewDecision === "CHANGES_REQUESTED" ? changeRequestAnswer({
    mine: true, reviewDecision: n.reviewDecision, head: String(n.headRefOid ?? ""),
    changesRequested: asks[0] ? { at: asks[0].submittedAt, commit: asks[0].commit?.oid ?? null, by: asks[0].author?.login ?? null } : null,
    reviewers: { requested: (n.reviewRequests?.nodes ?? []).flatMap((r: Node) => typeof r.requestedReviewer?.login === "string" ? [r.requestedReviewer.login] : []) },
    threads: threads.filter((t: Node) => !t.isResolved).map((t: Node, i: number) => {
      const by = t.first?.nodes?.[0]?.author?.login;
      return { id: String(i), updatedAt: "", ...(typeof by === "string" ? { by } : {}), ...(me(by) ? { own: true } : {}), ...(me(t.comments?.nodes?.[0]?.author?.login) ? { answered: true } : {}) };
    }),
  }) : null;
  const decision = n.reviewDecision === "APPROVED" ? "approved" : n.reviewDecision === "CHANGES_REQUESTED" ? "changes" : n.reviewDecision === "REVIEW_REQUIRED" ? "required" : "none";
  const blockedBy = merge === "BLOCKED" ? decision === "required" ? "Needs review" : decision === "changes" ? "Changes requested" : "Required checks or rules" : undefined;
  const pushedAt = ms(commit?.committedDate) || ms(n.updatedAt);
  return {
    repo: n.repository.nameWithOwner, number: n.number, title: String(n.title ?? ""), url: String(n.url ?? ""),
    author: { login: author, name: n.author?.name || author },
    state: n.state === "MERGED" ? "MERGED" : "OPEN", draft: !!n.isDraft,
    baseRef: String(n.baseRefName ?? ""), headRef: String(n.headRefName ?? ""), headSha: String(n.headRefOid ?? ""),
    pushedAt, updatedAt: ms(n.updatedAt) || pushedAt, ...(n.mergedAt ? { mergedAt: ms(n.mergedAt) } : {}),
    additions: Number(n.additions) || 0, deletions: Number(n.deletions) || 0, files: Number(n.changedFiles) || 0,
    threads: { resolved, total: Number(n.reviewThreads?.totalCount) || threads.length, fromOthers },
    reviewers, requested: mine ? null : ownRequest ? "you" : requested.has(key) ? team ?? "you" : null,
    yourReview: mine ? null : yourReview,
    decision, ...(answered ? { answered } : {}),
    checks: { state: failed ? "failed" : running ? "running" : passed ? "passed" : "none", passed, failed, running, failedNames },
    mergeable: n.mergeable === "CONFLICTING" || merge === "DIRTY" ? "conflicts" : merge === "BEHIND" ? "behind" : merge === "CLEAN" || merge === "HAS_HOOKS" || merge === "UNSTABLE" ? "clean" : "blocked",
    ...(blockedBy ? { blockedBy } : {}),
    canMerge: ["WRITE", "MAINTAIN", "ADMIN"].includes(n.repository.viewerPermission),
    // GitHub lets Triage and up request reviews ("Request pull request reviews" in its repository roles), Read not.
    canRequest: ["TRIAGE", "WRITE", "MAINTAIN", "ADMIN"].includes(n.repository.viewerPermission),
    autoMerge: !!n.autoMergeRequest, inQueue: !!n.isInMergeQueue,
    labels: (n.labels?.nodes ?? []).map((l: Node) => String(l.name)),
  };
}

type Cache = {
  prs: InboxPr[]; logins: string[]; gitlabLogins?: string[]; customKeys: Record<string, string[]>; customErrors?: Record<string, string>; at: number; error: string | null; waitUntil: number | null;
  /** Read for review requests alone while the page is off: GitHub only, so the page reads again before it shows it. */
  partial?: boolean;
  /** A sections change gave the search something new to find: due on the next read, keeping its read time on screen. */
  stale?: boolean;
  /** Why GitHub's part failed (the error itself), so a review-requests reader fails as it did rather than reading "none". */
  githubFailure?: unknown;
};
type Outcome = PrInboxView["outcomes"][string];

export type PrInboxDeps = {
  dir: string;
  api: AccountApi;
  repoApi: RepoApi;
  now?: () => number;
  /** The tracked workspace that owns a PR key, if any: its actions go through that workspace (invariant 327). */
  workspaceOf: (key: string) => Promise<string | null>;
  /** That workspace's name, which the page's search matches (invariant 379). */
  workspaceTitle?: (workspaceId: string) => Promise<string | null>;
  /** The feature's switch: off reads nothing (invariant 242, 328). */
  on: () => boolean | Promise<boolean>;
  /** Runs one action on a chain (base first): the workspace's own path for a tracked PR, else PrActions.inboxAct. */
  act: (action: InboxAction, chain: Pr[], heads: Record<string, string>, workspace: string | null, reviewers?: string[]) => Promise<{ state: "submitted" | "failed" | "uncertain"; result: string; asked?: string[] }>;
  fetchImage?: typeof fetch;
  /**
   * Send fix (invariant 397): how many of a tracked PR's workspace's queued repairs are about it (`repairOf`,
   * server/pr-send-fix.ts), read from stored state at every view; and the send itself, the workspace's queued message
   * to its main agent, as Send now does.
   */
  repairOf?: (workspace: string, key: string) => { tasks: number } | null | Promise<{ tasks: number } | null>;
  sendFix?: (workspace: string) => Promise<{ state: "submitted" | "failed" | "uncertain"; result: string }>;
  /**
   * What agents do with a repository's review comments (Settings → Following → Shipping PRs, invariant 245): an
   * agent's reply or resolve runs only under "reply" (Fix and reply). The developer's own click always runs.
   */
  reviewComments?: (repo: string) => ReviewComments;
  /** Whether GitHub is somewhere the page lists from (signed in). False skips GitHub's search. */
  listable?: () => boolean | Promise<boolean>;
  /**
   * GitLab's merge requests (invariant 347): the GitLab hosts the developer works on, and one host's list. The worker
   * loads the reader (server/gitlab.ts) on the first `list`, so a host with no GitLab never loads it (invariant 335).
   */
  /**
   * Unsent review comments per PR key (server/pr-review.ts, invariant 385): the rows' Submit review · N and Approve's
   * refusal; `prune` drops the reviews of PRs the list read merged.
   */
  reviews?: { counts(): Promise<Record<string, number>>; prune(closed: string[]): Promise<void> };
  /** linked.json (shared/linked.ts), for the pane's Linked (invariant 376): read only, never written here. */
  linkedFile?: () => Promise<LinkedFile>;
  /** Follow-up's record of who it last asked per repository (invariant 395): Add reviewers' third source. */
  lastAsked?: () => LastAsked | Promise<LastAsked>;
  gitlab?: { hosts(): readonly string[] | Promise<readonly string[]>; list(host: string, since: number): Promise<{ login: string | null; prs: InboxPr[]; bodies: Record<string, string> }>;
    /** One merge request's description, for a tracked one the list never read (invariant 377). */
    description?(key: string): Promise<string>;
    /** A file uploaded to a project at `host` (a description image), its raw bytes through glab (invariant 411). */
    image?(host: string, api: string, max: number): Promise<Uint8Array> };
};

export class PrInbox {
  private cache: Cache | null = null;
  private inflight: Promise<Cache> | null = null;
  /** Each account's last search answer: an account that fails a read keeps its rows and login from it (invariant 394). */
  private lastReplies = new Map<string, Node>();
  /** The saved copy's load (once) and its writer (invariant 398). */
  private loaded: Promise<void> | null = null;
  private savedStore: WriteBehind<Saved> | null = null;
  /** The accounts the last search asked, for the saved copy's sig. */
  private searched: (string | null)[] = [];
  private persisting: Promise<void> | null = null;
  private outcomes = new Map<string, Outcome>();
  /**
   * The page's own writes, per row and slot (invariant 372): a batch's plan reads them for WRITE_KEEP_MS, since GitHub's
   * search lags a write by seconds and a row still read as before would refuse its Undo. The rows themselves stay as
   * read, so a row never jumps section under the developer (its outcome word says what happened).
   */
  private writes = new Map<string, { key: string; action: BatchKind; reviewers: string[]; at: number }>();
  /**
   * Reviews the developer sent from the pane (invariant 384), by row: kept on the row for WRITE_KEEP_MS, since GitHub's
   * search lags them, so a PR just reviewed leaves Needs your review at once (invariant 399) and its counts drop.
   */
  private reviewed = new Map<string, NonNullable<InboxPr["yourReview"]>>();
  /** Requests this page made since start-up, per repository: newer than the workspaces' record until it catches up. */
  private asked: LastAsked = {};
  /** The pane's reads, kept per head and per the list's update time (a new comment moves it), and updated by a write. */
  /** GitLab descriptions from the last list (the pane's read for a merge request: no request of its own). */
  private bodies = new Map<string, string>();
  private details = new Map<string, { head: string; updatedAt: number; at: number; value: PrDetail; branch: string; closing: PrIssueLink[]; pending: PendingReview | null }>();
  /** Patches read when a file opens, by REST page, kept for the head they were read at (invariant 331). */
  private patches = new Map<string, { head: string; pages: Map<number, Map<string, string | null>> }>();
  private seenStore: WriteBehind<Record<string, number>> | null = null;
  private seenValue: Record<string, number> | null = null;
  private sectionsValue: PrSections | null = null;
  private sectionsStore: WriteBehind<PrSections> | null = null;
  /** Searches made, for tests and the cost check. */
  readonly stats = { searches: 0 };
  private now: () => number;
  constructor(private d: PrInboxDeps) { this.now = d.now ?? Date.now; }

  private async seen(): Promise<Record<string, number>> {
    if (this.seenValue) return this.seenValue;
    this.seenValue = await readJson(join(this.d.dir, "pr-seen.json"), z.record(z.string(), z.number()), {});
    this.seenStore ??= new WriteBehind<Record<string, number>>({ path: join(this.d.dir, "pr-seen.json"), encode: v => JSON.stringify(v) });
    return this.seenValue;
  }
  async sections(): Promise<PrSections> {
    if (this.sectionsValue) return this.sectionsValue;
    this.sectionsValue = await readJson(join(this.d.dir, "pr-sections.json"), prSectionsSchema, EMPTY_SECTIONS);
    this.sectionsStore ??= new WriteBehind<PrSections>({ path: join(this.d.dir, "pr-sections.json"), encode: v => JSON.stringify(v) });
    return this.sectionsValue;
  }

  /**
   * The page's read: a cached search under OPEN_MS old, else a fresh one (joined when one is in flight). The page never
   * waits on GitHub (an-ack-never-waits-on-the-disk's rule for reads): a due search starts and the reply is the copy it
   * has, `reading` while one runs, and the page reads again shortly. `wait` (agents' pr_inbox) waits for the search.
   */
  private async githubListable(): Promise<boolean> { try { return await (this.d.listable?.() ?? true); } catch { return true; } }
  private async gitlabHosts(): Promise<readonly string[]> { try { return await (this.d.gitlab?.hosts() ?? []); } catch { return []; } }
  /** Somewhere to list from: GitHub signed in, or a GitLab host the developer works on. */
  private async listable(): Promise<boolean> { return await this.githubListable() || (await this.gitlabHosts()).length > 0; }
  /**
   * The saved copy, once per worker (invariant 398): used only when it is these accounts' and these sections' list, so
   * another account's or another filter's rows are never kept. An account list gh can't give keeps it (unknown is not
   * a change, invariant 7); the search that follows replaces it either way.
   */
  private load(): Promise<void> {
    return this.loaded ??= (async () => {
      let saved: Saved | null = null;
      try { const parsed = savedSchema.safeParse(JSON.parse(await readFile(join(this.d.dir, SAVED_FILE), "utf8"))); saved = parsed.success ? parsed.data : null; } catch { saved = null; }
      if (!saved || this.cache) return;
      const c = saved.cache as Cache;
      if (!Array.isArray(c.prs) || typeof c.at !== "number") return;
      const customs = (await this.sections()).custom;
      const sig = saved.sig;
      // gh's account list takes about a second (a process): the copy waits for it at most ACCOUNTS_WAIT_MS, and one
      // answered later still drops it if it is another account's (as long as no search replaced it meanwhile).
      const check = (async () => await this.githubListable() ? await this.d.api.accounts().then(a => a.length ? a : [null], () => null) : [])()
        .then(accounts => !accounts || sig === savedSig(accounts, customs));
      const early = await Promise.race([check, new Promise<null>(r => setTimeout(r, ACCOUNTS_WAIT_MS, null))]);
      if (early === false || this.cache) return;
      const restored: Cache = { ...c, stale: c.stale || undefined };
      this.cache = restored;
      const replies = Object.entries(saved.replies);
      for (const [k, r] of replies) if (!this.lastReplies.has(k)) this.lastReplies.set(k, r as Node);
      if (early === null) void check.then(ok => { if (ok || this.cache !== restored) return; this.cache = null; for (const [k, r] of replies) if (this.lastReplies.get(k) === r) this.lastReplies.delete(k); }, () => undefined);
    })();
  }
  private async persist(c: Cache) {
    if (c.partial) return;
    const { githubFailure: _f, partial: _p, ...rest } = c;
    this.savedStore ??= new WriteBehind<Saved>({ path: join(this.d.dir, SAVED_FILE), encode: v => JSON.stringify(v) });
    this.savedStore.set({ v: 1, sig: savedSig(this.searched, (await this.sections()).custom), cache: rest as Record<string, unknown>, replies: Object.fromEntries(this.lastReplies) });
  }
  /**
   * The worker's warm read (invariant 398): with the feature on, every BADGE_MS whether or not the page was opened, so
   * the page and its badge open on a list at most that old. Off, or with nothing to list, it reads nothing.
   */
  async warm(): Promise<void> {
    if (!await this.d.on() || !await this.listable()) return;
    await this.load();
    const c = this.cache;
    if (!c || c.partial || c.stale || cacheAge(this.now(), c.at) >= BADGE_MS) await this.search().catch(() => undefined);
  }
  async read(o: { fresh?: boolean; wait?: boolean } = {}): Promise<PrInboxView> {
    if (!await this.d.on()) return this.view(null);
    if (!await this.listable()) return { ...await this.view(null), listable: false };
    await this.load();
    const c = this.cache;
    const due = !c || o.fresh || c.partial || c.stale || cacheAge(this.now(), c.at) >= OPEN_MS;
    if (!due) return this.view(c);
    const search = this.search();
    if (o.wait) return this.view(await search);
    search.catch(() => undefined);
    return this.view(c);
  }
  /** The badge's read: the cache only (the saved copy after a restart), refreshed every BADGE_MS while the feature is on. */
  async badge(): Promise<PrInboxView> {
    if (!await this.d.on()) return this.view(null);
    if (!await this.listable()) return { ...await this.view(null), listable: false };
    await this.load();
    const c = this.cache;
    // Never waits: a due search starts and the next badge read takes it.
    if ((!c || c.partial || c.stale || cacheAge(this.now(), c.at) >= BADGE_MS)) this.search().catch(() => undefined);
    return this.view(c);
  }
  /**
   * The developer's open review requests on GitHub, for the ranker, the daily message and the sources check
   * (invariant 373, `one-review-requested-search`): the page's last search while under BADGE_MS old, else that same
   * search once (joined when one is in flight), never a search of their own. With the page's feature off it reads
   * GitHub alone (no GitLab host) and never wakes the page or its badge. Under
   * GitHub's reserve (invariant 60) it answers from the last copy. A failed GitHub read throws its error, so the source
   * says failed (or off), never "no requests".
   */
  async reviewRequests(o: { fresh?: boolean } = {}): Promise<InboxPr[]> {
    if (!await this.githubListable()) throw await this.d.api.accounts().then(() => new Error("GitHub isn't signed in on this host."), e => e);
    const on = await this.d.on();
    if (on) await this.load();
    const c = this.cache;
    const got = c && !o.fresh && !c.githubFailure && cacheAge(this.now(), c.at) < BADGE_MS ? c : await this.search({ gitlab: on });
    if (got.githubFailure) throw got.githubFailure;
    // The page's own rule (invariant 399): an approved PR, a draft, one reviewed since its push isn't asking.
    return got.prs.filter(p => isGithubRepo(p.repo) && needsYourReview(p, got.logins));
  }
  /** The last read, without reading (the ranker and the Overseer). */
  last(): PrInboxView | null { return this.cache ? this.viewSync(this.cache, {}, EMPTY_SECTIONS) : null; }

  /** `gitlab: false` (review requests with the page off) reads GitHub alone and marks the copy partial. */
  private search(o: { gitlab?: boolean } = {}): Promise<Cache> {
    // Under GitHub's reserve with no GitLab host, nothing to read until the reset.
    if (this.cache?.waitUntil && this.cache.waitUntil > this.now() && !this.cache.gitlabLogins?.length) return Promise.resolve(this.cache);
    return this.inflight ??= this.searchNow(o.gitlab ?? true).finally(() => { this.inflight = null; });
  }
  private async searchNow(withGitlab: boolean): Promise<Cache> {
    const prev = this.cache;
    const since = this.now() - 24 * 3600_000;
    const hosts = withGitlab ? await this.gitlabHosts() : [];
    // GitLab first, host by host: a host that fails keeps the rows it had and says so (a failed read never blanks).
    const gitlab: InboxPr[] = []; const gitlabLogins: string[] = []; const gitlabErrors: string[] = [];
    for (const host of hosts) {
      try {
        const got = await this.d.gitlab!.list(host, since);
        gitlab.push(...got.prs); if (got.login) gitlabLogins.push(got.login);
        for (const [k, b] of Object.entries(got.bodies)) this.bodies.set(k, b);
      } catch (error) {
        gitlab.push(...(prev?.prs ?? []).filter(p => !isGithubRepo(p.repo) && p.repo.startsWith(`${host}/`)));
        gitlabLogins.push(...(prev?.gitlabLogins ?? []));
        const message = (error as Error)?.message ?? String(error);
        gitlabErrors.push(/\b429\b/.test(message) ? `GitLab (${host}) is rate-limiting requests; these merge requests are as of the last read.` : `GitLab (${host}) couldn't be read: ${message}`);
      }
    }
    const gh = new Set(prev?.gitlabLogins ?? []);
    const waiting = prev?.waitUntil && prev.waitUntil > this.now();
    const github = !await this.githubListable() ? { prs: [], logins: [], customKeys: {}, customErrors: {}, error: null, waitUntil: null }
      // GitHub's reserve: its rows stay as they were until the reset; GitLab still reads.
      : waiting ? { prs: prev.prs.filter(p => isGithubRepo(p.repo)), logins: prev.logins.filter(l => !gh.has(l)), customKeys: prev.customKeys, customErrors: prev.customErrors ?? {}, error: prev.error, waitUntil: prev.waitUntil, githubFailure: prev.githubFailure }
      : await this.githubSearch(prev, since);
    const prs = this.withReviewed([...github.prs, ...gitlab], [...github.logins, ...gitlabLogins]);
    for (const p of gitlab) await this.owner(p);
    const logins = [...new Set([...github.logins, ...gitlabLogins])];
    this.cache = { prs, logins, gitlabLogins: [...new Set(gitlabLogins)], customKeys: github.customKeys, customErrors: github.customErrors ?? {}, at: this.now(), error: github.error ?? gitlabErrors[0] ?? null, waitUntil: github.waitUntil,
      ...!withGitlab ? { partial: true } : {}, ...github.githubFailure !== undefined ? { githubFailure: github.githubFailure } : {} };
    void this.prune(prs);
    this.persisting = this.persist(this.cache).catch(() => undefined);
    return this.cache;
  }
  /** The tracked workspace a PR belongs to, and its name: the row's Open workspace and the page's search. */
  private async owner(p: InboxPr): Promise<void> {
    const w = await this.d.workspaceOf(prKeyOf(p.repo, p.number)).catch(() => null);
    if (!w) return;
    p.workspace = w;
    const title = await this.d.workspaceTitle?.(w).catch(() => null);
    if (title) p.workspaceTitle = title.slice(0, 200);
  }
  /**
   * GitHub's part of a read: one search per gh account. An account that fails leaves the others' rows; every account
   * failing, or a failure with nothing found (the failed one may hold them), keeps the GitHub rows it had.
   */
  private async githubSearch(prev: Cache | null, since: number): Promise<Pick<Cache, "prs" | "logins" | "customKeys" | "customErrors" | "error" | "waitUntil" | "githubFailure">> {
    try {
      if (!this.d.api.graphqlAs) throw new Error("GitHub search isn't available here.");
      // An account list gh couldn't give fails the read (the rows it had stay), never a search as whichever account is
      // active; an empty list comes only with an explicit token, the one search [null] makes (invariant 394).
      const accounts = await this.d.api.accounts();
      const customs = (await this.sections()).custom;
      const replies: Node[] = []; const failures: unknown[] = []; let kept = 0; let partly = 0;
      const asked = accounts.length ? accounts : [null];
      this.searched = asked;
      // Every account's read at once (invariant 398): a read costs the slowest account, not their sum. Order kept.
      // Each account's read is its ids search, then its PRs in chunks (invariant 400).
      const answers = await Promise.all(asked.map(account => {
        this.stats.searches++;
        return this.readAccount(account, customs, since).then(read => ({ read }), error => ({ error }));
      }));
      asked.forEach((account, i) => {
        const a = answers[i]!;
        if ("read" in a) {
          replies.push(a.read.reply); this.lastReplies.set(account ?? "", a.read.reply);
          if (a.read.failure) { failures.push(a.read.failure); partly++; }
          return;
        }
        failures.push(a.error);
        const last = this.lastReplies.get(account ?? "");
        if (last) { replies.push(last); kept++; }
      });
      if (replies.length === kept) throw failures[0];
      const logins = [...new Set(replies.map(r => r?.data?.viewer?.login).filter((l): l is string => typeof l === "string"))];
      const requested = new Set(replies.flatMap(r => (r?.data?.requested?.nodes ?? []).map(keyOf)).filter((k): k is string => !!k));
      const byKey = new Map<string, InboxPr>();
      for (const r of replies) for (const n of [...r?.data?.open?.nodes ?? [], ...r?.data?.merged?.nodes ?? []]) {
        const p = parsePrNode(n, logins, requested);
        if (p && isGithubRepo(p.repo) && !byKey.has(prKeyOf(p.repo, p.number))) byKey.set(prKeyOf(p.repo, p.number), p);
      }
      const prs = [...byKey.values()];
      if (failures.length && !prs.length) throw failures[0];
      for (const p of prs) await this.owner(p);
      const customKeys = Object.fromEntries(customs.map((c, i) => [c.id, [...new Set(replies.flatMap(r => (r?.data?.[`c${i}`]?.nodes ?? []).map(keyOf)).filter((k): k is string => !!k))]]));
      const low = replies.map(r => r?.data?.rateLimit).find(rl => rl && typeof rl.remaining === "number" && typeof rl.limit === "number" && rl.remaining < rl.limit * RESERVE);
      // A custom section's filter GitHub refuses comes back as an error on its own alias (path ["c0"]) beside the rest
      // of the answer: it belongs to that section's card (invariant 375), never to the page's error line.
      const aliasOf = (e: Node) => { const head = Array.isArray(e?.path) ? String(e.path[0] ?? "") : ""; return /^c\d+$/.test(head) ? head : null; };
      const customErrors: Record<string, string> = {};
      customs.forEach((c, i) => {
        // An account that searched it fine wins: another account may only lack access to that repository or person.
        if (replies.some(r => Array.isArray(r?.data?.[`c${i}`]?.nodes))) return;
        const refused = replies.flatMap(r => r?.errors ?? []).find((e: Node) => aliasOf(e) === `c${i}`);
        if (refused) { customErrors[c.id] = String(refused?.message ?? "GitHub refused this filter."); delete customKeys[c.id]; }
      });
      const errors = replies.flatMap(r => r?.errors ?? []).filter((e: Node) => !aliasOf(e)).map((e: Node) => String(e?.message ?? "")).filter(Boolean);
      const stale = kept + partly;
      const partial = stale ? `${(failures[0] as { message?: string })?.message ?? "a search failed"}; ${stale === 1 ? "one account's pull requests are" : `${stale} accounts' pull requests are`} ${kept ? "" : "partly "}from the last read` : null;
      return { prs, logins, customKeys, customErrors, error: !prs.length && errors.length ? errors[0]! : partial, waitUntil: low ? Date.parse(low.resetAt) || this.now() + 3_600_000 : null };
    } catch (error) {
      const e = error as { rateLimited?: boolean; resetAt?: number; message?: string };
      const message = isGithubOff(error) ? "GitHub isn't set up on this host. Sign in with gh auth login to see your pull requests." : e?.rateLimited ? "GitHub limit low" : e?.message ?? String(error);
      const gh = new Set(prev?.gitlabLogins ?? []);
      return { prs: (prev?.prs ?? []).filter(p => isGithubRepo(p.repo)), logins: (prev?.logins ?? []).filter(l => !gh.has(l)), customKeys: prev?.customKeys ?? {}, customErrors: prev?.customErrors ?? {}, error: message, waitUntil: e?.rateLimited ? e.resetAt ?? this.now() + 600_000 : null, githubFailure: error ?? new Error(message) };
    }
  }
  /**
   * One account's read (invariant 400): the ids-only search, then each PR's fields by id in chunks of DETAIL_CHUNK, in
   * parallel, each retried once. A chunk that still fails keeps its PRs' nodes from the account's last read and comes
   * back as `failure` (the page's one-line reason); under the reserve no chunk is read and every PR keeps its last
   * node, so the read costs the search's one point and the rateLimit it carries sets `waitUntil`. The reply keeps the
   * old one-request shape, so everything after it parses as before.
   */
  private async readAccount(account: string | null, customs: readonly { id: string; filter: string }[], since: number): Promise<{ reply: Node; failure: unknown }> {
    const api = this.d.api;
    const search = await api.graphqlAs!(account, searchQuery(customs), searchVariables(customs, since));
    const lastById = new Map<string, Node>();
    const last = this.lastReplies.get(account ?? "");
    // By id, and by key: a list saved before the split (pr-inbox-cache.json, invariant 398) has no node ids.
    for (const n of [...last?.data?.open?.nodes ?? [], ...last?.data?.merged?.nodes ?? []]) {
      if (typeof n?.id === "string") lastById.set(n.id, n);
      const key = keyOf(n); if (key) lastById.set(key, n);
    }
    const ids = [...new Set([...search?.data?.open?.nodes ?? [], ...search?.data?.merged?.nodes ?? []].map((n: Node) => n?.id).filter((id: unknown): id is string => typeof id === "string"))];
    const rl = search?.data?.rateLimit;
    const low = rl && typeof rl.remaining === "number" && typeof rl.limit === "number" && rl.remaining - Math.ceil(ids.length / DETAIL_CHUNK) < rl.limit * RESERVE;
    const byId = new Map<string, Node>(); let failure: unknown = null; let cost = typeof rl?.cost === "number" ? rl.cost : 0;
    if (!low) {
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += DETAIL_CHUNK) chunks.push(ids.slice(i, i + DETAIL_CHUNK));
      await Promise.all(chunks.map(async chunk => {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const r = await api.graphqlAs!(account, detailsQuery, { ids: chunk });
            if (!Array.isArray(r?.data?.nodes)) throw new Error(firstError(r) ?? "GitHub didn't return the pull requests");
            if (typeof r.data.rateLimit?.cost === "number") cost += r.data.rateLimit.cost;
            for (const n of r.data.nodes) if (typeof n?.id === "string") byId.set(n.id, n);
            return;
          } catch (error) { if (attempt === 1) failure ??= error; }
        }
      }));
    }
    const full = (nodes: Node[] | undefined) => (nodes ?? []).map((n: Node) => byId.get(n?.id) ?? lastById.get(n?.id) ?? lastById.get(keyOf(n) ?? "")).filter(Boolean);
    const reply = { ...search, data: { ...search?.data, rateLimit: rl ? { ...rl, cost } : rl,
      open: { nodes: full(search?.data?.open?.nodes) }, merged: { nodes: full(search?.data?.merged?.nodes) } } };
    return { reply, failure };
  }
  private async prune(prs: InboxPr[]) {
    const seen = await this.seen(); const keys = new Set(prs.map(p => prKeyOf(p.repo, p.number)));
    let changed = false;
    for (const [k, at] of Object.entries(seen)) if (!keys.has(k) && cacheAge(this.now(), at) > SEEN_KEEP_MS) { delete seen[k]; changed = true; }
    if (changed) this.seenStore?.set({ ...seen });
  }
  private async view(c: Cache | null): Promise<PrInboxView> {
    // The page's own PRs with people on them go into the worker's record too, so Home names who the page names.
    if (c) mergeAsked(ownAsked(c.prs, c.logins));
    const v = this.viewSync(c, await this.seen(), await this.sections());
    const reviews = await this.reviewCounts();
    return { ...v, prs: await this.withRepairs(v.prs), ...await this.whom(), ...Object.keys(reviews).length ? { reviews } : {} };
  }
  private async reviewCounts(): Promise<Record<string, number>> {
    if (!this.d.reviews) return {};
    const counts: Record<string, number> = await this.d.reviews.counts().catch(() => ({}));
    // A review of a PR the list read merged has nothing left to go to.
    const merged = (this.cache?.prs ?? []).filter(p => p.state !== "OPEN").map(p => prKeyOf(p.repo, p.number)).filter(k => counts[k]);
    if (merged.length) { await this.d.reviews.prune(merged).catch(() => undefined); for (const k of merged) delete counts[k]; }
    return counts;
  }
  /** Each tracked PR's queued repair, read now (a send or a new repair moves it between reads of GitHub). */
  private async withRepairs(prs: InboxPr[]): Promise<InboxPr[]> {
    if (!this.d.repairOf) return prs;
    return Promise.all(prs.map(async p => {
      if (!p.workspace) return p;
      const repair = await Promise.resolve(this.d.repairOf!(p.workspace, prKeyOf(p.repo, p.number))).catch(() => null);
      if (!repair && !p.repair) return p;
      const { repair: _old, ...rest } = p;
      return repair ? { ...rest, repair } : rest;
    }));
  }
  /** Whom Add reviewers asks (invariant 395): the saved lists and the newest record of a request per repository. */
  private async whom(): Promise<Pick<PrInboxView, "reviewers" | "lastAsked">> {
    const kept = await Promise.resolve(this.d.lastAsked?.()).catch(() => undefined) ?? {};
    const lastAsked: LastAsked = { ...kept };
    for (const record of [askedNow(), this.asked]) for (const [repo, a] of Object.entries(record)) if (!lastAsked[repo] || lastAsked[repo]!.at <= a.at) lastAsked[repo] = a;
    return { reviewers: reviewerConfig(), lastAsked };
  }
  private viewSync(c: Cache | null, seen: Record<string, number>, sections: PrSections): PrInboxView {
    for (const [k, o] of this.outcomes) if (cacheAge(this.now(), o.at) > 10 * 60_000) this.outcomes.delete(k);
    for (const [k, w] of this.writes) if (cacheAge(this.now(), w.at) > WRITE_KEEP_MS) this.writes.delete(k);
    return { prs: c?.prs ?? [], logins: c?.logins ?? [], seen, sections, customKeys: c?.customKeys ?? {}, customErrors: c?.customErrors ?? {}, at: c?.at ?? null, error: c?.error ?? null, waitUntil: c?.waitUntil ?? null, outcomes: Object.fromEntries(this.outcomes), reading: !!this.inflight };
  }

  /** A row as the developer's sent review left it, until GitHub's search shows a review as new (or WRITE_KEEP_MS). */
  private withReviewed(prs: InboxPr[], logins: readonly string[]): InboxPr[] {
    for (const [k, r] of this.reviewed) if (cacheAge(this.now(), r.at) > WRITE_KEEP_MS) this.reviewed.delete(k);
    if (!this.reviewed.size) return prs;
    const me = (login: string) => logins.some(l => l.toLowerCase() === login.replace(/^@/, "").toLowerCase());
    return prs.map(p => {
      const r = this.reviewed.get(prKeyOf(p.repo, p.number));
      if (!r || (p.yourReview && p.yourReview.at >= r.at)) return p;
      // The pane's review line reads the reviewers: the developer is no longer waiting there either.
      return { ...p, yourReview: r, reviewers: p.reviewers.map(x => !x.team && me(x.login) ? { ...x, state: r.state } : x) };
    });
  }

  private withWrites(prs: InboxPr[]): InboxPr[] {
    if (!this.writes.size) return prs;
    return prs.map(p => { let q = p; const key = prKeyOf(p.repo, p.number); for (const w of this.writes.values()) if (w.key === key) q = afterWrite(q, w.action, w.reviewers); return q; });
  }

  /** Opening a PR in the pane marks it read at what it showed. Per host, so every device agrees. */
  async markSeen(key: string, updatedAt: number) {
    const seen = await this.seen();
    if ((seen[key] ?? 0) >= updatedAt) return { ok: true };
    seen[key] = updatedAt; this.seenStore!.set({ ...seen });
    return { ok: true };
  }

  /** The page's gear and Add section, and `set_pr_sections`: one whole value, checked by the same rules (invariant 375). */
  async setSections(next: PrSections) {
    const parsed = checkSections(next);
    const before = await this.sections();
    this.sectionsValue = parsed; this.sectionsStore!.set(parsed);
    // A new or changed filter is one more alias in the next search: read again on the page's next ask (the page asks
    // right after the save), keeping the last read's time on screen rather than "Not read yet".
    if (filtersChanged(before, parsed) && this.cache) this.cache = { ...this.cache, stale: true };
    return parsed;
  }

  /** What one batch action would do with these keys, from the last read. */
  async plan(action: BatchKind, keys: readonly string[], reviewers?: readonly string[]): Promise<BatchPlan> {
    const v = await this.read({ wait: true });
    return batchPlan(action, keys, buildInbox({ ...inboxInputOf(v, this.now()), prs: this.withWrites(v.prs) }), reviewers);
  }
  /**
   * Runs a batch: each run in order (a merge's stack base first), one stack after another; a failure stops only its
   * own stack. Approve is pinned to each row's head. Outcomes stay on the rows (keepInPlace) for 10 minutes.
   */
  async batch(action: BatchKind, keys: readonly string[], reviewers?: string[]): Promise<{ results: { key: string; state: string; result: string; reviewers?: string[] }[]; refused: BatchPlan["refused"] }> {
    if (!BATCH_ACTIONS.includes(action)) throw new Error(`Unknown action ${action}.`);
    if (reviewers?.length && action !== "add_reviewers" && action !== "remove_reviewers") throw new Error("Reviewers go only with add_reviewers or remove_reviewers.");
    if (action === "remove_reviewers" && !reviewers?.length) throw new Error("remove_reviewers takes reviewers: the logins whose review request to take back.");
    const v = await this.read({ wait: true });
    const inbox = buildInbox({ ...inboxInputOf(v, this.now()), prs: this.withWrites(v.prs) });
    const plan = batchPlan(action, keys, inbox, reviewers);
    const results: { key: string; state: string; result: string; reviewers?: string[] }[] = [];
    const failedStacks = new Set<string>();
    // A merge acts once per stack, on the top PR it reaches: the chain base→top merges in one githubExecute.
    const targets = action === "merge" ? plan.runs.filter((r, i) => { const next = plan.runs[i + 1]; return !next || inbox.stacks.get(next.key)?.id !== inbox.stacks.get(r.key)?.id; }) : plan.runs;
    // Send fix sends each workspace's queued message once, however many of its PRs were picked.
    const sentFix = new Map<string, { state: "submitted" | "failed" | "uncertain"; result: string }>();
    for (const run of targets) {
      if (action === "send_fix") {
        const workspace = await this.d.workspaceOf(run.key).catch(() => null);
        this.outcomes.set(run.key, { action, state: "running", result: "", at: this.now() });
        const out = !workspace ? { state: "failed" as const, result: "This PR isn't in a tracked workspace." }
          : sentFix.get(workspace) ?? await (this.d.sendFix ? this.d.sendFix(workspace) : Promise.reject(new Error("Sending a fix isn't available here.")))
            .catch((e: unknown) => ({ state: "failed" as const, result: e instanceof Error ? e.message : String(e) }));
        if (workspace) sentFix.set(workspace, out);
        this.outcomes.set(run.key, { action, state: out.state, result: out.result, at: this.now() });
        results.push({ key: run.key, state: out.state, result: out.result });
        continue;
      }
      const stack = inbox.stacks.get(run.key)?.id ?? run.key;
      if (failedStacks.has(stack)) { results.push({ key: run.key, state: "failed", result: "Skipped: a PR below it failed." }); continue; }
      const chain = action === "merge" ? plan.runs.filter(r => (inbox.stacks.get(r.key)?.id ?? r.key) === stack) : [run];
      const prs = chain.map((r, i) => asPr(r.key, i ? chain[i - 1]!.key : null));
      const heads = Object.fromEntries(chain.map(r => [r.key, r.head]));
      for (const r of chain) this.outcomes.set(r.key, { action, state: "running", result: "", at: this.now() });
      const workspace = await this.d.workspaceOf(run.key).catch(() => null);
      // Add reviewers asks the run's own people: the pick, else this PR's preset (invariant 395), never one list for all.
      const logins = action === "add_reviewers" ? run.reviewers : action === "remove_reviewers" ? reviewers : undefined;
      const picked = logins?.length ? [logins] as const : [] as const;
      const out: { state: "submitted" | "failed" | "uncertain"; result: string; asked?: string[] } = await this.d.act(action, prs, heads, workspace, ...picked).catch((e: unknown) => ({ state: "failed" as const, result: e instanceof Error ? e.message : String(e) }));
      // Who was asked: what the write says it asked, else the pick (remove_reviewers takes back exactly its list).
      const who = out.asked ?? logins ?? [];
      if (action === "add_reviewers" && out.state === "submitted" && who.length) {
        const record = { logins: who, at: this.now(), key: run.key };
        this.asked[repoKey(parsePrKey(run.key)?.repo ?? "")] = record;
        mergeAsked({ [repoKey(parsePrKey(run.key)?.repo ?? "")]: record });
      }
      for (const r of chain) {
        this.outcomes.set(r.key, { action, state: out.state, result: out.result, at: this.now() });
        results.push({ key: r.key, state: out.state, result: out.result, ...(action === "add_reviewers" && out.state === "submitted" && who.length ? { reviewers: who } : {}) });
        const slot = writeSlot(action);
        if (slot && out.state === "submitted") this.writes.set(`${r.key}|${slot}`, { key: r.key, action, reviewers: who, at: this.now() });
      }
      if (out.state !== "submitted") failedStacks.add(stack);
    }
    // Read again on the next ask, keeping the last read's time on screen (never "Not read yet" after an action).
    if (this.cache) this.cache = { ...this.cache, stale: true };
    return { results, refused: plan.refused };
  }

  /**
   * The pane's read: the body as markdown, the signed URL of each image GitHub signed (bodyHTML) and the first page of
   * review threads, in one request (invariant 329: 1 point measured, the same as the description alone). Kept per
   * head and per the list's update time, so a new comment reads again and an unchanged PR doesn't.
   */
  async detail(key: string, o: { head?: string } = {}): Promise<PrDetail> {
    const lab = parsePrKey(key);
    // A merge request's pane is its description from the list; threads and files are GitHub's only for now (absent).
    if (lab && !isGithubRepo(lab.repo)) {
      // GitLab: what the list already gave (its assignees), and the branch's and workspace's issues; checks are a count.
      const mr = this.cache?.prs.find(p => prKey(p) === key);
      // A tracked merge request the list never read (the workspace sheet after a restart): read its description once.
      if (!this.bodies.has(key) && this.d.gitlab?.description) this.bodies.set(key, await this.d.gitlab.description(key));
      const body = this.bodies.get(key) ?? "";
      // Invariant 411: the project's own uploads load through glab (follow.pr-image), as GitHub's signed images do.
      return { key, body, images: gitlabImages(lab.repo, body), ...(mr ? { mine: mineOf(mr, this.cache?.logins ?? []) } : {}), threads: [], threadsTotal: 0, threadsCursor: null, reviews: [], files: [], filesTotal: 0, filesCursor: null,
        assignees: (mr?.assignees ?? []).map(login => ({ login })), linked: await this.linkedOf(key, mr?.headRef ?? "", []), checks: [], checksTotal: 0 };
    }
    const ref = this.githubRef(key);
    const known = this.cache?.prs.find(p => p.repo === ref.repo && p.number === ref.number);
    const kept = this.details.get(key);
    // A PR the list doesn't show (opened by its link) keeps its read for the page's own cadence.
    // A check finishing moves neither the head nor the PR's update time, so a read holding a running check is kept only
    // for the page's cadence (OPEN_MS); a settled one is kept until the head or update time moves (invariant 376).
    const fresh = kept && cacheAge(this.now(), kept.at) < OPEN_MS;
    const settled = kept && !kept.value.checks.some(c => c.state === "running");
    // The caller's head wins (invariant 377): the workspace can see a push the list hasn't read yet.
    if (kept && (!o.head || kept.head === o.head) && (known ? kept.head === known.headSha && kept.updatedAt === known.updatedAt && (settled || fresh) : fresh)) return { ...kept.value, linked: await this.linkedOf(key, kept.branch, kept.closing) };
    const reply = await this.d.repoApi.graphql(ref.repo, detailQuery(ref.number), ref.vars);
    const pr = reply?.data?.repository?.pullRequest;
    if (!pr) throw new Error(`${changeNoun([ref.repo]).site} didn't return ${refOf(ref.repo, ref.number)}.`);
    const threads = threadsOf(pr.reviewThreads);
    const reviews = reviewsOf(pr.submitted);
    const { closing, ...facts } = factsOf(pr);
    const branch = String(pr.headRefName ?? known?.headRef ?? "");
    const value: PrDetail = { key, body: String(pr.body ?? ""), images: signedImages(String(pr.body ?? ""), String(pr.bodyHTML ?? "")), ...threads, reviews, ...filesOf(pr.files), ...facts, linked: await this.linkedOf(key, branch, closing),
      ...(typeof pr.viewerDidAuthor === "boolean" ? { mine: pr.viewerDidAuthor } : {}) };
    this.details.set(key, { head: String(pr.headRefOid ?? ""), updatedAt: known?.updatedAt ?? 0, at: this.now(), value, branch, closing, pending: pendingOf(pr) });
    if (this.details.size > 50) this.details.delete(this.details.keys().next().value!);
    return value;
  }
  /**
   * The pane's Linked (invariant 376): the issues the PR closes, its branch's Linear keys and its workspace's linked
   * issues, from linked.json (a file read, never a request). Read on every pane read, so a link made since shows.
   */
  private async linkedOf(key: string, branch: string, closing: PrIssueLink[]): Promise<PrIssueLink[]> {
    const file = await this.d.linkedFile?.().catch(() => null) ?? null;
    const workspace = await this.d.workspaceOf(key).catch(() => null);
    return prIssueLinks({ file, workspace, branch, closing });
  }
  /**
   * The description and the developer's pending github.com review the pane last read (no request), for the review
   * box (server/pr-review.ts); null when nothing is kept.
   */
  kept(key: string): { body: string; pending: PendingReview | null } | null {
    const k = this.details.get(key);
    return k ? { body: k.value.body, pending: k.pending } : null;
  }
  /** After a review is sent: the pane reads again (the review is in the conversation) and so does the list. */
  reviewSent(key: string, event?: ReviewEvent) {
    this.details.delete(key);
    if (event) this.reviewed.set(key, { state: REVIEW_STATE[event], at: this.now() });
    if (this.cache) this.cache = { ...this.cache, stale: true, prs: this.withReviewed(this.cache.prs, this.cache.logins) };
  }
  /** The next page of a PR's review threads, on ask only (the pane's "Show more", pr_detail's threads_after). */
  async threadsPage(key: string, after: string): Promise<Pick<PrDetail, "threads" | "threadsTotal" | "threadsCursor">> {
    const ref = this.githubRef(key);
    const reply = await this.d.repoApi.graphql(ref.repo, threadsQuery(ref.number), { ...ref.vars, after });
    const pr = reply?.data?.repository?.pullRequest;
    if (!pr) throw new Error(`${changeNoun([ref.repo]).site} didn't return ${refOf(ref.repo, ref.number)}.`);
    const page = threadsOf(pr.reviewThreads);
    const kept = this.details.get(key);
    if (kept) kept.value = { ...kept.value, threads: [...kept.value.threads.filter(t => !page.threads.some(n => n.id === t.id)), ...page.threads], threadsCursor: page.threadsCursor };
    return page;
  }
  /** The next page of a PR's changed files, on ask only (the pane's "Show more files", pr_detail's files_after). */
  async filesPage(key: string, after: string): Promise<Pick<PrDetail, "files" | "filesTotal" | "filesCursor">> {
    const ref = this.githubRef(key);
    const reply = await this.d.repoApi.graphql(ref.repo, filesQuery(ref.number), { ...ref.vars, filesAfter: after });
    const pr = reply?.data?.repository?.pullRequest;
    if (!pr) throw new Error(`${changeNoun([ref.repo]).site} didn't return ${refOf(ref.repo, ref.number)}.`);
    const page = filesOf(pr.files);
    const kept = this.details.get(key);
    if (kept) kept.value = { ...kept.value, files: [...kept.value.files.filter(f => !page.files.some(n => n.path === f.path)), ...page.files], filesCursor: page.filesCursor };
    return page;
  }
  /**
   * One changed file's patch, read when the file opens (invariant 331, `pr-files-ride-the-description-read`): the REST
   * files page that holds it (100 files a page, the same order as the list), read once for the PR's head and kept, so
   * every other file on that page opens without a read. Only a file the PR's read listed; nothing is read otherwise.
   */
  async patch(key: string, path: string): Promise<PrPatch> {
    const ref = this.githubRef(key);
    let d = this.details.get(key)?.value ?? await this.detail(key);
    let index = d.files.findIndex(f => f.path === path);
    for (let pages = 0; index < 0 && d.filesCursor && pages < 30; pages++) {
      await this.filesPage(key, d.filesCursor);
      d = this.details.get(key)!.value; index = d.files.findIndex(f => f.path === path);
    }
    const noun = changeNoun([ref.repo]);
    if (index < 0) throw new Error(`That file isn't in ${refOf(ref.repo, ref.number)} any more. Read the ${noun.short} again.`);
    if (!this.d.repoApi.rest) throw new Error(`${noun.site} patches can't be read here.`);
    const head = this.details.get(key)!.head;
    let kept = this.patches.get(key);
    if (!kept || kept.head !== head) { kept = { head, pages: new Map() }; this.patches.set(key, kept); if (this.patches.size > 20) this.patches.delete(this.patches.keys().next().value!); }
    const last = Math.max(1, Math.ceil(Math.max(d.filesTotal, d.files.length) / FILES_PAGE));
    const first = Math.floor(index / FILES_PAGE) + 1;
    // The page the list order puts it on first; GitHub's REST order is the same, so the others are a fallback.
    for (const page of [first, ...Array.from({ length: Math.min(last, 30) }, (_, i) => i + 1).filter(p => p !== first)]) {
      let got = kept.pages.get(page);
      if (!got) {
        const rows = await this.d.repoApi.rest(ref.repo, `repos/${ref.repo}/pulls/${ref.number}/files?per_page=${FILES_PAGE}&page=${page}`);
        got = new Map((Array.isArray(rows) ? rows : []).filter((r: Node) => r && typeof r.filename === "string").map((r: Node) => [String(r.filename), typeof r.patch === "string" ? r.patch : null] as const));
        kept.pages.set(page, got);
      }
      if (got.has(path)) {
        const patch = got.get(path) ?? null;
        return { key, path, patch, why: patch === null ? `${noun.site} shows no patch for this file (binary, or too large to show). Open it on ${noun.site}.` : null };
      }
    }
    throw new Error(`${noun.site} didn't return ${path} for ${refOf(ref.repo, ref.number)}. Read the ${noun.short} again.`);
  }
  private githubRef(key: string) {
    const ref = parsePrKey(key);
    if (!ref || !isGithubRepo(ref.repo)) throw new Error("Threads and files aren't read for GitLab merge requests yet; open it on GitLab.");
    const [owner, name] = ref.repo.split("/");
    return { ...ref, vars: { owner: owner!, name: name! } };
  }

  /**
   * A thread of this PR that the pane's read returned (invariant 330, `a-thread-write-names-a-thread-it-read`): the
   * kept read, else the first page read fresh, else the next pages GitHub has. Never a guess from an id alone.
   */
  private async threadOf(key: string, id: string): Promise<ReviewThread> {
    let d = this.details.get(key)?.value ?? await this.detail(key);
    let found = d.threads.find(t => t.id === id);
    for (let pages = 0; !found && d.threadsCursor && pages < 10; pages++) {
      await this.threadsPage(key, d.threadsCursor);
      d = this.details.get(key)!.value; found = d.threads.find(t => t.id === id);
    }
    if (!found) throw new Error(`That thread isn't on ${prRef(key)} any more. Read the ${changeNoun([parsePrKey(key)?.repo ?? ""]).short} again.`);
    return found;
  }
  /** Why an agent can't take this action here, by the repository's Review comments setting; null for the developer. */
  private agentBlocked(key: string, actor: Actor): string | null {
    if (actor.kind !== "agent") return null;
    const repo = parsePrKey(key)?.repo ?? "";
    const mode = this.d.reviewComments?.(repo) ?? "reply";
    return mode === "reply" ? null
      : `Review comments for ${repo} are left to people (Settings → Following → Shipping PRs → Review comments: ${mode === "fix" ? "Fix only" : "Off"}), so an agent doesn't reply or resolve there.`;
  }
  /** What a thread action would do: the thread as read, the change and any refusal (the dry run; writes nothing). */
  async threadPlan(key: string, id: string, action: ThreadAction, body: string | undefined, actor: Actor): Promise<ThreadPlan> {
    const t = await this.threadOf(key, id);
    const last = t.comments.at(-1);
    return {
      key, thread: id, where: threadWhere(t), action, resolved: t.resolved,
      last: last ? { author: last.author, text: last.body.length > 280 ? `${last.body.slice(0, 280)}…` : last.body } : null,
      ...(action === "reply" ? { body: body ?? "" } : {}),
      refused: this.agentBlocked(key, actor) ?? threadRefusal(t, action) ?? (action === "reply" && !body?.trim() ? "Write a reply first." : null),
    };
  }
  /**
   * Replies to, resolves or unresolves one thread (the pane's buttons, and pr_reply / pr_resolve once confirmed). A
   * resolve that changes nothing writes nothing. The kept read takes the result, so the pane redraws without a read,
   * and the list reads again on its next ask (the row's threads column).
   */
  async threadAct(key: string, id: string, action: ThreadAction, body: string | undefined, actor: Actor): Promise<ReviewThread> {
    const blocked = this.agentBlocked(key, actor);
    if (blocked) throw new Error(blocked);
    const text = (body ?? "").trim();
    if (action === "reply" && !text) throw new Error("Write a reply first.");
    if (text.length > REPLY_MAX) throw new Error(`A reply here is at most ${REPLY_MAX} characters.`);
    const t = await this.threadOf(key, id);
    const why = threadRefusal(t, action);
    if (why) throw new Error(why);
    if ((action === "resolve" && t.resolved) || (action === "unresolve" && !t.resolved)) return t;
    const repo = parsePrKey(key)!.repo;
    let next: ReviewThread;
    if (action === "reply") {
      const reply = await this.d.repoApi.graphql(repo, REPLY_MUTATION, { thread: id, body: text });
      const c = reply?.data?.addPullRequestReviewThreadReply?.comment;
      if (!c) throw new Error(firstError(reply) ?? `${changeNoun([repo]).site} didn't take the reply.`);
      next = { ...t, comments: [...t.comments, commentOf(c)] };
    } else {
      const field = action === "resolve" ? "resolveReviewThread" : "unresolveReviewThread";
      const reply = await this.d.repoApi.graphql(repo, action === "resolve" ? RESOLVE_MUTATION : UNRESOLVE_MUTATION, { thread: id });
      const th = reply?.data?.[field]?.thread;
      if (!th || typeof th.isResolved !== "boolean") throw new Error(firstError(reply) ?? `${changeNoun([repo]).site} didn't confirm it.`);
      next = { ...t, resolved: th.isResolved };
    }
    const kept = this.details.get(key);
    if (kept) kept.value = { ...kept.value, threads: kept.value.threads.map(x => x.id === id ? next : x) };
    // Read again on the next ask, keeping the last read's time on screen (never "Not read yet" after an action).
    if (this.cache) this.cache = { ...this.cache, stale: true };
    return next;
  }

  /** One signed description image as a data: URL: only GitHub's signed hosts, only image bytes, at most 5 MB. Nothing is stored. */
  async image(url: string): Promise<{ dataUrl: string }> {
    let u: URL; try { u = new URL(url); } catch { throw new Error("Not an image link."); }
    // A GitLab project's upload on a host Follow-up follows (invariant 411): read through glab, the same caps.
    const hosts = !SIGNED_HOSTS.includes(u.hostname) && this.d.gitlab?.image ? new Set((await this.d.gitlab.hosts()).map(h => h.toLowerCase())) : null;
    const lab = hosts ? gitlabUploadOfUrl(url, h => hosts.has(h.toLowerCase())) : null;
    if (!lab && (u.protocol !== "https:" || !SIGNED_HOSTS.includes(u.hostname))) throw new Error("Only images GitHub signed or a GitLab project's uploads load here; open the others in the browser.");
    let bytes: Uint8Array;
    if (lab) bytes = await this.d.gitlab!.image!(lab.host, lab.api, MAX_IMAGE_BYTES).catch((e: unknown) => { throw new Error(`GitLab didn't give the image: ${(e as Error).message}`); });
    else {
      const response = await (this.d.fetchImage ?? fetch)(u.toString(), { redirect: "error" });
      if (!response.ok) throw new Error(`GitHub answered ${response.status} for the image.`);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("The image is over 5 MB.");
    const type = sniffImageType(bytes.subarray(0, 16));
    if (!type) throw new Error("That link isn't an image.");
    return { dataUrl: `data:${type};base64,${Buffer.from(bytes).toString("base64")}` };
  }
  async flush() { await this.persisting; await Promise.all([this.seenStore?.flush(), this.sectionsStore?.flush(), this.savedStore?.flush()]); }
  async close() { await this.flush().catch(() => undefined); }
}


const FILE_FIELDS = "totalCount pageInfo { hasNextPage endCursor } nodes { path additions deletions changeType }";
const THREAD_FIELDS = `totalCount pageInfo { hasNextPage endCursor } nodes { id isResolved isOutdated path line viewerCanReply viewerCanResolve viewerCanUnresolve
      comments(first: ${THREAD_COMMENTS}) { totalCount nodes { id body createdAt url author { login ... on User { name } } } } }`;
const filesQuery = (number: number) => `query($owner: String!, $name: String!, $filesAfter: String!) { repository(owner: $owner, name: $name) { pullRequest(number: ${Math.trunc(number)}) {
  files(first: ${FILES_PAGE}, after: $filesAfter) { ${FILE_FIELDS} } } } }`;
const threadsQuery = (number: number) => `query($owner: String!, $name: String!, $after: String!) { repository(owner: $owner, name: $name) { pullRequest(number: ${Math.trunc(number)}) {
  reviewThreads(first: ${THREADS_PAGE}, after: $after) { ${THREAD_FIELDS} } } } }`;
const COMMENT_FIELDS = "id body createdAt url author { login ... on User { name } }";
const REPLY_MUTATION = `mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) { comment { ${COMMENT_FIELDS} } } }`;
const RESOLVE_MUTATION = "mutation($thread: ID!) { resolveReviewThread(input: { threadId: $thread }) { thread { id isResolved } } }";
const UNRESOLVE_MUTATION = "mutation($thread: ID!) { unresolveReviewThread(input: { threadId: $thread }) { thread { id isResolved } } }";

const firstError = (reply: Node): string | null => { const m = reply?.errors?.[0]?.message; return typeof m === "string" && m ? m : null; };
function commentOf(c: Node): ReviewThread["comments"][number] {
  const login = c.author?.login ?? "ghost";
  return { id: String(c.id ?? ""), author: login, ...(c.author?.name ? { name: String(c.author.name) } : {}), body: String(c.body ?? ""), at: ms(c.createdAt), url: String(c.url ?? "") };
}
/** Sent reviews with words, oldest first (invariant 386); a body is kept up to REVIEW_BODY_MAX. */
export function reviewsOf(conn: Node | undefined): SubmittedReview[] {
  const STATE: Record<string, SubmittedReview["state"]> = { APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", COMMENTED: "commented", DISMISSED: "dismissed" };
  return (conn?.nodes ?? []).filter((n: Node) => n && typeof n.id === "string" && STATE[n.state] && String(n.body ?? "").trim()).map((n: Node) => ({
    id: n.id, author: String(n.author?.login ?? "ghost"), ...(n.author?.name ? { name: String(n.author.name) } : {}), state: STATE[n.state]!,
    body: String(n.body).slice(0, REVIEW_BODY_MAX), at: ms(n.submittedAt), url: String(n.url ?? ""),
  })).sort((a: SubmittedReview, b: SubmittedReview) => a.at - b.at);
}
/** One page of review threads as the pane's. */
export function threadsOf(conn: Node | undefined): Pick<PrDetail, "threads" | "threadsTotal" | "threadsCursor"> {
  const threads: ReviewThread[] = (conn?.nodes ?? []).filter((n: Node) => n && typeof n.id === "string").map((n: Node) => {
    const comments = (n.comments?.nodes ?? []).map(commentOf);
    return {
      id: n.id, path: String(n.path ?? ""), line: typeof n.line === "number" ? n.line : null, resolved: !!n.isResolved, outdated: !!n.isOutdated,
      canReply: !!n.viewerCanReply, canResolve: !!n.viewerCanResolve, canUnresolve: !!n.viewerCanUnresolve,
      comments, more: Math.max(0, (Number(n.comments?.totalCount) || comments.length) - comments.length),
    };
  });
  return { threads, threadsTotal: Number(conn?.totalCount) || threads.length, threadsCursor: conn?.pageInfo?.hasNextPage ? String(conn.pageInfo.endCursor ?? "") || null : null };
}

/** GitHub's changeType as the pane's word (DELETED reads "removed", as REST says it). */
const CHANGE: Record<string, PrFile["change"]> = { ADDED: "added", MODIFIED: "modified", DELETED: "removed", RENAMED: "renamed", COPIED: "copied", CHANGED: "changed" };
/** One page of changed files as the pane's. */
export function filesOf(conn: Node | undefined): Pick<PrDetail, "files" | "filesTotal" | "filesCursor"> {
  const files: PrFile[] = (conn?.nodes ?? []).filter((n: Node) => n && typeof n.path === "string").map((n: Node) => ({
    path: n.path, change: CHANGE[String(n.changeType)] ?? (FILE_CHANGES.includes(n.changeType) ? n.changeType : "changed"), additions: Number(n.additions) || 0, deletions: Number(n.deletions) || 0,
  }));
  return { files, filesTotal: Number(conn?.totalCount) || files.length, filesCursor: conn?.pageInfo?.hasNextPage ? String(conn.pageInfo.endCursor ?? "") || null : null };
}

/** A page PR as the Pr record PrActions reads fresh (observe fills its snapshot). */
export function asPr(key: string, parent: string | null): Pr {
  const ref = parsePrKey(key)!;
  return { key, repo: ref.repo, number: ref.number, stack: "Pull requests page", parent, disposition: null, snapshot: null, error: null };
}

/** A merge request's description images that are its project's uploads, by source as written → their GitLab link (invariant 411). */
export function gitlabImages(repo: string, body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)|<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    const src = m[1] ?? m[2]!; const up = gitlabUpload(repo, src);
    if (up && !(src in out)) out[src] = up.url;
  }
  return out;
}
/**
 * Pairs each image in the markdown body with the URL GitHub put in bodyHTML for it, in order. Only signed hosts are
 * kept; when the counts differ (an image GitHub dropped), nothing is paired, so nothing is fetched by a guess.
 */
export function signedImages(body: string, html: string): Record<string, string> {
  const inBody = [...body.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)|<img\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m => m[1] ?? m[2]!);
  const inHtml = [...html.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m => m[1]!.replace(/&amp;/g, "&"));
  if (!inBody.length || inBody.length !== inHtml.length) return {};
  const out: Record<string, string> = {};
  inBody.forEach((src, i) => { try { if (SIGNED_HOSTS.includes(new URL(inHtml[i]!).hostname)) out[src] = inHtml[i]!; } catch { /* not a URL */ } });
  return out;
}

async function readJson<T>(path: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  try { const parsed = schema.safeParse(JSON.parse(await readFile(path, "utf8"))); return parsed.success ? parsed.data : structuredClone(fallback); }
  catch { return structuredClone(fallback); }
}
