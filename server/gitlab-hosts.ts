import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { cacheAge } from "../shared/cache-age";

/**
 * Which git hosts other than github.com are a GitLab (`gitlab-host-check-is-lazy`, invariant 334). gitlab.com and the
 * host in `GITLAB_HOST` are known without asking. Any other host is asked once, `glab auth status --hostname <host>`
 * (glab knows it: logged in there), cached per host: a yes for the worker's life, a no for `NO_RECHECK_MS`. Nothing is
 * asked for a github.com remote, and nothing before start-up is done: a host met during the cold start is queued and
 * asked once the worker's first tick has finished (`start`), so a GitHub-only host never spawns glab and no host's cold
 * start waits on one. Until a host has an answer its projects read as having no repository, as before GitLab.
 * `FOLLOW_UP_GLAB_BIN` names another glab (the tests' fake).
 */
export const NO_RECHECK_MS = 3_600_000;
const CHECK_TIMEOUT_MS = 10_000;

export type GlabRun = (bin: string, args: string[], env: NodeJS.ProcessEnv) => Promise<boolean>;
/** Outside any git checkout (glab reads a repository's remotes from its cwd), like PR reads' glab calls. */
const runGlab: GlabRun = (bin, args, env) => new Promise(resolve => execFile(bin, args, { env, cwd: tmpdir(), timeout: CHECK_TIMEOUT_MS, windowsHide: true }, error => resolve(!error)));
/**
 * glab's call for one host. `GLAB_CHECK_UPDATE=false`: glab otherwise asks gitlab.com for a newer glab on its own;
 * `GLAB_SEND_TELEMETRY=false`: glab otherwise posts a usage event to the host after every command.
 * glab's `--hostname` refuses `host:port`, so a host with a port goes in `GITLAB_HOST` instead.
 */
export function authStatus(host: string, env: NodeJS.ProcessEnv): { args: string[]; env: NodeJS.ProcessEnv } {
  const base = { ...env, GLAB_CHECK_UPDATE: "false", GLAB_SEND_TELEMETRY: "false" };
  return host.includes(":") ? { args: ["auth", "status"], env: { ...base, GITLAB_HOST: host } } : { args: ["auth", "status", "--hostname", host], env: base };
}

export class GitlabHosts {
  private readonly known = new Map<string, { gitlab: boolean; at: number }>();
  private readonly queued = new Set<string>();
  /** The host whose check is running: met again meanwhile, it isn't queued again (two checks could end yes, then no). */
  private checking: string | null = null;
  private started = false;
  private running: Promise<void> | null = null;
  constructor(private readonly opts: { env?: NodeJS.ProcessEnv; run?: GlabRun; now?: () => number } = {}) {}

  private get env() { return this.opts.env ?? process.env; }
  private now() { return (this.opts.now ?? Date.now)(); }

  /** `GITLAB_HOST` as a host (`host` or `host:port`), without scheme, path or a scheme's own port. */
  private get configured(): string {
    const raw = (this.env.GITLAB_HOST ?? "").trim().toLowerCase();
    const https = !/^http:\/\//.test(raw);
    const host = raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    return host.replace(https ? /:443$/ : /:80$/, "");
  }
  /** A remote's host as the web knows it: the `GITLAB_HOST` host:port for its portless host (an ssh remote), else itself. */
  webHost(host: string): string {
    const h = host.toLowerCase(), c = this.configured;
    return !h.includes(":") && c.includes(":") && c.slice(0, c.lastIndexOf(":")) === h ? c : h;
  }
  /** Whether `host` is a GitLab, from what is known now. Never waits: an unknown host is queued for `start`'s check. */
  is(host: string): boolean {
    const h = host.toLowerCase();
    if (h === "github.com" || h === "www.github.com") return false;
    if (h === "gitlab.com" || h === this.configured) return true;
    const hit = this.known.get(h);
    if (hit && this.fresh(hit)) return hit.gitlab;
    if (h === this.checking) return false;
    this.queued.add(h);
    if (this.started) void this.drain();
    return false;
  }
  /** Start-up is done: ask about the hosts met so far, and from now on about each new one as it is met. */
  start(): void {
    this.started = true;
    void this.drain();
  }
  /** Waits for the checks in flight (tests). */
  async settled(): Promise<void> { while (this.running) await this.running; }

  private drain(): Promise<void> {
    if (this.running || !this.queued.size) return this.running ?? Promise.resolve();
    const run = async () => {
      for (let host = this.next(); host; host = this.next()) {
        const hit = this.known.get(host);
        if (hit && this.fresh(hit)) continue;
        const call = authStatus(host, this.env);
        this.checking = host;
        const gitlab = await (this.opts.run ?? runGlab)(this.env.FOLLOW_UP_GLAB_BIN || "glab", call.args, call.env).catch(() => false).finally(() => { this.checking = null; });
        this.known.set(host, { gitlab, at: this.now() });
      }
    };
    this.running = run().finally(() => { this.running = null; if (this.queued.size) void this.drain(); });
    return this.running;
  }
  /** A yes stands for the worker's life, a no for NO_RECHECK_MS. */
  private fresh(hit: { gitlab: boolean; at: number }): boolean { return hit.gitlab || cacheAge(this.now(), hit.at) < NO_RECHECK_MS; }
  private next(): string | undefined {
    const host = this.queued.values().next().value;
    if (host !== undefined) this.queued.delete(host);
    return host;
  }
}

/** The worker's one instance: `gitProjectRepo` (server/daemon.ts) asks it, the worker starts it after its first tick. */
export const gitlabHosts = new GitlabHosts();
