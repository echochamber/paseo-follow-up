import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { cacheAge } from "../shared/cache-age";
import { isGithubOff } from "../shared/github-setup";
import { sniffImageType, MAX_IMAGE_BYTES } from "../shared/images";
import { isGithubRepo, parsePrKey, prKeyOf } from "../shared/forge";
import type { Pr } from "../shared/model";
import {
  BATCH_ACTIONS, EMPTY_SECTIONS, batchPlan, buildInbox, prSectionsSchema,
  type BatchKind, type BatchPlan, type InboxPr, type PrSections, type Reviewer, type PrInboxView, type PrDetail,
} from "../shared/pr-inbox";
import { WriteBehind } from "./write-behind";
import type { InboxAction } from "./pr-actions";

/**
 * The Pull requests page's reads (docs/prs.md#the-pull-requests-page). One GraphQL request per gh account holds every
 * open PR the developer is on, their merged ones of the last day, the review-requested keys and one alias per custom
 * section (2 points measured). Nothing is read until the page or its badge asks (invariant 328,
 * `the-pr-page-reads-only-when-asked`): no timer of its own, no read at start-up, and with the feature off nothing.
 */

type Node = Record<string, any>;
export type AccountApi = { accounts(): Promise<string[]>; graphqlAs?(account: string | null, query: string, variables: Record<string, unknown>): Promise<Node> };
export type RepoApi = { graphql(repo: string, query: string, variables: Record<string, string>): Promise<Node> };

/** A fresh read while the page is open: the engine's settled-PR cadence. */
export const OPEN_MS = 60_000;
/** The badge's read once the page was opened since start-up. */
export const BADGE_MS = 10 * 60_000;
/** Read marks older than this, for a PR no longer on the page, are pruned. */
const SEEN_KEEP_MS = 30 * 24 * 3600_000;
/** Below this share of the account's limit the page stops reading until GitHub's reset (invariant 60's reserve). */
const RESERVE = 0.2;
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
  latestReviews(first: 20) { nodes { state submittedAt author { __typename login ... on User { name } } } }
  reviewThreads(first: 50) { totalCount nodes { isResolved comments(last: 1) { nodes { author { login } } } } }
  labels(first: 10) { nodes { name } }`;

const KEY_FIELDS = "nodes { ... on PullRequest { number repository { nameWithOwner } } }";

/**
 * A PR's description. The number is written into the query, never a variable: `RepoApi.graphql` sends every variable
 * as a string (`gh api -f`, and the REST client the same values), and GitHub refuses "631" for an `Int!`.
 */
export const detailQuery = (number: number) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequest(number: ${Math.trunc(number)}) { body bodyHTML headRefOid } } }`;

/** The one request: open PRs, merged ones since `since`, the review-requested keys and each custom section's keys. */
export function searchQuery(customs: readonly { id: string; filter: string }[]): string {
  const custom = customs.map((c, i) => `c${i}: search(type: ISSUE_ADVANCED, query: $c${i}, first: 100) { ${KEY_FIELDS} }`).join("\n  ");
  const vars = customs.map((_, i) => `, $c${i}: String!`).join("");
  return `query($open: String!, $merged: String!, $requested: String!${vars}) {
  viewer { login }
  rateLimit { cost remaining limit resetAt }
  open: search(type: ISSUE_ADVANCED, query: $open, first: 100) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
  merged: search(type: ISSUE_ADVANCED, query: $merged, first: 30) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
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
    decision,
    checks: { state: failed ? "failed" : running ? "running" : passed ? "passed" : "none", passed, failed, running, failedNames },
    mergeable: n.mergeable === "CONFLICTING" || merge === "DIRTY" ? "conflicts" : merge === "BEHIND" ? "behind" : merge === "CLEAN" || merge === "HAS_HOOKS" || merge === "UNSTABLE" ? "clean" : "blocked",
    ...(blockedBy ? { blockedBy } : {}),
    canMerge: ["WRITE", "MAINTAIN", "ADMIN"].includes(n.repository.viewerPermission),
    autoMerge: !!n.autoMergeRequest, inQueue: !!n.isInMergeQueue,
    labels: (n.labels?.nodes ?? []).map((l: Node) => String(l.name)),
  };
}

type Cache = { prs: InboxPr[]; logins: string[]; customKeys: Record<string, string[]>; at: number; error: string | null; waitUntil: number | null };
type Outcome = PrInboxView["outcomes"][string];

export type PrInboxDeps = {
  dir: string;
  api: AccountApi;
  repoApi: RepoApi;
  now?: () => number;
  /** The tracked workspace that owns a PR key, if any: its actions go through that workspace (invariant 327). */
  workspaceOf: (key: string) => Promise<string | null>;
  /** The feature's switch: off reads nothing (invariant 242, 328). */
  on: () => boolean | Promise<boolean>;
  /** Runs one action on a chain (base first): the workspace's own path for a tracked PR, else PrActions.inboxAct. */
  act: (action: InboxAction, chain: Pr[], heads: Record<string, string>, workspace: string | null) => Promise<{ state: "submitted" | "failed" | "uncertain"; result: string }>;
  fetchImage?: typeof fetch;
  /** Whether the host has somewhere the page lists from (GitHub signed in). False reads nothing and isn't offered. */
  listable?: () => boolean | Promise<boolean>;
};

export class PrInbox {
  private cache: Cache | null = null;
  private inflight: Promise<Cache> | null = null;
  /** Whether the page was opened since start-up: only then does the badge read on its own (invariant 328). */
  private opened = false;
  private outcomes = new Map<string, Outcome>();
  private details = new Map<string, { head: string; value: PrDetail }>();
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
  private async listable(): Promise<boolean> { try { return await (this.d.listable?.() ?? true); } catch { return true; } }
  async read(o: { fresh?: boolean; wait?: boolean } = {}): Promise<PrInboxView> {
    if (!await this.d.on()) return this.view(null);
    if (!await this.listable()) return { ...await this.view(null), listable: false };
    this.opened = true;
    const c = this.cache;
    const due = !c || o.fresh || cacheAge(this.now(), c.at) >= OPEN_MS;
    if (!due) return this.view(c);
    const search = this.search();
    if (o.wait) return this.view(await search);
    search.catch(() => undefined);
    return this.view(c);
  }
  /** The badge's read: the cache only, refreshed every BADGE_MS once the page was opened since start-up. */
  async badge(): Promise<PrInboxView> {
    if (!await this.d.on()) return this.view(null);
    if (!await this.listable()) return { ...await this.view(null), listable: false };
    const c = this.cache;
    // Never waits: a due search starts and the next badge read takes it.
    if (this.opened && (!c || cacheAge(this.now(), c.at) >= BADGE_MS)) this.search().catch(() => undefined);
    return this.view(c);
  }
  /** The last read, without reading (the ranker and the Overseer). */
  last(): PrInboxView | null { return this.cache ? this.viewSync(this.cache, {}, EMPTY_SECTIONS) : null; }

  private search(): Promise<Cache> {
    if (this.cache?.waitUntil && this.cache.waitUntil > this.now()) return Promise.resolve(this.cache);
    return this.inflight ??= this.searchNow().finally(() => { this.inflight = null; });
  }
  private async searchNow(): Promise<Cache> {
    const prev = this.cache;
    try {
      if (!this.d.api.graphqlAs) throw new Error("GitHub search isn't available here.");
      const accounts = await this.d.api.accounts().catch(e => { if (isGithubOff(e)) throw e; return [] as string[]; });
      const customs = (await this.sections()).custom;
      const since = this.now() - 24 * 3600_000;
      const replies: Node[] = [];
      for (const account of accounts.length ? accounts : [null]) {
        this.stats.searches++;
        replies.push(await this.d.api.graphqlAs(account, searchQuery(customs), searchVariables(customs, since)));
      }
      const logins = [...new Set(replies.map(r => r?.data?.viewer?.login).filter((l): l is string => typeof l === "string"))];
      const requested = new Set(replies.flatMap(r => (r?.data?.requested?.nodes ?? []).map(keyOf)).filter((k): k is string => !!k));
      const byKey = new Map<string, InboxPr>();
      for (const r of replies) for (const n of [...r?.data?.open?.nodes ?? [], ...r?.data?.merged?.nodes ?? []]) {
        const p = parsePrNode(n, logins, requested);
        if (p && isGithubRepo(p.repo) && !byKey.has(prKeyOf(p.repo, p.number))) byKey.set(prKeyOf(p.repo, p.number), p);
      }
      const prs = [...byKey.values()];
      for (const p of prs) { const w = await this.d.workspaceOf(prKeyOf(p.repo, p.number)).catch(() => null); if (w) p.workspace = w; }
      const customKeys = Object.fromEntries(customs.map((c, i) => [c.id, [...new Set(replies.flatMap(r => (r?.data?.[`c${i}`]?.nodes ?? []).map(keyOf)).filter((k): k is string => !!k))]]));
      const low = replies.map(r => r?.data?.rateLimit).find(rl => rl && typeof rl.remaining === "number" && typeof rl.limit === "number" && rl.remaining < rl.limit * RESERVE);
      const errors = replies.flatMap(r => r?.errors ?? []).map((e: Node) => String(e?.message ?? "")).filter(Boolean);
      this.cache = { prs, logins, customKeys, at: this.now(), error: !prs.length && errors.length ? errors[0]! : null, waitUntil: low ? Date.parse(low.resetAt) || this.now() + 3_600_000 : null };
      void this.prune(prs);
    } catch (error) {
      const e = error as { rateLimited?: boolean; resetAt?: number; message?: string };
      const message = isGithubOff(error) ? "GitHub isn't set up on this host. Sign in with gh auth login to see your pull requests." : e?.rateLimited ? "GitHub limit low" : e?.message ?? String(error);
      this.cache = { prs: prev?.prs ?? [], logins: prev?.logins ?? [], customKeys: prev?.customKeys ?? {}, at: this.now(), error: message, waitUntil: e?.rateLimited ? e.resetAt ?? this.now() + 600_000 : null };
    }
    return this.cache;
  }
  private async prune(prs: InboxPr[]) {
    const seen = await this.seen(); const keys = new Set(prs.map(p => prKeyOf(p.repo, p.number)));
    let changed = false;
    for (const [k, at] of Object.entries(seen)) if (!keys.has(k) && cacheAge(this.now(), at) > SEEN_KEEP_MS) { delete seen[k]; changed = true; }
    if (changed) this.seenStore?.set({ ...seen });
  }
  private async view(c: Cache | null): Promise<PrInboxView> { return this.viewSync(c, await this.seen(), await this.sections()); }
  private viewSync(c: Cache | null, seen: Record<string, number>, sections: PrSections): PrInboxView {
    for (const [k, o] of this.outcomes) if (cacheAge(this.now(), o.at) > 10 * 60_000) this.outcomes.delete(k);
    return { prs: c?.prs ?? [], logins: c?.logins ?? [], seen, sections, customKeys: c?.customKeys ?? {}, at: c?.at ?? null, error: c?.error ?? null, waitUntil: c?.waitUntil ?? null, outcomes: Object.fromEntries(this.outcomes), reading: !!this.inflight };
  }

  /** Opening a PR in the pane marks it read at what it showed. Per host, so every device agrees. */
  async markSeen(key: string, updatedAt: number) {
    const seen = await this.seen();
    if ((seen[key] ?? 0) >= updatedAt) return { ok: true };
    seen[key] = updatedAt; this.seenStore!.set({ ...seen });
    return { ok: true };
  }

  async setSections(next: PrSections) {
    const parsed = prSectionsSchema.parse(next);
    const ids = parsed.custom.map(c => c.id);
    if (new Set(ids).size !== ids.length) throw new Error("Two custom sections have the same id.");
    const before = await this.sections();
    this.sectionsValue = parsed; this.sectionsStore!.set(parsed);
    // A new or changed filter is one more alias in the next search: read again on the page's next ask.
    if (JSON.stringify(before.custom) !== JSON.stringify(parsed.custom) && this.cache) this.cache = { ...this.cache, at: 0 };
    return parsed;
  }

  /** What one batch action would do with these keys, from the last read. */
  async plan(action: BatchKind, keys: readonly string[]): Promise<BatchPlan> {
    const v = await this.read({ wait: true });
    return batchPlan(action, keys, buildInbox({ prs: v.prs, logins: v.logins, now: this.now() }));
  }
  /**
   * Runs a batch: each run in order (a merge's stack base first), one stack after another; a failure stops only its
   * own stack. Approve is pinned to each row's head. Outcomes stay on the rows (keepInPlace) for 10 minutes.
   */
  async batch(action: BatchKind, keys: readonly string[]): Promise<{ results: { key: string; state: string; result: string }[]; refused: BatchPlan["refused"] }> {
    if (!BATCH_ACTIONS.includes(action)) throw new Error(`Unknown action ${action}.`);
    const v = await this.read({ wait: true });
    const inbox = buildInbox({ prs: v.prs, logins: v.logins, now: this.now() });
    const plan = batchPlan(action, keys, inbox);
    const results: { key: string; state: string; result: string }[] = [];
    const failedStacks = new Set<string>();
    // A merge acts once per stack, on the top PR it reaches: the chain base→top merges in one githubExecute.
    const targets = action === "merge" ? plan.runs.filter((r, i) => { const next = plan.runs[i + 1]; return !next || inbox.stacks.get(next.key)?.id !== inbox.stacks.get(r.key)?.id; }) : plan.runs;
    for (const run of targets) {
      const stack = inbox.stacks.get(run.key)?.id ?? run.key;
      if (failedStacks.has(stack)) { results.push({ key: run.key, state: "failed", result: "Skipped: a PR below it failed." }); continue; }
      const chain = action === "merge" ? plan.runs.filter(r => (inbox.stacks.get(r.key)?.id ?? r.key) === stack) : [run];
      const prs = chain.map((r, i) => asPr(r.key, i ? chain[i - 1]!.key : null));
      const heads = Object.fromEntries(chain.map(r => [r.key, r.head]));
      for (const r of chain) this.outcomes.set(r.key, { action, state: "running", result: "", at: this.now() });
      const workspace = await this.d.workspaceOf(run.key).catch(() => null);
      const out = await this.d.act(action, prs, heads, workspace).catch((e: unknown) => ({ state: "failed" as const, result: e instanceof Error ? e.message : String(e) }));
      for (const r of chain) { this.outcomes.set(r.key, { action, state: out.state, result: out.result, at: this.now() }); results.push({ key: r.key, state: out.state, result: out.result }); }
      if (out.state !== "submitted") failedStacks.add(stack);
    }
    if (this.cache) this.cache = { ...this.cache, at: 0 };
    return { results, refused: plan.refused };
  }

  /** The pane's description: the body as markdown, with the signed URL of each image GitHub signed (bodyHTML). Kept per head. */
  async detail(key: string): Promise<PrDetail> {
    const ref = parsePrKey(key);
    if (!ref || !isGithubRepo(ref.repo)) throw new Error("Only GitHub pull requests have a description here.");
    const known = this.cache?.prs.find(p => p.repo === ref.repo && p.number === ref.number);
    const kept = this.details.get(key);
    if (kept && known && kept.head === known.headSha) return kept.value;
    const [owner, name] = ref.repo.split("/");
    const reply = await this.d.repoApi.graphql(ref.repo, detailQuery(ref.number), { owner: owner!, name: name! });
    const pr = reply?.data?.repository?.pullRequest;
    if (!pr) throw new Error("GitHub didn't return this pull request.");
    const value: PrDetail = { key, body: String(pr.body ?? ""), images: signedImages(String(pr.body ?? ""), String(pr.bodyHTML ?? "")) };
    this.details.set(key, { head: String(pr.headRefOid ?? ""), value });
    if (this.details.size > 50) this.details.delete(this.details.keys().next().value!);
    return value;
  }

  /** One signed description image as a data: URL: only GitHub's signed hosts, only image bytes, at most 5 MB. Nothing is stored. */
  async image(url: string): Promise<{ dataUrl: string }> {
    let u: URL; try { u = new URL(url); } catch { throw new Error("Not an image link."); }
    if (u.protocol !== "https:" || !SIGNED_HOSTS.includes(u.hostname)) throw new Error("Only images GitHub signed load here; open the others in the browser.");
    const response = await (this.d.fetchImage ?? fetch)(u.toString(), { redirect: "error" });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for the image.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("The image is over 5 MB.");
    const type = sniffImageType(bytes.subarray(0, 16));
    if (!type) throw new Error("That link isn't an image.");
    return { dataUrl: `data:${type};base64,${Buffer.from(bytes).toString("base64")}` };
  }
  async flush() { await Promise.all([this.seenStore?.flush(), this.sectionsStore?.flush()]); }
  async close() { await this.flush().catch(() => undefined); }
}


/** A page PR as the Pr record PrActions reads fresh (observe fills its snapshot). */
export function asPr(key: string, parent: string | null): Pr {
  const ref = parsePrKey(key)!;
  return { key, repo: ref.repo, number: ref.number, stack: "Pull requests page", parent, disposition: null, snapshot: null, error: null };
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
