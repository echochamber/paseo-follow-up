import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SEND_TO_PASEO_ID, SEND_TO_PASEO_SOURCE, sendToPaseoState, type BridgeSummary, type PluginRow, type SendToPaseoView } from "../shared/send-to-paseo";
import { cacheAge } from "../shared/cache-age";

/**
 * Send to Paseo's setup state (invariant 260, shared/send-to-paseo.ts). Reads Paseo's plugin list and, when the plugin
 * runs, its own cheap `send-to-paseo.summary` RPC (no provider or dependency probes). Nothing here runs on a timer: a
 * read happens when setup's card or Settings asks, and answers from a short cache, so a card left open costs one plugin
 * list and one summary every CACHE_MS at most. Never wakes an agent.
 */

export const CACHE_MS = 10_000;

export type SendToPaseoDeps = {
  /** Paseo's plugin list, or null when this daemon can't list plugins. Throws when the daemon can't be reached. */
  listPlugins(): Promise<readonly PluginRow[] | null>;
  /** Another plugin's RPC on this daemon. */
  invoke(pluginId: string, method: string, input: unknown): Promise<unknown>;
  /** Installs a plugin source through Paseo, or null when this daemon can't. */
  install: ((source: string) => Promise<void>) | null;
  /** Turns an installed plugin back on, or null when this daemon can't. */
  enable: ((pluginId: string) => Promise<void>) | null;
  /** This Paseo's server id: the plugin's surface RPCs refuse a call without it. */
  serverId(): Promise<string | null>;
  now?: () => number;
  log?: (line: string) => void;
};

/**
 * The daemon's id: `PASEO_SERVER_ID` when the daemon was started with one (harness daemons), else
 * `$PASEO_HOME/server-id`, where Paseo keeps it (send-to-paseo reads the same file).
 */
export const serverIdFrom = (paseoHome: string, env: NodeJS.ProcessEnv = process.env) => async () =>
  env.PASEO_SERVER_ID?.trim() || (await readFile(join(paseoHome, "server-id"), "utf8").catch(() => "")).trim() || null;

/**
 * What Install hands Paseo: the npm package, or in a harness daemon `FOLLOW_UP_SEND_TO_PASEO_SOURCE` (the stub plugin's
 * directory, scripts/send-to-paseo-stub.ts), so a render clicks the real Install without the real bridge.
 */
export const installSource = (source: string, env: NodeJS.ProcessEnv = process.env) => env.FOLLOW_UP_SEND_TO_PASEO_SOURCE?.trim() || source;

function summaryOf(raw: unknown): BridgeSummary | null {
  const r = raw as { state?: unknown; paired?: unknown } | null;
  if (!r || typeof r.paired !== "boolean" || !["starting", "running", "failed", "stopped"].includes(String(r.state))) return null;
  return { state: r.state as BridgeSummary["state"], paired: r.paired };
}

/** How long a read may take before the RPC answers with what it knew (rpc-ack: every RPC answers in 500 ms). */
export const REPLY_MS = 300;

export class SendToPaseoSetup {
  private cached: { at: number; view: SendToPaseoView } | null = null;
  private reading: Promise<SendToPaseoView> | null = null;
  private installing: Promise<void> | null = null;
  private installError: string | null = null;
  constructor(private deps: SendToPaseoDeps) {}
  private now() { return (this.deps.now ?? Date.now)(); }

  /**
   * The view; `fresh` skips the cache (Check again). Concurrent reads share one. A read that takes longer than
   * REPLY_MS answers with the last view it had (or `checking`) and fills the cache when it finishes, so the card's next
   * cheap check has it.
   */
  async view(fresh = false): Promise<SendToPaseoView> {
    if (!fresh && this.cached && cacheAge(this.now(), this.cached.at) < CACHE_MS) return this.withInstall(this.cached.view);
    const reading = this.reading ??= this.read().finally(() => { this.reading = null; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), REPLY_MS); });
    const view = await Promise.race([reading, late]).finally(() => clearTimeout(timer));
    return view ?? this.withInstall(this.cached?.view ?? this.blank("checking"));
  }

  private blank(state: SendToPaseoView["state"]): SendToPaseoView {
    return sendToPaseoState({ rows: null, summary: null, installing: false, installError: null, canInstall: !!this.deps.install, now: this.now(), checking: state === "checking" });
  }

  private withInstall(view: SendToPaseoView): SendToPaseoView {
    return this.installing ? { ...view, state: "installing", detail: null, disabled: false } : view;
  }

  private async read(): Promise<SendToPaseoView> {
    let rows: readonly PluginRow[] | null = null;
    try { rows = await this.deps.listPlugins(); } catch { rows = null; }
    const row = rows?.find(r => r.id === SEND_TO_PASEO_ID);
    let summary: BridgeSummary | null = null;
    if (row && row.enabled !== false) {
      try {
        const serverId = await this.deps.serverId();
        if (serverId) summary = summaryOf(await this.deps.invoke(SEND_TO_PASEO_ID, "send-to-paseo.summary", { serverId }));
      } catch { summary = null; }
    }
    const view = sendToPaseoState({ rows, summary, installing: !!this.installing, installError: this.installError, canInstall: !!this.deps.install, now: this.now() });
    this.cached = { at: this.now(), view };
    return view;
  }

  /**
   * One-click Install: Paseo installs the npm package and starts it, like `paseo plugin install send-to-paseo`. Answers
   * at once with `installing`; the card's cheap check reads the result back. A second click while one runs joins it.
   * Installs only when the plugin is known to be absent: anything else answers with the view as it is.
   */
  async install(): Promise<SendToPaseoView> {
    const install = this.deps.install;
    if (!install) throw new Error("This Paseo can't install plugins for Follow-up. Run paseo plugin install send-to-paseo on the computer running Paseo.");
    if (!this.installing) {
      const before = await this.view();
      if (before.state !== "absent") return before;
      this.installError = null;
      this.installing = install(SEND_TO_PASEO_SOURCE).then(
        () => { this.deps.log?.("send-to-paseo: installed"); },
        (e: unknown) => { this.installError = String((e as Error)?.message ?? e).slice(0, 200); this.deps.log?.(`send-to-paseo: install failed: ${this.installError}`); },
      ).finally(() => { this.installing = null; this.cached = null; });
    }
    return this.withInstall(this.cached?.view ?? this.blank("absent"));
  }

  /** Settles a running install or turn-on (tests). */
  async settled(): Promise<void> { await this.installing; await this.turningOn; }
  private turningOn: Promise<void> | null = null;

  /** Turn on: the plugin is installed and turned off in Paseo. Answers at once with `checking`; the check reads it back. */
  async enable(): Promise<SendToPaseoView> {
    const enable = this.deps.enable;
    if (!enable) throw new Error("This Paseo can't turn plugins on for Follow-up. Turn Send to Paseo on in Paseo's plugin settings.");
    if (!this.turningOn) {
      const before = await this.view();
      if (before.state !== "off" || !before.disabled) return before;
      this.turningOn = enable(SEND_TO_PASEO_ID).catch((e: unknown) => { this.deps.log?.(`send-to-paseo: turn on failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`); })
        .finally(() => { this.turningOn = null; this.cached = null; });
    }
    return this.blank("checking");
  }
}
