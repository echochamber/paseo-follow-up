/**
 * What Follow-up gives an agent on each provider (an-agent-on-any-provider-gets-follow-up): one capability model,
 * read by every feature instead of its own provider check. Paseo runs agents on many providers (Claude Code, Codex,
 * OpenCode, Pi, Oh My Pi, Copilot, Cursor, Kimi, Kiro, any ACP agent); every feature works on each one, and where a
 * provider can't give what a feature needs, it says so in one line.
 *
 * - Tools: every provider. Paseo serves plugin tools through its agent MCP to any provider that takes MCP servers.
 * - Instructions: Claude Code and Codex through the hook (or the system prompt on Paseo 0.17); OpenCode, Pi and other
 *   non-ACP providers through the system prompt (appendSystemPrompt); ACP agents through a tool (Paseo doesn't pass a
 *   plugin's system prompt to them yet): `follow_session_instructions`, which every tool description points at.
 * - Turn-end checks (the sync, needs_you and due-task reminders): Claude Code and Codex through the Stop hook; every
 *   other provider through Paseo's turn-end event (server/turn-end.ts): one message, only when something is due. So
 *   does a Codex whose Follow-up Stop hook Codex won't run (not reviewed in its /hooks, or changed since:
 *   server/codex-hooks.ts).
 * - Wait: every provider with a shell tool. Claude Code backgrounds the command itself; any other provider runs a
 *   command that detaches itself (server/wait-jobs.ts).
 * - Read-only jobs (a job that reads words other people wrote, sources-are-read-only): only where the provider itself
 *   guarantees the job has no tools. Claude Code (the job guard), Codex (read-only sandbox, no shell) and Pi
 *   (`--no-tools`) through their CLIs; OpenCode through a session whose every permission is denied. Nothing else
 *   guarantees it, so such a job never runs there.
 */

/** How a read-only job is guaranteed on a provider: its own CLI with no tools, or a Paseo session with every tool denied. */
export type JobGuard = "cli" | "session";
export type ProviderCaps = {
  /** Follow-up's hook is installed in this provider (server/agent-hooks.ts). */
  hooks: boolean;
  /** How Follow-up's instructions reach a session. */
  instructions: "hook" | "system-prompt" | "tool";
  /** Who runs the turn-end checks. */
  turnEnd: "hook" | "event";
  /** How Wait's command goes to the background: the provider's own background Bash, or a command that detaches itself. */
  wait: "background-bash" | "detached";
  /** How a read-only job is guaranteed here; null: it can't be, so a job that reads other people's words never runs here. */
  guard: JobGuard | null;
};

/** Providers Follow-up installs its hook into (server/agent-hooks.ts: Claude Code's settings.json, Codex's hooks.json). */
export const HOOK_PROVIDERS = ["claude", "codex"] as const;
/** Providers whose own CLI runs a one-shot job with no tools at all (server/ai-jobs.ts defaultRunner). */
export const CLI_GUARD_PROVIDERS = ["claude", "codex", "pi"] as const;
/** Providers whose Paseo session takes a permission rule denying every tool (server/job-agent.ts lockedConfig). */
export const SESSION_GUARD_PROVIDERS = ["opencode"] as const;
/** Paseo 0.17.4's ACP providers: their sessions don't take a plugin's system prompt. */
export const ACP_PROVIDERS = ["copilot", "cursor", "kimi", "kiro", "trae", "acp"] as const;

const has = (list: readonly string[], id: string) => list.includes(id);

type CustomProvider = { extends?: unknown; command?: unknown; env?: unknown };
type ProviderConfig = { agents?: { providers?: Record<string, CustomProvider | null | undefined> } } | null | undefined;

/**
 * A provider the developer added in Paseo's config (`agents.providers.<id>`) that `extends` another: what it is under
 * its own id (provider-kind-from-extends). `base` is the built-in provider the `extends` chain reaches ("claude" for
 * `{ "extends": "claude" }`); `command` and `env` are what Paseo launches it with (the nearest `command`, every `env`
 * merged, the provider's own last). `ownHome`: its env points Claude Code or Codex at a config home other than the one
 * Follow-up installs its hook into (server/agent-hooks.ts), so the hook isn't there.
 */
export type ProviderKind = { base: string; command: string[] | null; env: Record<string, string>; ownHome: boolean };
/** The variable each hook provider reads its config home from (server/agent-hooks.ts installs into the worker's). */
const HOME_VAR: Record<string, string> = { claude: "CLAUDE_CONFIG_DIR", codex: "CODEX_HOME" };
const samePath = (a: string | undefined, b: string | undefined) => (a ?? "").trim().replace(/\/+$/, "") === (b ?? "").trim().replace(/\/+$/, "");

/** Every custom provider in Paseo's config that extends another, by id. A cycle, or a provider extending nothing, isn't listed. */
export function providerKinds(config: ProviderConfig, env: Record<string, string | undefined> = {}): Record<string, ProviderKind> {
  const custom = config?.agents?.providers ?? {};
  const out: Record<string, ProviderKind> = {};
  for (const id of Object.keys(custom)) {
    const chain: string[] = [];
    let at: unknown = id;
    while (typeof at === "string" && at && !chain.includes(at)) { chain.push(at); at = custom[at]?.extends; }
    if (chain.length < 2 || typeof at === "string") continue;
    const base = chain.at(-1)!;
    let command: string[] | null = null;
    const merged: Record<string, string> = {};
    for (const step of [...chain].reverse()) {
      const entry = custom[step];
      if (entry?.env && typeof entry.env === "object") for (const [k, v] of Object.entries(entry.env as Record<string, unknown>)) if (typeof v === "string") merged[k] = v;
      if (Array.isArray(entry?.command) && entry.command.length && entry.command.every(c => typeof c === "string" && c)) command = entry.command as string[];
    }
    const home = HOME_VAR[base];
    out[id] = { base, command, env: merged, ownHome: !!home && home in merged && !samePath(merged[home], env[home]) };
  }
  return out;
}

let kinds: Record<string, ProviderKind> = {};
/** The worker sets this from Paseo's config whenever it reads it (index.server.ts paseoConfig); Settings from its catalog. */
export function setProviderKinds(next: Record<string, ProviderKind>): void { kinds = next; }
/** Learns custom providers' bases from Settings' catalog (`base` on each provider), for the client's rows. */
export function learnProviderBases(providers: readonly { id: string; base?: string }[]): void {
  for (const p of providers) if (p.base && p.base !== p.id && !kinds[p.id]) kinds = { ...kinds, [p.id]: { base: p.base, command: null, env: {}, ownHome: false } };
}
/** What a custom provider was added as, or null for a built-in one (or one Follow-up hasn't read yet). */
export const providerKind = (provider: string): ProviderKind | null => kinds[provider] ?? null;
/** The built-in provider a provider id is: itself, or the one its `extends` chain reaches. Every capability check reads this. */
export const baseProvider = (provider: string) => kinds[provider]?.base ?? provider;
export const hasHooks = (provider: string) => has(HOOK_PROVIDERS, baseProvider(provider)) && !kinds[provider]?.ownHome;
/**
 * Whether Paseo runs this provider over ACP: one of its built-in ACP providers, or a provider in Paseo's config whose
 * `extends` chain reaches one (a generic ACP agent the developer added, under any id they chose). Decided from the
 * config, never from a list of ids alone.
 */
export function isAcp(provider: string, config?: ProviderConfig): boolean {
  const custom = config?.agents?.providers ?? {};
  const seen = new Set<string>();
  for (let id: unknown = provider; typeof id === "string" && !seen.has(id); id = custom[id]?.extends) {
    if (has(ACP_PROVIDERS, id)) return true;
    seen.add(id);
  }
  return false;
}

/**
 * The one capability model. `acp` overrides the config lookup when the caller already knows (Settings' catalog). A
 * custom provider the developer added is the provider its `extends` chain reaches (baseProvider): a Claude Code with
 * another label, command or env is still Claude Code, so it gets the hook, the Stop hook's turn-end checks and the
 * job guard. Its jobs run its own command and env (server/ai-jobs.ts defaultRunner), so the guard is that CLI's.
 */
export function providerCaps(provider: string, opts: { config?: ProviderConfig; acp?: boolean; hooksRun?: boolean | null } = {}): ProviderCaps {
  // A hook provider whose hooks it won't run (Codex skips one the developer hasn't reviewed in its /hooks) is a provider
  // without the hook: the turn-end event covers it (a-hook-codex-doesnt-run-falls-back). Unknown (null) keeps the hook.
  // The config given (Settings, tests) or the one the worker last read (setProviderKinds).
  const kind = opts.config ? providerKinds(opts.config)[provider] ?? null : providerKind(provider);
  const base = kind?.base ?? provider;
  const hooks = has(HOOK_PROVIDERS, base) && !kind?.ownHome && opts.hooksRun !== false;
  const acp = opts.acp ?? isAcp(provider, opts.config);
  return {
    hooks,
    instructions: hooks ? "hook" : acp ? "tool" : "system-prompt",
    turnEnd: hooks ? "hook" : "event",
    wait: base === "claude" ? "background-bash" : "detached",
    guard: has(CLI_GUARD_PROVIDERS, base) ? "cli" : has(SESSION_GUARD_PROVIDERS, base) ? "session" : null,
  };
}
/** Whether a job that reads other people's words can run on this provider (sources-are-read-only). */
export const guardedProvider = (provider: string) => providerCaps(provider).guard !== null;

const list = (names: string[], and = "and") => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;
/** The guarded providers' names, for "Install …" when none is there. */
const GUARDED_NAMES = ["Claude Code", "Codex", "OpenCode", "Pi"];
/** The guarded providers in one phrase, for every line that says where a read-only job runs. */
export const GUARDED_PHRASE = list(GUARDED_NAMES, "or");

type NoteProvider = { id: string; label: string; available: boolean; reason?: string | null; acp?: boolean; base?: string };

/**
 * What to do to run a job that reads other people's words, from what Paseo has: use a guarded provider that is there,
 * turn one on when Paseo has it turned off, install one otherwise. Never "pick" a provider the developer can't pick.
 */
export function guardAction(providers: readonly NoteProvider[]): string {
  const guarded = providers.filter(p => guardedProvider(p.base ?? p.id));
  const ready = guarded.filter(p => p.available).map(p => p.label);
  if (ready.length) return `Use ${list(ready, "or")}`;
  const off = guarded.filter(p => /turned off/i.test(p.reason ?? "")).map(p => p.label);
  if (off.length) return `Turn on ${list(off, "or")} in Paseo's Providers settings`;
  return `Install ${list(GUARDED_NAMES, "or")}`;
}

/**
 * Settings → Agents' one block under the helper rows: only what a provider the developer has can't do, at most two
 * short lines, one wording per rule (the rows say "reads other people's messages … read-only" too). ACP agents read
 * Follow-up's instructions through a tool (Paseo doesn't pass a plugin's system prompt to them): said once, with
 * nothing to do. `summariesOn` is the provider Summaries runs on: off a guarded provider it leaves out linked items, and
 * Compass and Ask read nothing (sources-are-read-only). Why AI priority can't run is on its row. Empty when every
 * feature works.
 */
export function providerNotes(providers: readonly NoteProvider[], summariesOn: string | null): string[] {
  const acp = providers.filter(p => p.available && !hasHooks(p.base ?? p.id) && (p.acp ?? isAcp(p.id))).map(p => p.label);
  const needs = summariesOn && !guardedProvider(summariesOn) ? ["Summaries' linked issues", "Sources", "Ask"] : [];
  return [
    acp.length ? `${list(acp)} ${acp.length > 1 ? "read" : "reads"} Follow-up's instructions from a tool at the start of each session. Nothing to set up.` : null,
    needs.length ? `Sources, Ask and Summaries' linked issues read other people's messages, so they need Summaries on an agent Follow-up can keep read-only. ${guardAction(providers)} for Summaries; until then Sources and Ask stay off and Summaries leave out linked issues.` : null,
  ].filter((x): x is string => !!x);
}
