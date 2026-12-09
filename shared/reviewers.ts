import { realPrError } from "./pr-error";
import { z } from "zod";
import type { ListPr as Pr } from "./list";

/**
 * Who "Add reviewers" asks, per repository, set by the developer in Settings → Reviewers or remembered from the
 * picker. A login is a GitHub user (`octocat`) or a team as `org/team-slug`. Nothing is hardcoded: a repository
 * with no list falls back to the default list (DEFAULT_LIST), and with neither the button opens the picker.
 */
export const USER_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
export const TEAM_SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** A GitLab username (`jane.doe`, `dev_ops`): GitLab has no team reviewers, so never a slash. */
export const GITLAB_USER = /^[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,253}[A-Za-z0-9_])?$/;
/** Whether a login can be asked to review in `repo`: a GitHub login or org/team, or on GitLab a username. */
export const reviewerLoginFits = (login: string, gitlab: boolean) => gitlab ? GITLAB_USER.test(login) : USER_LOGIN.test(login) || TEAM_SLUG.test(login);
/** A repository whose reviewers are set here: GitHub's `owner/name` or a GitLab project (suggestions stay GitHub-only). */
export { REPO } from "./forge";
export const MAX_REVIEWERS = 15;
/** The default list's name in Settings → Reviewers: whole words, as the Repositories fold under it says them (P3-21). */
export const DEFAULT_LIST = "Default for every repository";

export const reviewerLoginSchema = z.string().trim().max(255).refine(v => USER_LOGIN.test(v) || TEAM_SLUG.test(v) || GITLAB_USER.test(v), "A reviewer is a GitHub login, an org/team slug or a GitLab username.");
export const reviewerEntrySchema = z.object({ login: reviewerLoginSchema, name: z.string().trim().max(80).nullish().transform(v => v || null) });
export type ReviewerEntry = z.infer<typeof reviewerEntrySchema>;
export const reviewerListSchema = z.array(reviewerEntrySchema).max(MAX_REVIEWERS);
export const reviewerConfigSchema = z.object({
  version: z.literal(1),
  /** Keyed by lower-case owner/repo. An empty list is the same as none: the default applies. */
  repos: z.record(z.string(), reviewerListSchema),
  defaults: reviewerListSchema,
  /** Set once the one-time seed from earlier reviewer requests has run, so it never runs again. */
  migratedAt: z.string().nullable(),
});
export type ReviewerConfig = z.infer<typeof reviewerConfigSchema>;
export const emptyReviewerConfig = (): ReviewerConfig => ({ version: 1, repos: {}, defaults: [], migratedAt: null });

export const isTeam = (login: string) => login.includes("/");
export const repoKey = (repo: string) => repo.trim().toLowerCase();
/** What a person reads: the display name, else the login. Teams read as their full org/team slug. */
export const reviewerLabel = (r: ReviewerEntry) => r.name || r.login;
export const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One entry per login (case-insensitive), in order, at most MAX_REVIEWERS. */
export function cleanList(list: readonly ReviewerEntry[]): ReviewerEntry[] {
  const out: ReviewerEntry[] = [];
  for (const r of list) if (!out.some(o => sameLogin(o.login, r.login))) out.push({ login: r.login.trim(), name: r.name?.trim() || null });
  return out.slice(0, MAX_REVIEWERS);
}

export type ReviewerSource = "repo" | "default" | "none";
/** Repository list, else the default for all repos, else nobody. */
export function resolveReviewers(config: ReviewerConfig, repo: string): { reviewers: ReviewerEntry[]; source: ReviewerSource } {
  const own = config.repos[repoKey(repo)] ?? [];
  if (own.length) return { reviewers: own, source: "repo" };
  if (config.defaults.length) return { reviewers: config.defaults, source: "default" };
  return { reviewers: [], source: "none" };
}

/**
 * The add-reviewers ask, said one way on every surface (Follow-up's reviewers brief, the Needs-you item, the Home row):
 * "Add reviewers to #240: Ravi" with someone to suggest, else `fallback`. Invariant one-reviewers-ask-per-pr.
 */
export const reviewersAsk = (ref: string, names: readonly string[], fallback: string): string =>
  names.length ? `Add reviewers to ${ref}: ${names.join(" and ")}` : fallback;
/** Who Follow-up suggests for a PR: the repository's (or default) reviewers, minus its author. */
export const suggestedReviewers = (repo: string, author: string | null | undefined): string[] => withoutAuthor(configuredReviewers(repo), author).map(reviewerLabel);

/** The PR author can't review their own PR; a team is never the author. */
export function withoutAuthor(list: readonly ReviewerEntry[], author: string | null | undefined): ReviewerEntry[] {
  return author ? list.filter(r => isTeam(r.login) || !sameLogin(r.login, author)) : [...list];
}

/** GitHub's request body splits people from teams; a team goes by its slug within the repository's org. */
export function splitReviewers(logins: readonly string[]): { users: string[]; teams: string[] } {
  return { users: logins.filter(l => !isTeam(l)), teams: logins.filter(isTeam).map(l => l.split("/")[1]) };
}

/** Whether every asked reviewer now shows on the PR (requested or already reviewed). */
export function allAssigned(logins: readonly string[], assigned: { requested: string[]; teams: string[]; reviewed: string[] }): boolean {
  return logins.every(l => isTeam(l)
    ? assigned.teams.some(t => sameLogin(t, l.split("/")[1]) || sameLogin(t, l))
    : [...assigned.requested, ...assigned.reviewed].some(x => sameLogin(x, l)));
}

/**
 * Whether this login's review request is already open (a person in `requested`, a team in `teams` by slug or org/slug).
 * A finished review is no open request: asking again is a new request, and only new requests are what Undo takes back.
 */
export function alreadyAsked(login: string, assigned: { requested: string[]; teams: string[] }): boolean {
  const l = login.replace(/^@/, "");
  return isTeam(l) ? assigned.teams.some(t => sameLogin(t.replace(/^@/, ""), l.split("/")[1]!) || sameLogin(t.replace(/^@/, ""), l)) : assigned.requested.some(x => sameLogin(x, l));
}

/**
 * The config this process last loaded. The server sets it on load and on every save; the client sets it from
 * `follow.reviewers-config`. Shared code (Needs you, briefs) reads it through `configuredReviewers`.
 */
let current: ReviewerConfig = emptyReviewerConfig();
const listeners = new Set<() => void>();
export function setReviewerConfig(config: ReviewerConfig): void { current = config; for (const l of listeners) l(); }
export function reviewerConfig(): ReviewerConfig { return current; }
export function onReviewerConfig(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function configuredReviewers(repo: string): ReviewerEntry[] { return resolveReviewers(current, repo).reviewers; }

export function noReviewers(pr: Pr): boolean {
  const s = pr.snapshot;
  return !realPrError(pr.error) && !!s?.complete && s.state === "OPEN" && !!s.reviewers?.complete && !s.reviewers.requested.length && !s.reviewers.teams.length && !s.reviewers.reviewed.length;
}
