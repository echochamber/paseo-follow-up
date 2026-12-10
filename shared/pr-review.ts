/**
 * A review written on a PR's description (docs/prs.md#reviews-on-the-description, invariants 384 and 385): comments on
 * quoted text of the description, kept per host until the developer (or an agent, planned) sends them as one GitHub
 * review with a verdict. GitHub has no thread for text outside the diff, so each comment becomes a quoted section of
 * the review's body, under the summary (design option A, 2026-12-10).
 *
 * Pure: the quote selector, the body GitHub gets, the refusals, the words and the agent's view. The store and the
 * GitHub calls are server/pr-review.ts; the pane is client/pr-review.tsx.
 */
import { z } from "zod";
import { markdownText } from "./markdown";
import { bodyMarkdown, REPLY_MAX } from "./pr-inbox";
import { forgeOf, refOf, parsePrKey } from "./forge";

/** The three verdicts a review is sent with (GitHub's COMMENT, APPROVE, REQUEST_CHANGES). */
export const REVIEW_EVENTS = ["comment", "approve", "request_changes"] as const;
export type ReviewEvent = typeof REVIEW_EVENTS[number];
export const GITHUB_EVENT: Record<ReviewEvent, "COMMENT" | "APPROVE" | "REQUEST_CHANGES"> = { comment: "COMMENT", approve: "APPROVE", request_changes: "REQUEST_CHANGES" };
/** The row's `yourReview.state` a sent review leaves (the pane's submit, before GitHub's search shows it). */
export const REVIEW_STATE: Record<ReviewEvent, "approved" | "changes" | "commented"> = { comment: "commented", approve: "approved", request_changes: "changes" };
export const EVENT_LABEL: Record<ReviewEvent, string> = { comment: "Comment", approve: "Approve", request_changes: "Request changes" };

/** Characters of context kept on each side of a quote (a text-quote selector), so it finds its place again. */
export const QUOTE_CONTEXT = 32;
/** The longest quote kept (a selection across the whole description is still one comment). */
export const QUOTE_MAX = 4000;
/** Comments one PR's review holds. */
export const REVIEW_COMMENTS_MAX = 50;
export const SUMMARY_MAX = REPLY_MAX;

export const quoteSchema = z.object({ exact: z.string().min(1).max(QUOTE_MAX), prefix: z.string().max(QUOTE_CONTEXT * 2).default(""), suffix: z.string().max(QUOTE_CONTEXT * 2).default("") });
export type Quote = z.infer<typeof quoteSchema>;
export const reviewCommentSchema = z.object({
  id: z.string().min(1).max(64), quote: quoteSchema, body: z.string().min(1).max(REPLY_MAX), at: z.number(),
  /** "developer", or "agent:<id>" for an agent's (planned and confirmed) comment. */
  by: z.string().max(200),
  /** The agent's title, for the card's "Added by …". */
  byName: z.string().max(200).optional(),
});
export type ReviewComment = z.infer<typeof reviewCommentSchema>;
/** One PR's unsent review: the summary, the comments, and the head the developer saw when they started it. */
export const reviewDraftSchema = z.object({ summary: z.string().max(SUMMARY_MAX).default(""), head: z.string().max(200).default(""), comments: z.array(reviewCommentSchema).max(REVIEW_COMMENTS_MAX).default([]), at: z.number().default(0) });
export type ReviewDraft = z.infer<typeof reviewDraftSchema>;
/** pr-review-drafts.json: PR key → its unsent review. */
export const reviewDraftsFileSchema = z.record(z.string(), reviewDraftSchema);
export type ReviewDrafts = z.infer<typeof reviewDraftsFileSchema>;

/** A review GitHub holds unsent for the developer (one they started on github.com): it goes with Follow-up's. */
export const pendingReviewSchema = z.object({ id: z.string(), comments: z.number(), body: z.string() });
export type PendingReview = z.infer<typeof pendingReviewSchema>;

/** The pane's and pr_detail's view of one PR's review (`follow.pr-review`). */
export const reviewViewSchema = z.object({
  key: z.string(), summary: z.string(), head: z.string(),
  comments: z.array(reviewCommentSchema.extend({ found: z.boolean() })),
  /** Comments the developer started on github.com (their pending review there), sent along on Submit. */
  onGithub: z.number(),
});
export type ReviewView = z.infer<typeof reviewViewSchema>;

export const REVIEW_OPS = ["add", "edit", "remove", "summary", "submit", "discard"] as const;
export type ReviewOp = typeof REVIEW_OPS[number];
/** One change to a PR's review: the pane's buttons and pr_review send the same. */
export const reviewActSchema = z.object({
  key: z.string().min(1).max(300), op: z.enum(REVIEW_OPS),
  /** add: the quoted text (with its context); an agent gives `exact` only, which must be in the description. */
  quote: quoteSchema.optional(),
  /** add, edit: the comment's words. */ body: z.string().max(REPLY_MAX).optional(),
  /** edit, remove: which comment. */ id: z.string().min(1).max(64).optional(),
  /** submit: the verdict; summary: the review's top text (submit may carry it too). */
  event: z.enum(REVIEW_EVENTS).optional(), summary: z.string().max(SUMMARY_MAX).optional(),
  /** The head the caller shows (the pane's row): Approve and Request changes are pinned to it. */
  head: z.string().max(200).optional(),
});
export type ReviewAct = z.infer<typeof reviewActSchema>;
/** What a review change would do (the dry run of pr_review). For submit, `body` is exactly what GitHub gets. */
export const reviewPlanSchema = z.object({
  key: z.string(), op: z.enum(REVIEW_OPS), refused: z.string().nullable(),
  /** Where an added or edited comment lands: the quote as the description has it, or that it isn't there. */
  where: z.string().optional(),
  event: z.enum(REVIEW_EVENTS).optional(), body: z.string().optional(), comments: z.number(), onGithub: z.number(),
  /** The head the review is pinned to. */ head: z.string().optional(),
});
export type ReviewPlan = z.infer<typeof reviewPlanSchema>;
export const reviewResultSchema = z.object({ review: reviewViewSchema, sent: z.object({ event: z.enum(REVIEW_EVENTS), comments: z.number(), url: z.string().nullable() }).optional() });
export type ReviewResult = z.infer<typeof reviewResultSchema>;

// ---------- quotes ----------

/** Whitespace folded to one space, so a DOM selection, its rendered text and the parsed Markdown compare alike. */
export const fold = (s: string) => s.replace(/\s+/g, " ").trim();

/** The description as words a reader sees (what a selection can quote): the parser's plain view of the body. */
export function descriptionText(body: string): string {
  return markdownText(bodyMarkdown(body));
}

/** A selection as a quote: the selected words and up to QUOTE_CONTEXT characters of the text on each side. */
export function quoteOf(text: string, start: number, end: number): Quote {
  const a = Math.max(0, Math.min(start, end)); const b = Math.min(text.length, Math.max(start, end));
  return { exact: text.slice(a, b).trim().slice(0, QUOTE_MAX), prefix: fold(text.slice(Math.max(0, a - QUOTE_CONTEXT), a)).slice(-QUOTE_CONTEXT), suffix: fold(text.slice(b, b + QUOTE_CONTEXT)).slice(0, QUOTE_CONTEXT) };
}

/**
 * Where a quote sits in `text` (folded offsets), or -1 when it isn't there any more. With several matches, the one
 * whose surrounding words agree most with the quote's prefix and suffix wins (a text-quote selector).
 */
export function locateQuote(text: string, q: Pick<Quote, "exact"> & Partial<Quote>): number {
  const hay = fold(text); const exact = fold(q.exact);
  if (!exact) return -1;
  let best = -1; let bestScore = -1;
  for (let i = hay.indexOf(exact); i >= 0; i = hay.indexOf(exact, i + 1)) {
    const before = hay.slice(0, i).trimEnd(); const after = hay.slice(i + exact.length).trimStart();
    const prefix = fold(q.prefix ?? ""); const suffix = fold(q.suffix ?? "");
    const score = common(before, prefix, true) + common(after, suffix, false);
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}
function common(text: string, context: string, fromEnd: boolean): number {
  let n = 0;
  while (n < context.length && n < text.length && (fromEnd ? text[text.length - 1 - n] === context[context.length - 1 - n] : text[n] === context[n])) n++;
  return n;
}

/**
 * The description cut into blocks the pane draws one by one (so a comment's card sits under its paragraph): split on
 * blank lines outside a code fence or a `<details>` fold, each with its plain words.
 */
export function descriptionBlocks(body: string): { source: string; plain: string }[] {
  const lines = bodyMarkdown(body).split("\n");
  const out: string[][] = []; let cur: string[] = [];
  let fence: string | null = null; let details = 0;
  for (const line of lines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) { cur.push(line); if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null; continue; }
    if (f) { fence = f[1]!; cur.push(line); continue; }
    details += (line.match(/<details\b/gi) ?? []).length - (line.match(/<\/details\s*>/gi) ?? []).length;
    if (details < 0) details = 0;
    if (!line.trim() && !details) { if (cur.length) out.push(cur); cur = []; continue; }
    cur.push(line);
  }
  if (cur.length) out.push(cur);
  return out.map(l => { const source = l.join("\n"); return { source, plain: markdownText(source) }; });
}

/** Which block a quote ends in (-1: not in the description any more). */
export function blockOfQuote(blocks: readonly { plain: string }[], q: Quote): number {
  const joined = blocks.map(b => fold(b.plain)).join(" ");
  const at = locateQuote(joined, q);
  if (at < 0) return -1;
  const end = at + fold(q.exact).length;
  let start = 0;
  for (let i = 0; i < blocks.length; i++) {
    const len = fold(blocks[i]!.plain).length;
    if (end <= start + len) return i;
    start += len + 1;
  }
  return blocks.length - 1;
}

// ---------- the body GitHub gets ----------

/** A quote as Markdown: every line under `> ` (GitHub's Quote reply). */
export const quoteMarkdown = (exact: string) => exact.trim().split("\n").map(l => l.trim() ? `> ${l.trimEnd()}` : ">").join("\n");
export const REVIEW_RULE = "\n\n---\n\n";

/** The comments in description order (a quote no longer there goes last, oldest first). */
export function inDescriptionOrder<C extends Pick<ReviewComment, "quote" | "at">>(comments: readonly C[], description: string): C[] {
  const text = descriptionText(description);
  const at = new Map(comments.map(c => [c, locateQuote(text, c.quote)] as const));
  return [...comments].sort((a, b) => {
    const x = at.get(a)!; const y = at.get(b)!;
    if (x < 0 || y < 0) return x < 0 && y < 0 ? a.at - b.at : x < 0 ? 1 : -1;
    return x - y || a.at - b.at;
  });
}

/**
 * The review's body as GitHub gets it (design §1, option A): the summary, then one section per comment in description
 * order (the quote, then the words), rules between. A pending review's own body (started on github.com) follows the
 * summary, so nothing written there is lost.
 */
export function reviewBody(summary: string, comments: readonly Pick<ReviewComment, "quote" | "body" | "at">[], description: string, pendingBody = ""): string {
  const parts = [summary.trim(), pendingBody.trim(), ...inDescriptionOrder(comments, description).map(c => `${quoteMarkdown(c.quote.exact)}\n\n${c.body.trim()}`)].filter(Boolean);
  return parts.join(REVIEW_RULE);
}

// ---------- refusals and words ----------

export type ReviewFacts = {
  key: string; event: ReviewEvent; mine: boolean | undefined; open: boolean;
  /** The head the review is pinned to, and the PR's head now. */ pinned: string; head: string;
  comments: number; onGithub: number; summary: string;
};
/** Why a review can't be sent like this, in plain words; null when it can. */
export function reviewRefusal(f: ReviewFacts): string | null {
  const repo = parsePrKey(f.key)?.repo ?? "";
  if (forgeOf(repo) !== "github") return "Reviews on GitLab merge requests aren't built yet; open it on GitLab.";
  if (!f.open) return "This pull request isn't open any more.";
  if (f.mine && f.event === "approve") return "You can't approve your own pull request.";
  if (f.mine && f.event === "request_changes") return "You can't request changes on your own pull request.";
  if (f.event !== "comment" && f.pinned && f.head && f.pinned !== f.head) return "Commits were pushed since you looked. Read them first, or send it as Comment.";
  // GitHub needs words for Comment and Request changes.
  if (f.event !== "approve" && !f.comments && !f.onGithub && !f.summary.trim()) return "Write a comment or a summary first.";
  return null;
}

/** The toast after a review went: "Approved #2210 with 2 comments". */
export function sentWords(key: string, event: ReviewEvent, comments: number): string {
  const ref = parsePrKey(key) ? refOf(parsePrKey(key)!.repo, parsePrKey(key)!.number) : key;
  const verb = event === "approve" ? `Approved ${ref}` : event === "request_changes" ? `Asked for changes on ${ref}` : `Commented on ${ref}`;
  return comments ? `${verb} with ${comments} ${comments === 1 ? "comment" : "comments"}` : verb;
}
export { submitLabel, unsentWhy } from "./pr-inbox";
/** What the review box starts on: Approve where the developer's review is asked, Comment on their own PR. */
export const startEvent = (o: { mine: boolean; review: boolean }): ReviewEvent => o.mine ? "comment" : o.review ? "approve" : "comment";

/** A draft as the pane and pr_detail see it: each comment says whether its quote is still in the description. */
export function reviewView(key: string, d: ReviewDraft | undefined, description: string | null, onGithub = 0): ReviewView {
  const text = description === null ? null : descriptionText(description);
  return {
    key, summary: d?.summary ?? "", head: d?.head ?? "", onGithub,
    comments: inDescriptionOrder(d?.comments ?? [], description ?? "").map(c => ({ ...c, found: text === null ? true : locateQuote(text, c.quote) >= 0 })),
  };
}

/** pr_detail's `review`: the unsent comments and summary, bounded. */
export function reviewForAgent(v: ReviewView) {
  return {
    comments: v.comments.map(c => ({ id: c.id, quote: c.quote.exact.length > 300 ? `${c.quote.exact.slice(0, 300)}…` : c.quote.exact, body: c.body.length > 1500 ? `${c.body.slice(0, 1500)}…` : c.body, by: c.by,
      ...(c.found ? {} : { gone: "This text isn't in the description anymore; it still sends with its quote." }) })),
    summary: v.summary, onGithub: v.onGithub,
  };
}
