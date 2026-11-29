import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Whether Codex runs Follow-up's hooks (a-hook-codex-doesnt-run-falls-back). Codex runs a hook from hooks.json only
 * after the developer reviews it in Codex's /hooks; a hook never reviewed, or changed since (its content hash moved:
 * Follow-up rewrote the command, or its place in the file), is skipped without a word. Then a Codex agent gets no
 * sync reminder, no needs_you nudge and no due tasks at its turn end, so the turn-end event covers it instead
 * (server/turn-end.ts), and the checks step tells the developer once (shared/onboarding.ts toolsCheck).
 *
 * Codex says it itself: its app server's `hooks/list` gives each hook its command, whether it is on and its
 * `trustStatus` (trusted, untrusted, modified, managed), computed by Codex. Follow-up never re-derives Codex's hash and
 * never reads config.toml or auth.json itself. A Codex too old for `hooks/list` has no review step: its hooks run.
 */

/** One hook as Codex's `hooks/list` gives it (only the fields read here). */
export type ListedHook = { key: string; eventName: string; command?: string | null; enabled?: boolean; trustStatus?: string };
/** Follow-up's four Codex hooks (server/agent-hooks.ts), as `hooks/list` names their events. */
export const FOLLOW_UP_CODEX_EVENTS = ["sessionStart", "userPromptSubmit", "postToolUse", "stop"] as const;
export type CodexHookCheck = {
  /** Codex runs Follow-up's Stop hook: the hook gives the turn-end checks; false: the turn-end event does. */
  stopRuns: boolean;
  /** Follow-up's hook events Codex won't run (not there, off, not reviewed, or changed since review). */
  notRunning: string[];
};

const RUNS = new Set(["trusted", "managed"]);
/** What Codex will run of Follow-up's hooks, from `hooks/list`. Follow-up's are the ones whose command runs `script`. Pure. */
export function readCodexHooks(hooks: readonly ListedHook[], script: string): CodexHookCheck {
  const ours = hooks.filter(h => typeof h.command === "string" && h.command.includes(script));
  // A Codex that lists hooks without a trust status has no review step: what it lists, it runs.
  const runs = (event: string) => ours.some(h => h.eventName === event && h.enabled !== false && (h.trustStatus === undefined || RUNS.has(h.trustStatus)));
  return { stopRuns: runs("stop"), notRunning: FOLLOW_UP_CODEX_EVENTS.filter(e => !runs(e)) };
}

/**
 * Codex's own list of its hooks for `codexHome`: one short-lived `codex app-server` (no model call, no login used),
 * `initialize` then `hooks/list`, then it exits. Null when this Codex has no `hooks/list` (older: no review step).
 * Throws when Codex can't be run or doesn't answer in time.
 */
export function listCodexHooks(opts: { codexHome: string; command?: string; cwd?: string; timeoutMs?: number }): Promise<ListedHook[] | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(opts.command ?? "codex", ["app-server"], { env: { ...process.env, CODEX_HOME: opts.codexHome }, stdio: ["pipe", "pipe", "ignore"] });
    let settled = false;
    const done = (error: Error | null, value?: ListedHook[] | null) => {
      if (settled) return; settled = true; clearTimeout(timer);
      child.kill();
      if (error) reject(error); else resolve(value ?? null);
    };
    const timer = setTimeout(() => done(new Error("Codex didn't list its hooks in time")), opts.timeoutMs ?? 15_000);
    const send = (message: object) => { try { child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n"); } catch (error) { done(error as Error); } };
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 4_000_000) return done(new Error("Codex's hook list was too large"));
      for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
        const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
        let message: { id?: unknown; result?: { data?: { hooks?: ListedHook[] }[] }; error?: { code?: number; message?: string } };
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id === 1) {
          if (message.error) return done(new Error(`Codex refused to start: ${message.error.message ?? "unknown error"}`));
          send({ method: "initialized" });
          send({ id: 2, method: "hooks/list", params: { cwds: [opts.cwd ?? homedir()] } });
        } else if (message.id === 2) {
          // -32601: method not found, a Codex from before hook review.
          if (message.error) return message.error.code === -32601 ? done(null, null) : done(new Error(`Codex couldn't list its hooks: ${message.error.message ?? "unknown error"}`));
          return done(null, (message.result?.data ?? []).flatMap(entry => entry.hooks ?? []));
        }
      }
    });
    child.on("error", error => done(error));
    child.on("exit", () => done(new Error("Codex exited before listing its hooks")));
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "follow-up", version: "1" } } });
  });
}

type CodexHooksDeps = {
  codexHome?: string;
  /** Follow-up's installed hook script (plugin-data/follow-up/agent-hook.mjs). */
  script: string;
  list?: (codexHome: string) => Promise<ListedHook[] | null>;
  now?: () => number;
};
/** How often a check that failed (Codex didn't answer) is tried again while nothing on disk changes. */
export const CODEX_HOOKS_RETRY_MS = 10 * 60_000;

/**
 * Whether Codex runs Follow-up's hooks now, kept current at no standing cost: `refresh` (called when a Codex agent's
 * turn starts) asks Codex again only when hooks.json or config.toml changed since it last asked (a review, a reinstall,
 * an edit), one check at a time, and never at worker start, so a worker with no Codex agent never runs Codex.
 */
export class CodexHooks {
  readonly codexHome: string;
  private check: CodexHookCheck | null = null;
  private seen: string | null = null;
  private failedAt = 0;
  private running: Promise<void> | null = null;
  constructor(private d: CodexHooksDeps) { this.codexHome = d.codexHome ?? process.env.CODEX_HOME ?? join(homedir(), ".codex"); }

  /** True or false once Codex has said; null until then (the hook is assumed to run, as before). */
  hooksRun(): boolean | null { return this.check ? this.check.stopRuns : null; }
  /** Follow-up's hook events Codex won't run, for the checks step; empty until Codex has said. */
  notRunning(): string[] { return this.check?.notRunning ?? []; }

  refresh(): Promise<void> {
    this.running ??= this.ask().finally(() => { this.running = null; });
    return this.running;
  }

  private async ask(): Promise<void> {
    const print = await this.fingerprint();
    const now = (this.d.now ?? Date.now)();
    if (print === this.seen && (this.check || now - this.failedAt < CODEX_HOOKS_RETRY_MS)) return;
    try {
      const hooks = await (this.d.list ?? (home => listCodexHooks({ codexHome: home })))(this.codexHome);
      this.check = hooks === null ? { stopRuns: true, notRunning: [] } : readCodexHooks(hooks, this.d.script);
      this.failedAt = 0;
    } catch {
      // Codex didn't answer: keep what it said last (or nothing: the hook is assumed to run) and ask again later.
      this.failedAt = now;
    }
    this.seen = print;
  }

  /** hooks.json's and config.toml's size and modified time: what a review, a reinstall or an edit changes. */
  private async fingerprint(): Promise<string> {
    const one = (name: string) => stat(join(this.codexHome, name)).then(s => `${s.size}:${s.mtimeMs}`, () => "-");
    return `${await one("hooks.json")}|${await one("config.toml")}`;
  }
}
