import { z } from "zod";
import { GITHUB_SOURCE, PASEO_SOURCE, parseEvents, parseMail, type BriefSource, type RecipeId } from "./brief-sources";
import { toolResult } from "./tool-result";

/**
 * Setup by conversation (docs/morning-brief.md#setup-by-conversation): the developer clicks Set up (Settings →
 * Sources, the panel's Connect more, New's Linear line, the one Needs-you invite) and the Overseer walks them
 * through connecting their tools with four agent tools, each drawn as a card in its chat, never as raw tool output:
 * `sources_scan` (what the agent CLIs list, free: no turn), `source_test` (one read of one server, shown as a count),
 * `source_connect` (the exact `claude mcp add` argv, planned; it runs only on Apply or the agent's confirm, invariant
 * 340) and `source_sign_in` (a link, and for a CLI login a pasted callback address checked by invariant 341). Turning
 * sources on is `set_compass`. Pure: the rules, the words and the cards; server/source-setup.ts runs them.
 */

/** The tools whose calls draw as setup cards: the four setup tools and set_compass's Turn on (switches only). */
export const SETUP_TOOLS = ["sources_scan", "source_test", "source_connect", "source_sign_in", "set_compass"] as const;
export type SetupTool = typeof SETUP_TOOLS[number];

/** Where claude.ai's connectors are signed in: works from any browser, so a headless host hands it over as a link. */
export const CONNECTORS_URL = "https://claude.ai/settings/connectors";
/** The path a CLI login's local callback listens on. */
export const CALLBACK_PATH = "/callback";
/** A login Follow-up started is dropped after this. */
export const LOGIN_TTL_MS = 10 * 60_000;

// ---------- step 1: what connecting gives you ----------

/** One concrete line per kind of tool: what the developer gets, in their words. */
export function explainLines(): { kind: string; gives: string }[] {
  return [
    { kind: "Linear or Jira", gives: "Your queue, what was raised overnight, and Open a workspace on an issue" },
    { kind: "Slack or Teams", gives: "Asks to you from DMs and the channels you pick, each with Open a workspace" },
    { kind: "Google Calendar or Outlook", gives: "Your meetings on the day line, so tasks fit the gaps" },
    { kind: "GitHub", gives: "Already on: merges and reviews asked of you" },
  ];
}
export const EXPLAIN_FOOT = "Follow-up only reads. Nothing is read until you turn a source on.";

// ---------- step 2: what I found ----------

export type FoundRow = { server: string; label: string; kind?: string | null; via: string; state: string; tone: "ok" | "warn" | "off"; on?: boolean; tested: string | null };
export type ScanView = {
  sources: readonly BriefSource[];
  /** Servers that are claude.ai connectors (their sign-in is on claude.ai). */
  connectors: ReadonlySet<string>;
  /** Each server's last setup test (source-setup.json). */
  tested: Readonly<Record<string, { at: string; line: string; ok: boolean } | undefined>>;
};
export type ScanCard = { found: FoundRow[]; github: string | null };

/** "claude.ai Acme Chat" → "Acme Chat": the connector prefix says how it's reached, which `via` already does. */
export const serverLabel = (server: string) => server.replace(/^claude\.ai /, "");

const VIA = { claude: "Claude Code", codex: "Codex", mcpproxy: "mcpproxy" } as const;

/** What I found: every server the host lists, how it's reached and its health in plain words. GitHub's line apart. */
export function scanCard(view: ScanView): ScanCard {
  const found: FoundRow[] = [];
  for (const s of view.sources) {
    if (!s.server || s.id === GITHUB_SOURCE || s.id === PASEO_SOURCE) continue;
    const via = view.connectors.has(s.server) ? "claude.ai connector" : VIA[(s.via ?? "claude") as keyof typeof VIA] ?? "Claude Code";
    const codex = s.via === "codex";
    const [state, tone]: [string, FoundRow["tone"]] = codex ? ["Reads need Claude Code", "off"]
      : s.health === "sign-in" ? ["Needs sign-in", "warn"]
      : s.health === "failed" ? ["Couldn't connect", "warn"]
      : ["Connected", "ok"];
    const t = view.tested[s.server];
    found.push({ server: s.server, label: serverLabel(s.server), kind: s.recipe ? s.label : null, via, state, tone, on: s.on, tested: t?.line ?? null });
  }
  const gh = view.sources.find(s => s.id === GITHUB_SOURCE);
  return { found, github: gh?.on ? "Already on: merges and reviews asked of you" : gh ? "Off: turn it on to see reviews asked of you" : null };
}

// ---------- step 3: one read, shown as a count ----------

const NOUN: Record<RecipeId, string> = { linear: "issues", chat: "messages", calendar: "meetings", mail: "emails", doc: "pages" };

/** The biggest list in a JSON reply (top level or one field down): how many things the read returned. */
function biggestList(text: string): number | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (Array.isArray(v)) return v.length;
  if (!v || typeof v !== "object") return null;
  let best: number | null = null;
  for (const x of Object.values(v as Record<string, unknown>)) {
    const n = Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.values(x as Record<string, unknown>).filter(Array.isArray).reduce((m: number, a) => Math.max(m, (a as unknown[]).length), -1) : -1;
    if (n >= 0 && (best === null || n > best)) best = n;
  }
  return best;
}

/** A test read's count: never its content. */
export function countRead(recipe: RecipeId | null, text: string): { count: number | null; noun: string } {
  const noun = recipe ? NOUN[recipe] : "items";
  if (recipe === "calendar") { const n = parseEvents(text).length; return { count: n || biggestList(text), noun }; }
  if (recipe === "mail") { const n = parseMail(text).length; return { count: n || biggestList(text), noun }; }
  return { count: biggestList(text), noun };
}

export type TestOutcome = { ok: true; count: number | null; noun: string } | { ok: false; signIn?: boolean; error?: string };
/** "Read 23 issues", "Read it", "Sign in first", "Couldn't read it: …". */
export function testLine(o: TestOutcome): string {
  if (o.ok) return o.count === null ? "Read it" : `Read ${o.count} ${o.count === 1 ? o.noun.replace(/s$/, "") : o.noun}`;
  if (o.signIn) return "Sign in first";
  return `Couldn't read it: ${o.error ?? "it failed"}`;
}

// ---------- step 5: connect (invariant 340) ----------

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
export const connectInputSchema = z.strictObject({
  /** The server's name in Claude Code. */
  name: z.string().trim().min(1).max(63),
  /** A remote server's address (http or sse). */
  url: z.string().trim().max(500).optional(),
  /** A local server's command and its arguments (stdio). */
  command: z.string().trim().min(1).max(200).optional(),
  args: z.array(z.string().max(300)).max(20).optional(),
  transport: z.enum(["http", "sse", "stdio"]).optional(),
  /** user (default): every project; local: only Follow-up's reads; project: a repository's .mcp.json. */
  scope: z.enum(["user", "local", "project"]).optional(),
});
export type ConnectInput = z.infer<typeof connectInputSchema>;
export type ConnectPlan = { ok: true; name: string; argv: string[]; command: string; scope: string } | { ok: false; error: string };

const SCOPE_WORDS = { user: "Your Claude Code user settings: every project can read it", local: "Claude Code's settings for Follow-up's own folder only", project: "This project's .mcp.json, shared with the repository" } as const;
const shellWord = (w: string) => /^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`;

/** A remote address: https anywhere, plain http only to this machine. */
function goodUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
}

/**
 * The exact `claude mcp add` argument array a connect runs, and the line the card shows. Built here for both the dry
 * run and the apply, so what runs is what was shown. Claude Code only: the agent reader reads through it (a Codex
 * server can't be read yet), so connecting to Codex would add nothing the day can read.
 */
export function connectCommand(input: ConnectInput): ConnectPlan {
  if (!NAME.test(input.name)) return { ok: false, error: "A server name is letters, digits, dots, dashes or underscores, starting with a letter or digit." };
  const scope = input.scope ?? "user";
  if (input.url && input.command) return { ok: false, error: "Give a url (a remote server) or a command (a local one), not both." };
  let argv: string[];
  if (input.url) {
    if (!goodUrl(input.url)) return { ok: false, error: "The address must be https (plain http only to localhost), with no user name or password in it." };
    const transport = input.transport === "sse" ? "sse" : "http";
    argv = ["mcp", "add", "--transport", transport, "--scope", scope, input.name, input.url];
  } else if (input.command) {
    if (input.command.startsWith("-")) return { ok: false, error: "The command can't start with a dash." };
    argv = ["mcp", "add", "--scope", scope, input.name, "--", input.command, ...(input.args ?? [])];
  } else return { ok: false, error: "Give the server's url, or the command that starts it." };
  return { ok: true, name: input.name, argv, command: ["claude", ...argv].map(shellWord).join(" "), scope: SCOPE_WORDS[scope] };
}

// ---------- step 6: sign in (invariant 341) ----------

/** The authorization link a CLI login printed, and the local port and path its redirect comes back to (null: no paste). */
export function loginLink(output: string): { url: string; port: number | null; path: string } | null {
  const m = /https:\/\/[^\s"'<>]+/.exec(output);
  if (!m) return null;
  let port: number | null = null; let path = CALLBACK_PATH;
  try {
    const redirect = new URL(m[0]).searchParams.get("redirect_uri");
    if (redirect) {
      const r = new URL(redirect);
      if (r.protocol === "http:" && (r.hostname === "localhost" || r.hostname === "127.0.0.1") && r.port) { port = Number(r.port); path = r.pathname || CALLBACK_PATH; }
    }
  } catch { /* no redirect: no paste */ }
  return { url: m[0], port, path };
}

/**
 * Whether a pasted address may finish the sign-in: http://localhost or http://127.0.0.1, exactly the port of the
 * login Follow-up started, its callback path, a code (or the provider's error) in the query, never one used before.
 */
export function checkCallback(pasted: string, expected: { port: number; path: string }, used: ReadonlySet<string>): { ok: true; url: string } | { ok: false; error: string } {
  const raw = pasted.trim();
  if (used.has(raw)) return { ok: false, error: "That address was already used. Sign in again for a new one." };
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, error: "That isn't a web address. Paste the whole address the sign-in ended on." }; }
  if (u.protocol !== "http:") return { ok: false, error: "The address must start with http: (the sign-in's local callback)." };
  if (u.username || u.password || (u.hostname !== "localhost" && u.hostname !== "127.0.0.1")) return { ok: false, error: "Only an address on localhost or 127.0.0.1 can finish a sign-in." };
  if (Number(u.port) !== expected.port) return { ok: false, error: `That address is for another sign-in (port ${u.port || "80"}, not ${expected.port}). Paste the one this sign-in ended on.` };
  if (u.pathname !== expected.path) return { ok: false, error: `The address must end in ${expected.path}.` };
  if (!u.searchParams.has("code") && !u.searchParams.has("error")) return { ok: false, error: "The address has no code in it. Paste the whole address, with everything after the ?." };
  return { ok: true, url: raw };
}

/** The sign-in card's one button: Finish once a paste is there, else I signed in; a connector takes no paste. */
export const signInButtons = (card: { paste: boolean }, typed: string): ("finish" | "signed-in")[] => card.paste && typed.trim() ? ["finish"] : ["signed-in"];

// ---------- the invite ----------

/**
 * The one Needs-you invite ("Connect Slack, Linear or your calendar to your day"): only on a host with Follow-up data,
 * where no source is on or ever was, that the developer never removed it from, whose sources don't start on by
 * themselves (mcpproxy), and while setup can run (the Assistant and Sources on).
 */
export function inviteShown(i: { hasData: boolean; anyOn: boolean; everOn: boolean; removedAt: string | null; defaultsOn: boolean; setupOn: boolean }): boolean {
  return i.hasData && !i.anyOn && !i.everOn && !i.removedAt && !i.defaultsOn && i.setupOn;
}
export const INVITE_KEY = "sources-invite";
/** The sources invite's row (source "follow-up", key INVITE_KEY). */
export const isInvite = (a: { source: string; key: string }): boolean => a.source === "follow-up" && a.key === INVITE_KEY;
/**
 * The Home-level rows that count: everything but the invite. The invite is a suggestion: its row sits last in Needs
 * you, but no number counts it (Needs you's, the sidebar badge, the strip, the brief), so every count agrees.
 */
export const countedAlerts = <A extends { source: string; key: string }>(alerts: readonly A[]): A[] => alerts.filter(a => !isInvite(a));
export const INVITE_TITLE = "Connect Slack, Linear or your calendar to your day";
export const INVITE_DETAIL = "Asks to you, raised issues and your meetings, in the Assistant each morning";

// ---------- the cards in the chat ----------

const foundSchema = z.object({ server: z.string(), label: z.string(), kind: z.string().nullable().optional(), via: z.string(), state: z.string(), tone: z.enum(["ok", "warn", "off"]), on: z.boolean().optional(), tested: z.string().nullable().optional() });
const scanOut = z.object({ explain: z.array(z.object({ kind: z.string(), gives: z.string() })).optional(), found: z.array(foundSchema), github: z.string().nullable().optional() });
const testOut = z.object({ server: z.string(), label: z.string(), ok: z.boolean(), line: z.string(), count: z.number().nullable().optional(), noun: z.string().optional() });
const connectDry = z.object({ dryRun: z.literal(true), planId: z.string(), change: z.record(z.string(), z.unknown()), before: z.object({ command: z.string(), scope: z.string(), name: z.string() }).nullable().optional() });
const connectDone = z.object({ applied: z.literal(true), name: z.string(), command: z.string(), at: z.string(), line: z.string().nullable().optional() });
const signInOut = z.object({ server: z.string(), label: z.string(), url: z.string(), paste: z.boolean(), connector: z.boolean(), done: z.boolean().optional(), line: z.string().nullable().optional() });

export type SetupCard =
  | { kind: "found"; explain: { kind: string; gives: string }[] | null; found: z.infer<typeof foundSchema>[]; github: string | null }
  | { kind: "test"; server: string; label: string; ok: boolean; line: string }
  | { kind: "connect"; planId: string; change: Record<string, unknown>; command: string; scope: string; name: string }
  | { kind: "applied"; name: string; command: string; at: string; line: string | null }
  | { kind: "sign-in"; server: string; label: string; url: string; paste: boolean; connector: boolean; done: boolean; line: string | null }
  /** Turn on: set_compass's dry run with only `inputs.on`, drawn as switches and Build today's message. */
  | { kind: "ready"; planId: string; rows: { id: string; label: string; on: boolean }[] };
const readyDry = z.object({ dryRun: z.literal(true), planId: z.string(), change: z.strictObject({ inputs: z.strictObject({ on: z.record(z.string(), z.boolean()) }) }) });

/**
 * A setup tool call as its card: only a completed call whose result is the card's shape (running, failed or an
 * unexpected result stays a step). Every reader of the result goes through `toolResult` (invariant 61).
 */
export function setupCard(tool: string, call: { status?: string; input?: unknown; output?: unknown }): SetupCard | null {
  if (call.status !== "completed" || call.output === undefined) return null;
  const r = toolResult(call.output);
  const v = r.object ?? r.value;
  if (tool === "sources_scan") { const p = scanOut.safeParse(v); return p.success ? { kind: "found", explain: p.data.explain ?? null, found: p.data.found, github: p.data.github ?? null } : null; }
  if (tool === "source_test") { const p = testOut.safeParse(v); return p.success ? { kind: "test", server: p.data.server, label: p.data.label, ok: p.data.ok, line: p.data.line } : null; }
  if (tool === "source_connect") {
    const d = connectDry.safeParse(v);
    if (d.success && d.data.before) return { kind: "connect", planId: d.data.planId, change: d.data.change, ...d.data.before };
    const a = connectDone.safeParse(v);
    return a.success ? { kind: "applied", name: a.data.name, command: a.data.command, at: a.data.at, line: a.data.line ?? null } : null;
  }
  if (tool === "set_compass") {
    const p = readyDry.safeParse(v);
    if (!p.success) return null;
    const rows = Object.entries(p.data.change.inputs.on).map(([id, on]) => ({ id, label: id.startsWith("mcp:") ? serverLabel(id.slice(4)) : id === "gh" ? "GitHub" : id, on }));
    return rows.length ? { kind: "ready", planId: p.data.planId, rows } : null;
  }
  if (tool === "source_sign_in") { const p = signInOut.safeParse(v); return p.success ? { kind: "sign-in", server: p.data.server, label: p.data.label, url: p.data.url, paste: p.data.paste, connector: p.data.connector, done: !!p.data.done, line: p.data.line ?? null } : null; }
  return null;
}

/** "mcp__paseo__follow_source_test" (or the bridge's spellings) → "source_test" when it is a setup tool. */
export function setupToolName(name: string): SetupTool | null {
  const m = /(?:^|__|\.|\/|:)follow_([a-z_]+)$/.exec(name) ?? /^mcp__follow-up__([a-z_]+)$/.exec(name);
  return m && (SETUP_TOOLS as readonly string[]).includes(m[1]) ? m[1] as SetupTool : null;
}
