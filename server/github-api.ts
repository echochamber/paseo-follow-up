import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { GithubOffError } from "../shared/github-setup";
import { githubSetup, type GithubSetup } from "./github-setup";

const exec = promisify(execFile);
type Node = Record<string, any>;

/**
 * How Follow-up reads GitHub while polling: GraphQL and REST GETs for one repository. Writes (merge, retarget,
 * reviewers) still go through the gh CLI; they're rare and user-driven.
 *
 * 2026-11-11 (cpu-load REPORT.md §5): polling through `gh` spawned ~40 processes a minute (the ~/.local/bin/gh
 * wrapper is bash + a token lookup + gh). `httpApi` resolves each owner's token once and talks HTTPS in-process, so
 * a poll spawns nothing. tests/github-poll-cost.test.ts counts requests per tick.
 */
export interface GithubApi {
  /** The parsed GraphQL body, `errors` included: a partial response is data, not a failure. */
  graphql(repo: string, query: string, variables: Record<string, string>): Promise<Node>;
  /** A parsed REST GET (`repos/...`). Throws on HTTP errors. */
  rest(repo: string, path: string): Promise<unknown>;
}

/** The same reads through a `gh` runner (tests, and hosts that inject one). */
export function cliApi(run: (args: string[], repo: string) => Promise<string>): GithubApi {
  return {
    async graphql(repo, query, variables) {
      const args = ["api", "graphql", ...Object.entries(variables).flatMap(([k, v]) => ["-f", `${k}=${v}`]), "-f", `query=${query}`];
      try { return JSON.parse(await run(args, repo)); } catch (error) {
        // gh exits non-zero on a partial response but still prints the body.
        const stdout = (error as { stdout?: string }).stdout;
        if (stdout) { try { const body = JSON.parse(stdout); if (body && typeof body === "object" && "data" in body) return body; } catch { /* not a body */ } }
        throw error;
      }
    },
    async rest(repo, path) { return JSON.parse(await run(["api", path], repo)); },
  };
}

export class GithubAuthError extends Error {}

/** `owner account` lines, `*` as the fallback: the same file and rules as the ~/.local/bin/gh wrapper. */
export function accountFor(map: string, owner: string): string | null {
  let fallback: string | null = null;
  for (const line of map.split("\n")) {
    const [o, account] = line.trim().split(/\s+/);
    if (!o || o.startsWith("#") || !account) continue;
    if (o === owner) return account;
    if (o === "*" && !fallback) fallback = account;
  }
  return fallback;
}

/** No session bus on a headless host: without this, gh's keyring lookup leaks a dbus-daemon + gnome-keyring pair. */
export const DEAD_BUS = "unix:path=/nonexistent/gh-no-session-bus";

type TokenSource = (owner: string) => Promise<string>;
type GhRun = (bin: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string>;
const ghRun: GhRun = async (bin, args, env) => (await exec(bin, args, { env, timeout: 15_000 })).stdout;

/** The real gh (never the wrapper, which would inject a token of its own), with GH_TOKEN stripped and a dead bus. */
function realGh(environment: NodeJS.ProcessEnv) {
  const { GH_TOKEN: _a, GITHUB_TOKEN: _b, ...rest } = environment;
  return { env: { ...rest, DBUS_SESSION_BUS_ADDRESS: environment.DBUS_SESSION_BUS_ADDRESS || DEAD_BUS }, bin: environment.FOLLOW_UP_GH_BIN || (existsSync("/usr/bin/gh") ? "/usr/bin/gh" : "gh") };
}

/** A gh account's token (`gh auth token --user`), or the active account's for null. */
export function ghAccountToken(environment: NodeJS.ProcessEnv = process.env, run: GhRun = ghRun) {
  return async (account: string | null): Promise<string> => {
    if (!account && (environment.GH_TOKEN || environment.GITHUB_TOKEN)) return (environment.GH_TOKEN || environment.GITHUB_TOKEN)!;
    const { env, bin } = realGh(environment);
    const token = (await run(bin, ["auth", "token", ...(account ? ["--user", account] : [])], env).catch(() => "")).trim();
    if (!token) throw new GithubAuthError(account ? `No GitHub token for the gh account ${account}; sign in with gh auth login` : "No GitHub token for this repository's owner; sign in with gh auth login");
    return token;
  };
}

/** Every github.com account gh is logged in to (`gh auth status` prints "account <login>"). */
export function ghAccounts(status: string): string[] { return [...new Set([...status.matchAll(/account (\S+)/g)].map(m => m[1]))]; }

/**
 * A token per repository owner, resolved like the wrapper: an explicit GH_TOKEN/GITHUB_TOKEN wins; else the account
 * the account map names for the owner (`gh auth token --user`), else gh's active account.
 */
export function ghTokens(environment: NodeJS.ProcessEnv = process.env, run: GhRun = ghRun): TokenSource & { unmapped(owner: string): Promise<boolean> } {
  const token = ghAccountToken(environment, run);
  const mapPath = environment.GH_ACCOUNT_MAP || join(environment.HOME || homedir(), ".config/gh/account-map");
  const mapped = async (owner: string) => accountFor(await readFile(mapPath, "utf8").catch(() => ""), owner);
  const source = async (owner: string) => {
    const explicit = environment.GH_TOKEN || environment.GITHUB_TOKEN;
    if (explicit) return explicit;
    return token(await mapped(owner));
  };
  // An owner no explicit token or map line decides: httpApi reads it as the signed-in accounts in a fixed order (invariant 394).
  return Object.assign(source, { unmapped: async (owner: string) => !(environment.GH_TOKEN || environment.GITHUB_TOKEN) && await mapped(owner) === null });
}

/**
 * Whose data a read returns never depends on which gh account is active (invariant 394,
 * whose-prs-never-depend-on-the-active-gh-account): an owner no map line names is read as the signed-in accounts in a
 * fixed order (the login equal to the owner, then by name), the first that can see it wins and is kept for that owner.
 */
export function ownerOrder(owner: string, accounts: readonly string[]): string[] {
  const own = (a: string) => Number(a.toLowerCase() === owner.toLowerCase());
  return [...accounts].sort((a, b) => own(b) - own(a) || a.localeCompare(b));
}
const DENIED_TYPES = new Set(["NOT_FOUND", "FORBIDDEN"]);
/** An answer that says this account can't see the owner's data (another signed-in account may). */
function deniedAnswer(value: unknown, raw: boolean): boolean {
  if (raw) { const status = (value as { status?: number } | null)?.status; return status === 403 || status === 404; }
  return !!(value as { errors?: { type?: string }[] } | null)?.errors?.some(e => DENIED_TYPES.has(e?.type ?? ""));
}
function deniedError(error: unknown): boolean {
  const e = error as { status?: number; rateLimited?: boolean } | null;
  return error instanceof GithubAuthError || (!!e && !e.rateLimited && (e.status === 403 || e.status === 404));
}

/**
 * Reads made as a gh account rather than for a repository: the Pull requests page's search (which the ranker's review
 * requests share, invariant 373) runs once per logged-in account. The account list is read once an hour; tokens are cached like owners' ones.
 */
export interface AccountReads {
  accounts(): Promise<string[]>;
  restAs(account: string | null, path: string): Promise<unknown>;
  /** One GraphQL request as a gh account (the Pull requests page's search, server/pr-inbox.ts). */
  graphqlAs?(account: string | null, query: string, variables: Record<string, unknown>): Promise<Node>;
}

/**
 * One REST call as the account `repo`'s owner maps to, resolving with any HTTP status: issue reports
 * (server/report-issue/) create issues, comments and screenshot files through it, in-process like every read.
 */
/** The token a repository's reads use, for the gh CLI's writes (server/github.ts), so a write acts as the account that read it (invariant 394). */
export interface OwnerToken { tokenFor(repo: string): Promise<string> }

export interface RestSend {
  send(repo: string, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<{ status: number; data: any }>;
}

const LIMIT = 4 * 1024 * 1024;
/** In-process HTTPS with one token per owner, refreshed once on a 401. `FOLLOW_UP_GITHUB_API` points tests at a fake. */
/** Requests in flight per token: GitHub's secondary limits punish bursts, and one account backs many owners. */
export const PER_TOKEN_CONCURRENCY = 4;
/** How often a pinned owner whose account was denied is probed again in order (invariant 394). */
export const PIN_REPROBE_MS = 10 * 60_000;
/** GitHub's GraphQL answer when the account's budget is spent: HTTP 200 with this error type (2026-11-12 live). */
const LIMIT_TYPES = new Set(["RATE_LIMIT", "RATE_LIMITED"]);
const limitError = (resetAt: number, status: number) => Object.assign(new Error("GitHub API rate limit exceeded"), { status, rateLimited: true, resetAt });
export function httpApi(o: { setup?: Pick<GithubSetup, "current" | "invalidate"> | null; tokens?: TokenSource; accountToken?: (account: string | null) => Promise<string>; status?: () => Promise<string>; env?: NodeJS.ProcessEnv; request?: typeof fetch; base?: string; timeoutMs?: number; now?: () => number; log?: (line: string) => void } = {}): GithubApi & AccountReads & RestSend & OwnerToken {
  const tokens = o.tokens ?? ghTokens();
  const accountToken = o.accountToken ?? ghAccountToken();
  const request = o.request ?? fetch;
  const now = o.now ?? Date.now;
  const base = (o.base ?? process.env.FOLLOW_UP_GITHUB_API ?? "https://api.github.com").replace(/\/$/, "");
  const cache = new Map<string, Promise<string>>();
  // Owners are keyed by name, accounts by "@login" (null: gh's active account).
  // GitHub is optional (works-without-github): while the host has no gh or no sign-in, every call answers
  // GithubOffError at once, with nothing spawned, retried or logged. A lookup that fails while GitHub reads as on asks
  // the setup to check again, so a sign-out is noticed once, not on every read.
  const setup = o.setup === undefined ? null : o.setup;
  const token = async (key: string): Promise<string> => {
    if (setup) { const state = await setup.current(); if (!state.on) throw new GithubOffError(state.off); }
    let value = cache.get(key);
    if (!value) {
      value = key.startsWith("@") ? accountToken(key.slice(1) || null) : tokens(key); cache.set(key, value);
      void value.catch(error => { cache.delete(key); if (error instanceof GithubAuthError) setup?.invalidate(); });
    }
    return value;
  };
  const status = o.status ?? (async () => { const { env, bin } = realGh(process.env); return new Promise<string>(resolve => execFile(bin, ["auth", "status", "--hostname", "github.com"], { env, timeout: 15_000 }, (_e, stdout, stderr) => resolve(`${stdout ?? ""}${stderr ?? ""}`))); });
  let accounts: { until: number; value: Promise<string[]> } | null = null;
  // The last list gh gave: a status that timed out or printed nothing is not "no accounts" (invariant 394).
  let known: string[] | null = null;
  const env = o.env ?? process.env;
  const readAccounts = async (): Promise<string[]> => {
    if (setup) { const state = await setup.current(); if (!state.on) throw new GithubOffError(state.off); }
    if (!accounts || accounts.until <= now()) {
      const value = status().then(ghAccounts).then(list => {
        if (list.length) return known = list;
        accounts = null;
        if (env.GH_TOKEN || env.GITHUB_TOKEN) return list;
        if (known) return known;
        throw new Error("gh auth status listed no GitHub account");
      });
      accounts = { until: now() + 3_600_000, value }; void value.catch(() => { accounts = null; });
    }
    return accounts.value;
  };
  // Owner reads by the signed-in accounts (ownerOrder): in production, and in a test that fakes gh's status; a test that
  // hands in its own tokens alone reads only them.
  const probe = !o.tokens || !!o.status;
  const kept = new Map<string, string>();
  const ownerKeys = async (owner: string, fresh = false): Promise<string[]> => {
    const pin = fresh ? null : kept.get(owner); if (pin) return [`@${pin}`];
    const unmapped = (tokens as Partial<{ unmapped(owner: string): Promise<boolean> }>).unmapped;
    if (!probe || !unmapped || !await unmapped(owner).catch(() => false)) return [owner];
    const list = await readAccounts().catch(() => [] as string[]);
    return list.length < 2 ? [owner] : ownerOrder(owner, list).map(a => `@${a}`);
  };
  const log = o.log ?? (line => console.warn(line));
  // Per token, since one account's token serves many owners: when GitHub says its budget is spent, no request goes out
  // until the reset (a-github-limit-never-blanks-a-known-pr), and at most PER_TOKEN_CONCURRENCY are in flight.
  const resting = new Map<string, number>();
  const slots = new Map<string, { busy: number; queue: (() => void)[] }>();
  const acquire = async (t: string) => {
    const slot = slots.get(t) ?? { busy: 0, queue: [] }; slots.set(t, slot);
    if (slot.busy >= PER_TOKEN_CONCURRENCY) await new Promise<void>(resolve => slot.queue.push(resolve)); else slot.busy++;
    return () => { const next = slot.queue.shift(); if (next) next(); else slot.busy--; };
  };
  const call = async (key: string, label: string, url: string, init: { method: string; body?: string }, retried = false, raw = false): Promise<unknown> => {
    const secret = await token(key);
    const until = resting.get(secret);
    if (until !== undefined) { if (until > now()) throw limitError(until, 0); resting.delete(secret); }
    const slot = await acquire(secret); let released = false;
    const release = () => { if (!released) { released = true; slot(); } };
    const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), o.timeoutMs ?? 25_000);
    let status = 0;
    try {
      const response = await request(url, { ...init, signal: abort.signal, headers: { authorization: `bearer ${secret}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "paseo-follow-up", "x-github-api-version": "2022-11-28" } });
      status = response.status;
      if (response.status === 401 && !retried) { cache.delete(key); release(); clearTimeout(timer); return call(key, label, url, init, true, raw); }
      const text = await response.text();
      if (text.length > LIMIT) throw new Error("GitHub response exceeds the read limit");
      if (raw) { let data: unknown = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; } return { status: response.status, data }; }
      if (response.status === 401) { setup?.invalidate(); throw new GithubAuthError("GitHub refused the token (HTTP 401)"); }
      const reset = () => Number(response.headers?.get("x-ratelimit-reset")) * 1000 || now() + Number(response.headers?.get("retry-after") || 60) * 1000;
      if ((response.status === 403 || response.status === 429) && (response.headers?.get("x-ratelimit-remaining") === "0" || response.headers?.get("retry-after"))) {
        const at = reset(); resting.set(secret, at); throw limitError(at, response.status);
      }
      if (!response.ok) throw Object.assign(new Error(`GitHub HTTP ${response.status}`), { status: response.status });
      const body = JSON.parse(text) as { errors?: { type?: string }[] } | null;
      if (body?.errors?.some(e => LIMIT_TYPES.has(e?.type ?? ""))) { const at = reset(); resting.set(secret, at); throw limitError(at, response.status); }
      return body;
    } catch (error) {
      const e = error as { message?: string; rateLimited?: boolean; resetAt?: number; logged?: boolean };
      // A 401 retry's failure was logged by the retry.
      if (e && typeof e === "object" && !e.logged && status !== 404) { e.logged = true; log(`[follow-up] GitHub read failed: ${label} HTTP ${status || "none"}: ${e?.message ?? String(error)}${e?.rateLimited && e.resetAt ? ` (rate limit; resting until ${new Date(e.resetAt).toISOString().slice(11, 16)} UTC)` : ""}`); }
      throw error;
    } finally { clearTimeout(timer); release(); }
  };
  const ownerOf = (repo: string) => repo.split("/")[0];
  /** One read for a repository's owner: with several candidate accounts, the first that can see it, kept for the owner. */
  const reprobed = new Map<string, number>();
  const ownerCall = async (repo: string, url: string, init: { method: string; body?: string }, raw = false): Promise<unknown> => {
    const owner = ownerOf(repo);
    const attempt = async (key: string) => {
      try { const value = await call(key, repo, url, init, false, raw); return { ok: !deniedAnswer(value, raw), value }; } catch (error) { if (!deniedError(error)) throw error; return { ok: false, value: error as unknown }; }
    };
    const answer = (a: { ok: boolean; value: unknown }, denied: boolean) => { if (denied && a.value instanceof Error) throw a.value; return a.value; };
    // The first account in order that can see the owner, kept for it; none: the first answer, nothing kept.
    const probeFrom = async (keys: string[], skip: string | null) => {
      let first: { ok: boolean; value: unknown } | null = null;
      for (const key of keys) {
        if (key === skip) continue;
        const a = await attempt(key);
        if (a.ok) { kept.set(owner, key.slice(1)); return a; }
        first ??= a;
      }
      return first;
    };
    const pin = kept.get(owner);
    if (pin) {
      const a = await attempt(`@${pin}`);
      if (a.ok) return a.value;
      // A pin heals (invariant 394): an account that lost access, or a pin made while every account was denied, is
      // probed again in order, at most once per PIN_REPROBE_MS per owner, so a repository nobody can see costs one read.
      if (now() - (reprobed.get(owner) ?? -Infinity) >= PIN_REPROBE_MS) {
        reprobed.set(owner, now());
        const keys = await ownerKeys(owner, true);
        if (keys.length > 1) { const healed = await probeFrom(keys, `@${pin}`); if (healed?.ok) return healed.value; }
      }
      return answer(a, true);
    }
    const keys = await ownerKeys(owner);
    if (keys.length === 1) return call(keys[0], repo, url, init, false, raw);
    const found = await probeFrom(keys, null);
    if (found!.ok) return found!.value;
    kept.set(owner, keys[0].slice(1)); reprobed.set(owner, now());
    return answer(found!, true);
  };
  return {
    graphql: async (repo, query, variables) => ownerCall(repo, `${base}/graphql`, { method: "POST", body: JSON.stringify({ query, variables }) }) as Promise<Node>,
    rest: (repo, path) => ownerCall(repo, `${base}/${path.replace(/^\//, "")}`, { method: "GET" }),
    accounts: readAccounts,
    tokenFor: async repo => token((await ownerKeys(ownerOf(repo)))[0]),
    restAs: (account, path) => call(`@${account ?? ""}`, `@${account ?? "active account"}`, `${base}/${path.replace(/^\//, "")}`, { method: "GET" }),
    graphqlAs: async (account, query, variables) => call(`@${account ?? ""}`, `@${account ?? "active account"}`, `${base}/graphql`, { method: "POST", body: JSON.stringify({ query, variables }) }) as Promise<Node>,
    send: (repo, method, path, body) => ownerCall(repo, `${base}/${path.replace(/^\//, "")}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, true) as Promise<{ status: number; data: any }>,
  };
}

let shared: (GithubApi & AccountReads & RestSend & OwnerToken) | null = null;
/** The worker's one client: every read path shares its per-owner and per-account token cache. */
export function githubApi(): GithubApi & AccountReads & RestSend & OwnerToken { return shared ??= httpApi({ setup: githubSetup() }); }
