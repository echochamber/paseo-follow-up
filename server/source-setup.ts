import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { cacheAge } from "../shared/cache-age";
import { fitArgs, rangeArgs, sourceId, type RecipeId, type SourcesChange, type SourcesView } from "../shared/brief-sources";
import type { Alert } from "../shared/alerts";
import {
  checkCallback, connectCommand, CONNECTORS_URL, countRead, explainLines, INVITE_DETAIL, INVITE_KEY, INVITE_TITLE, inviteShown, LOGIN_TTL_MS, loginLink, scanCard, serverLabel, testLine,
  type ConnectInput, type FoundRow, type TestOutcome,
} from "../shared/source-setup";
import { JsonFileStore } from "./json-file-store";
import type { AgentReader, CliRun } from "./source-hosts";
import type { SourceDirectory } from "./source-tools";

/**
 * Setup by conversation's worker side (docs/morning-brief.md#setup-by-conversation, shared/source-setup.ts). The
 * Overseer runs these as agent tools after the developer's Set up; the cards in its chat call the same RPCs.
 *
 * - `scan`: what the agent CLIs (or mcpproxy) list, with health. Viewing: no turn, no read (nothing-runs-unset).
 * - `test`: one read of one server the developer is setting up (its listing turn first if no turn looked at it yet),
 *   shown as a count. An explicit action, like Check sources again.
 * - `connect`: the exact `claude mcp add` argv. Invariant 340 (setup-changes-config-only-after-confirm): this is the
 *   only place Follow-up changes an agent CLI's configuration, and only through `apply`, which the developer's Apply
 *   (the card's RPC) or an agent's confirm of its planned `source_connect` calls; the dry run (`plan`) runs nothing.
 * - `signIn`: a connector's link (claude.ai's Connectors page, any browser), or a CLI login Follow-up starts with
 *   `--no-browser`, its link handed over and its pasted callback address checked by invariant 341
 *   (sign-in-callback-is-local-and-single-use) and written to that login's own input. Follow-up never fetches the
 *   address itself, so no request leaves this machine for it.
 * - The invite: one Needs-you row (a Follow-up-owned Home row) until a source is turned on or the developer removes it.
 */

const fileSchema = z.object({
  version: z.literal(1),
  /** The developer's last Set up (the panel shows setup while it's recent). */
  startedAt: z.string().nullable(),
  /** The last Build today's message from setup. */
  finishedAt: z.string().nullable(),
  /** The invite's Remove: recorded, never shown again (Undo clears it). */
  inviteRemovedAt: z.string().nullable(),
  /** The first time any source was turned on. */
  everOnAt: z.string().nullable(),
  /** Each server's last setup test, as its line. */
  tested: z.record(z.string(), z.object({ at: z.string(), line: z.string(), ok: z.boolean() })),
  /** A fresh install's Sources switch was written off by Follow-up (once) and nobody has set it since. */
  freshOff: z.boolean().default(false),
  /** Servers setup added, by name: the connect card reads "Added" after its Apply on every device. */
  applied: z.record(z.string(), z.string()).default({}),
  /** When that one-time default was written (so it is written once). */
  freshOffAt: z.string().nullable().default(null),
  /** When the invite first showed: its row's age (never a fixed date). */
  inviteAt: z.string().nullable().default(null),
});
type SetupFile = z.infer<typeof fileSchema>;
const empty = (): SetupFile => ({ version: 1, startedAt: null, finishedAt: null, inviteRemovedAt: null, everOnAt: null, tested: {}, freshOff: false, freshOffAt: null, applied: {}, inviteAt: null });
export class SourceSetupStore extends JsonFileStore<SetupFile> {
  constructor(directory: string) { super({ path: join(directory, "source-setup.json"), schema: fileSchema as never, empty }); }
}

/** A login Follow-up started: its output, its input and its end. Tests pass a fake. */
export type LoginProcess = { onOutput(cb: (text: string) => void): void; write(text: string): void; exited: Promise<number | null>; kill(): void };
export type SpawnLogin = (command: string, args: string[]) => LoginProcess;
export const liveSpawnLogin: SpawnLogin = (command, args) => {
  // An argument array, never a shell.
  const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, BROWSER: "none" } });
  const listeners: ((t: string) => void)[] = [];
  const emit = (b: Buffer) => { const t = b.toString("utf8"); for (const l of listeners) l(t); };
  child.stdout.on("data", emit); child.stderr.on("data", emit);
  return {
    onOutput: cb => { listeners.push(cb); },
    write: text => { child.stdin.write(text); },
    exited: new Promise(resolve => { child.on("exit", code => resolve(code)); child.on("error", () => resolve(null)); }),
    kill: () => { child.kill(); },
  };
};

/** One test read per recipe: the role it reads and the inputs it gives (each fitted to the tool's own schema). */
function testCall(recipe: RecipeId, props: readonly string[], now: number, timeZone: string): { role: string; args: Record<string, unknown> } {
  switch (recipe) {
    case "linear": return { role: "list_issues", args: { assignee: "me", limit: 25, first: 25 } };
    case "chat": return { role: "messages", args: { query: "to:me", keywords: "to:me", natural_language_query: "messages to me today", limit: 20 } };
    case "mail": return { role: "messages", args: { query: "is:unread", q: "is:unread", search: "is:unread", limit: 20 } };
    case "doc": return { role: "search", args: { query: "plan", q: "plan" } };
    case "calendar": return { role: "events", args: rangeArgs(props, new Date(now).toISOString(), new Date(now + 86_400_000).toISOString(), timeZone) };
  }
}

export type SourceSetupDeps = {
  store: SourceSetupStore;
  tools: SourceDirectory;
  /** The brief's sources (server/brief-sources.ts): the rows, a check, a preview. */
  sources: { view(opts?: { check?: boolean }): Promise<SourcesView>; check(opts?: { list?: "none" | "wanted" | "all" }): Promise<void>; set(change: SourcesChange): Promise<SourcesView>; settled(): Promise<void> };
  /** The agent reader (null on an mcpproxy host): connectors, and one server's listing turn. */
  reader: () => AgentReader | null;
  run: CliRun;
  spawnLogin?: SpawnLogin;
  claude?: string;
  timeZone?: () => string;
  now?: () => number;
};

type Session = { server: string; label: string; url: string; port: number; path: string; proc: LoginProcess; at: number };
const oneLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0].replace(/\s+/g, " ").slice(0, 200);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

export class SourceSetup {
  private sessions = new Map<string, Session>();
  /** Hashes of callback addresses already used (the addresses themselves are never kept). */
  private used = new Set<string>();
  private writingDefault = false;
  /** `claude mcp add` runs, for tests. */
  applied = 0;
  constructor(private d: SourceSetupDeps) {}
  private now() { return this.d.now?.() ?? Date.now(); }
  private iso() { return new Date(this.now()).toISOString(); }

  /** Which listed servers are claude.ai connectors (their sign-in is on claude.ai). */
  private async connectors(): Promise<Set<string>> {
    const r = this.d.reader();
    if (!r || this.d.tools.host() === "mcpproxy") return new Set();
    return new Set((await r.servers().catch(() => [])).filter(s => s.connector).map(s => s.name));
  }

  /** What connecting gives you, and what I found: the CLIs' lists only, never a turn or a read. */
  async scan(): Promise<{ explain: ReturnType<typeof explainLines>; found: FoundRow[]; github: string | null }> {
    await this.d.sources.check({ list: "none" });
    const [view, connectors, file] = await Promise.all([this.d.sources.view(), this.connectors(), this.d.store.read()]);
    const card = scanCard({ sources: view.sources, connectors, tested: file.tested });
    return { explain: explainLines(), ...card };
  }

  /** One read of one server, as a count. A server no turn has looked at gets its listing turn first. */
  async test(server: string): Promise<{ server: string; label: string; ok: boolean; count: number | null; noun: string; line: string }> {
    const label = serverLabel(server);
    const done = async (o: TestOutcome) => {
      const line = testLine(o);
      await this.d.store.mutate(f => { f.tested[server] = { at: this.iso(), line, ok: o.ok }; });
      return { server, label, ok: o.ok, count: o.ok ? o.count : null, noun: o.ok ? o.noun : "items", line };
    };
    let view = await this.d.sources.view();
    let row = view.sources.find(s => s.server === server);
    if (!row) throw new Error(`${server} isn't one of the servers your agent CLI lists. Run sources_scan for the names.`);
    if (row.via === "codex") return done({ ok: false, error: "Reads need Claude Code or mcpproxy." });
    if (row.health === "sign-in") return done({ ok: false, signIn: true });
    const reader = this.d.reader();
    if (reader && this.d.tools.host() === "agent" && row.kind === "skipped") {
      await reader.listServers([server], "developer");
      await this.d.sources.check({ list: "none" });
      view = await this.d.sources.view();
      row = view.sources.find(s => s.server === server) ?? row;
    }
    const discovery = this.d.tools.cached() ?? await this.d.tools.discover();
    const m = discovery.matched.find(x => x.server === server);
    if (row.kind === "ask") {
      await this.d.sources.set({ preview: row.id });
      await this.d.sources.settled();
      const asked = (await this.d.sources.view()).sources.find(s => s.id === row!.id)?.asked;
      return done(asked?.error ? { ok: false, error: asked.error } : { ok: true, count: asked?.items.length ?? null, noun: "items" });
    }
    if (!m?.recipe) return done({ ok: false, error: row.detail ?? "It has no tools Follow-up can read" });
    const props = (name: string) => discovery.tools.find(t => t.server === server && t.name === name)?.props ?? [];
    const plan = testCall(m.recipe, props(m.roles.events ?? ""), this.now(), this.d.timeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
    const tool = m.roles[plan.role];
    if (!tool) return done({ ok: false, error: "It has no tool for a test read" });
    try {
      const text = await this.d.tools.callTool(server, tool, fitArgs(props(tool), plan.args), { reason: "setup: one test read", timeoutMs: 60_000, trigger: "developer" });
      return done({ ok: true, ...countRead(m.recipe, text) });
    } catch (e) { return done({ ok: false, error: oneLine(e) }); }
  }

  /** The dry run: the exact command, its scope. Runs nothing. */
  async plan(input: ConnectInput): Promise<{ name: string; command: string; scope: string }> {
    const p = connectCommand(input);
    if (!p.ok) throw new Error(p.error);
    const view = await this.d.sources.view();
    if (view.sources.some(s => s.server === p.name)) throw new Error(`${p.name} is already connected. Test it with source_test, or pick another name.`);
    return { name: p.name, command: p.command, scope: p.scope };
  }

  /**
   * The apply (invariant 340): the same argv the dry run showed, once. Only the developer's Apply or an agent's
   * confirmed plan reaches here.
   */
  async apply(input: ConnectInput): Promise<{ applied: true; name: string; command: string; at: string; line: string | null }> {
    const shown = await this.plan(input);
    const p = connectCommand(input);
    if (!p.ok) throw new Error(p.error);
    this.applied++;
    try { await this.d.run(this.d.claude ?? "claude", p.argv, 60_000); }
    catch (e) { throw new Error(`Claude Code didn't add it: ${oneLine(e)}`); }
    // The new server is on the next list.
    await this.d.reader()?.servers(true).catch(() => undefined);
    await this.d.sources.check({ list: "none" }).catch(() => undefined);
    const at = this.iso();
    await this.d.store.mutate(f => { f.applied[shown.name] = at; });
    return { applied: true, name: shown.name, command: shown.command, at, line: null };
  }

  /**
   * A sign-in: a connector's link (no paste), or a CLI login Follow-up starts headless, handing over its link and,
   * when it redirects to this machine, taking the pasted address. With `callback`: finish that login.
   */
  async signIn(server: string, callback?: string): Promise<{ server: string; label: string; url: string; paste: boolean; connector: boolean; done?: boolean; line?: string | null }> {
    const label = serverLabel(server);
    if (callback !== undefined) return this.finish(server, callback);
    const reader = this.d.reader();
    const found = (await reader?.servers().catch(() => []) ?? []).find(s => s.name === server);
    if (!found) throw new Error(`${server} isn't one of the servers your agent CLI lists. Run sources_scan for the names.`);
    if (found.connector) return { server, label, url: CONNECTORS_URL, paste: false, connector: true, line: `Open this on your laptop or phone and connect ${label} there.` };
    this.drop(server);
    const command = found.host === "codex" ? "codex" : this.d.claude ?? "claude";
    const proc = (this.d.spawnLogin ?? liveSpawnLogin)(command, ["mcp", "login", "--no-browser", server]);
    let out = "";
    const link = await new Promise<ReturnType<typeof loginLink>>(resolve => {
      const timer = setTimeout(() => resolve(null), 20_000);
      proc.onOutput(t => { out += t; const l = loginLink(out); if (l) { clearTimeout(timer); resolve(l); } });
      void proc.exited.then(() => { clearTimeout(timer); resolve(loginLink(out)); });
    });
    if (!link) { proc.kill(); throw new Error(`The sign-in for ${label} printed no link: ${out.trim().split("\n").at(-1)?.slice(0, 160) || "it ended"}.`); }
    if (link.port === null) { proc.kill(); return { server, label, url: link.url, paste: false, connector: false, line: "Open this on your laptop or phone and sign in." }; }
    this.sessions.set(server, { server, label, url: link.url, port: link.port, path: link.path, proc, at: this.now() });
    void proc.exited.then(() => { const s = this.sessions.get(server); if (s?.proc === proc) this.sessions.delete(server); });
    return { server, label, url: link.url, paste: true, connector: false, line: "Open this on your laptop or phone. When the sign-in ends on a page that doesn't load, paste its address here." };
  }

  private async finish(server: string, pasted: string) {
    const s = this.sessions.get(server);
    if (!s || cacheAge(this.now(), s.at) > LOGIN_TTL_MS) { this.drop(server); throw new Error("This sign-in isn't running any more. Start it again for a new link."); }
    // A used address is refused whatever happened to it (only its hash is kept, never the address).
    const check = checkCallback(pasted, { port: s.port, path: s.path }, this.used.has(digest(pasted.trim())) ? new Set([pasted.trim()]) : new Set());
    if (!check.ok) throw new Error(check.error);
    // Single use: recorded before it goes anywhere, and only its hash is kept.
    this.used.add(digest(check.url));
    s.proc.write(`${check.url}\n`);
    const code = await Promise.race([s.proc.exited, new Promise<"slow">(r => setTimeout(() => r("slow"), 60_000))]);
    this.sessions.delete(server);
    if (code === "slow") { s.proc.kill(); throw new Error("The sign-in didn't finish. Start it again for a new link."); }
    if (code !== 0) throw new Error("The sign-in didn't take that address. Start it again for a new link.");
    await this.d.reader()?.servers(true).catch(() => undefined);
    return { server, label: s.label, url: s.url, paste: true, connector: false, done: true, line: "Signed in" };
  }

  private drop(server: string) { const s = this.sessions.get(server); if (s) { s.proc.kill(); this.sessions.delete(server); } }
  /** Stop: every login Follow-up started ends. */
  close() { for (const s of [...this.sessions.keys()]) this.drop(s); }

  // ---------- setup's own state and the invite ----------

  async started(): Promise<void> { await this.d.store.mutate(f => { f.startedAt = this.iso(); }); }
  async finished(): Promise<void> { await this.d.store.mutate(f => { f.finishedAt = this.iso(); }); }
  /** A source was turned on: the invite never shows again. */
  async noteOn(): Promise<void> { await this.d.store.mutate(f => { f.everOnAt ??= this.iso(); }); }
  /**
   * Fresh installs start with Sources off (nothing runs unset): written once, on the first start of a fresh install.
   * `off` writes the switch; the flag stays until anyone sets the switch (`switchSet`).
   */
  async freshDefault(install: "fresh" | "existing" | null, off: () => Promise<void>): Promise<boolean> {
    if (install !== "fresh" || (await this.d.store.read()).freshOffAt) return false;
    this.writingDefault = true;
    try { await off(); } finally { this.writingDefault = false; }
    await this.d.store.mutate(f => { f.freshOff = true; f.freshOffAt = this.iso(); });
    return true;
  }
  /** Sources was set by the developer or an agent: the fresh default no longer holds it. */
  async switchSet(): Promise<void> { if (this.writingDefault) return; if ((await this.d.store.read()).freshOff) await this.d.store.mutate(f => { f.freshOff = false; }); }
  /** Whether Sources is off only because of the fresh default (turning a source on then turns it on). */
  async heldOff(): Promise<boolean> { return (await this.d.store.read()).freshOff; }
  async state(): Promise<{ startedAt: string | null; finishedAt: string | null; active: boolean; tested: Record<string, string>; applied: Record<string, string> }> {
    const f = await this.d.store.read();
    const active = !!f.startedAt && this.now() - Date.parse(f.startedAt) < 2 * 60 * 60_000 && (!f.finishedAt || f.finishedAt < f.startedAt);
    return { startedAt: f.startedAt, finishedAt: f.finishedAt, active, tested: Object.fromEntries(Object.entries(f.tested).filter(([, t]) => t.ok).map(([k, t]) => [k, t.line])), applied: { ...f.applied } };
  }

  /** The invite as a Follow-up-owned Home row, or null. */
  async invite(ctx: { hasData: boolean; anyOn: boolean; defaultsOn: boolean; setupOn: boolean }): Promise<Alert | null> {
    const f = await this.d.store.read();
    if (!inviteShown({ ...ctx, everOn: !!f.everOnAt, removedAt: f.inviteRemovedAt })) return null;
    let at = f.inviteAt;
    if (!at) { at = this.iso(); const first = at; await this.d.store.mutate(x => { x.inviteAt ??= first; }); }
    return { source: "follow-up", key: INVITE_KEY, workspaceId: null, agentId: null, title: INVITE_TITLE, detail: INVITE_DETAIL, severity: "warning",
      action: { label: "Set up", plugin: "follow-up", rpc: "follow.source-setup-start" }, since: at, expiresAt: "9999-12-31T00:00:00.000Z", failed: null };
  }
  /** The invite's Remove (and its Undo): recorded on the host, so it never comes back on any device. */
  async removeInvite(undo = false): Promise<{ name: string }> {
    const f = await this.d.store.read();
    if (!undo && f.inviteRemovedAt) throw new Error(`"${INVITE_TITLE}" is already removed.`);
    if (undo && !f.inviteRemovedAt) throw new Error(`"${INVITE_TITLE}" isn't removed, so there is nothing to undo.`);
    await this.d.store.mutate(x => { x.inviteRemovedAt = undo ? null : this.iso(); });
    return { name: `"${INVITE_TITLE}"` };
  }
}

/** Whether any outside source is on now (an `mcp:` id turned on). */
export const anySourceOn = (on: Readonly<Record<string, boolean>>) => Object.entries(on).some(([id, v]) => v && id.startsWith("mcp:"));
export { sourceId };
