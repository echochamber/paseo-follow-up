import { z } from "zod";
import type { ReadTool } from "./brief-sources";

/**
 * Where Follow-up's outside reads come from when mcpproxy isn't installed (sources-need-no-proxy,
 * docs/morning-brief.md#sources). The developer's own agent CLI already reaches their MCP servers: Claude Code's
 * servers and claude.ai connectors (`claude mcp list`), Codex's (`codex mcp list --json`). The server-side reader
 * (server/source-hosts.ts) lists those servers, asks one guarded fast-model turn for their tools' shapes, and reads
 * through one guarded turn per call, taking each tool's result from the CLI's own event stream, never from the
 * model's words. Pure: the parsers, the prompts and the read-only rule.
 */

/** Which host a server came from: mcpproxy (when it is installed, it wins), Claude Code, or Codex. */
export const SOURCE_HOSTS = ["mcpproxy", "claude", "codex"] as const;
export type SourceHost = typeof SOURCE_HOSTS[number];

/** A server the agent CLI lists, with the CLI's own health. `connector`: a claude.ai connector (its sign-in is on claude.ai). */
export type FoundServer = { name: string; host: "claude" | "codex"; state: "connected" | "sign-in" | "failed" | "pending"; connector: boolean };

const CONNECTOR = /^claude\.ai /;

/**
 * `claude mcp list`: one line per server, "<name>: <command or url> - <mark> <status>". The status words decide the
 * state; a line that isn't one (the "Checking MCP server health…" banner) is skipped.
 */
export function parseClaudeMcpList(text: string): FoundServer[] {
  const out: FoundServer[] = [];
  for (const line of text.split("\n")) {
    const m = /^(.{1,200}?): .* - (?:\S+\s+)?(Connected|Needs authentication|Failed to connect|Pending approval|Not checked|[A-Z][\w ]{2,40})\s*$/.exec(line.trim());
    if (!m) continue;
    const status = m[2];
    const state = /^Connected$/.test(status) ? "connected" : /auth/i.test(status) ? "sign-in" : /pending|not checked/i.test(status) ? "pending" : "failed";
    out.push({ name: m[1].trim(), host: "claude", state, connector: CONNECTOR.test(m[1].trim()) });
  }
  return out;
}

/** `codex mcp list --json`: enabled servers; Codex doesn't health-check them, so a server with no login yet needs a sign-in. */
export function parseCodexMcpList(text: string): FoundServer[] {
  let list: unknown;
  try { list = JSON.parse(text.slice(Math.max(0, text.indexOf("[")))); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.flatMap(s => {
    const o = s as { name?: unknown; enabled?: unknown; auth_status?: unknown } | null;
    if (!o || typeof o.name !== "string" || !o.name.trim() || o.enabled === false) return [];
    return [{ name: o.name.trim(), host: "codex" as const, state: o.auth_status === "not_logged_in" ? "sign-in" as const : "connected" as const, connector: false }];
  });
}

/** Both CLIs' servers, Claude Code's first: a name both list is Claude Code's (it is the one that can read). */
export function mergeFound(claude: readonly FoundServer[], codex: readonly FoundServer[]): FoundServer[] {
  const names = new Set(claude.map(s => s.name));
  return [...claude, ...codex.filter(s => !names.has(s.name))];
}

/** The prefix Claude Code gives a server's tools: `mcp__<name, other characters as _>__`. */
export const toolPrefix = (server: string) => `mcp__${server.replace(/[^A-Za-z0-9_-]/g, "_")}__`;

/**
 * A tool name that changes something (sources-are-read-only, sources-need-no-proxy): never matched, listed or granted,
 * even when a recipe would name it. Word by word, so `list_comments` reads and `add_comment` doesn't.
 */
export const WRITE_SHAPE = /(?:^|[_\-.])(?:create|update|delete|remove|send|post|add|set|schedule|respond|upload|complete|archive|move|edit|write|publish|share|unshare|invite|cancel|mark|merge|submit|save|restore|duplicate|trash|copy|insert|append|batch|clear|resolve|retire|transfer|approve|close|reopen|assign|react|draft|reply|forward|run|execute|start|stop|kill|deploy|grant|revoke|rename|pin|unpin|enable|disable|apply|push|commit|invoke|trigger|import|export|sync|follow|unfollow|subscribe|unsubscribe|connect|disconnect|login|logout|authenticate)(?:$|[_\-.])/i;
export const isWriteShaped = (name: string) => WRITE_SHAPE.test(name) || WRITE_SHAPE.test(name.replace(/([a-z])([A-Z])/g, "$1_$2"));

// ---------- the listing turn ----------

/** The listing turn's system prompt: it reports what it sees and nothing else. */
export const LISTING_SYSTEM = "You list tools exactly as your tool list describes them. Reply with the JSON object only: no prose, no code fence.";

/** One listing turn's prompt: load each server's tools with ToolSearch (by exact name), then describe them as JSON. */
export function listingPrompt(servers: readonly string[]): string {
  return [
    `Tool name prefixes: ${servers.map(toolPrefix).join(", ")}`,
    "Your deferred tools list names every tool. For each prefix above, take every deferred tool whose name starts with it and load them with one ToolSearch call per prefix: query \"select:<name1>,<name2>,...\", max_results 100.",
    "Then reply with only this JSON object, one entry per tool you loaded:",
    "{\"tools\":[{\"name\":\"<full tool name>\",\"description\":\"<its description, at most 160 characters>\",\"inputs\":[{\"name\":\"<input>\",\"type\":\"<its JSON type, or null>\",\"required\":true}]}]}",
  ].join("\n");
}

/** A listing turn's reply: tools per turn (LIST_BATCH servers) and inputs per tool. Not a workspace's size: an MCP server's own. */
export const LISTED_TOOLS_MAX = 600;
export const LISTED_INPUTS_MAX = 80;
export const listingReplySchema = z.object({
  tools: z.array(z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).catch(""),
    inputs: z.array(z.object({ name: z.string().min(1).max(100), type: z.string().nullable().catch(null), required: z.boolean().catch(false) })).max(LISTED_INPUTS_MAX).catch([]),
  })).max(LISTED_TOOLS_MAX),
});
export type ListingReply = z.infer<typeof listingReplySchema>;

/**
 * The listing turn's tools as ReadTools: only names ToolSearch itself loaded (from the event stream, so the model can't
 * invent one), each mapped to its server by prefix, and never one with a write shape.
 */
export function listedTools(reply: ListingReply, loaded: ReadonlySet<string>, servers: readonly string[]): ReadTool[] {
  const prefixes = servers.map(s => [s, toolPrefix(s)] as const).sort((a, b) => b[1].length - a[1].length);
  const seen = new Set<string>(); const out: ReadTool[] = [];
  for (const t of reply.tools) {
    if (!loaded.has(t.name) || seen.has(t.name)) continue;
    const hit = prefixes.find(([, p]) => t.name.startsWith(p));
    if (!hit) continue;
    const name = t.name.slice(hit[1].length);
    if (!name || isWriteShaped(name)) continue;
    seen.add(t.name);
    out.push({ server: hit[0], name, description: t.description.slice(0, 200), props: t.inputs.map(i => i.name), required: t.inputs.filter(i => i.required).map(i => i.name),
      params: Object.fromEntries(t.inputs.map(i => [i.name, { type: i.type, description: "" }])) });
  }
  return out;
}

// ---------- the read turn ----------

export const READ_SYSTEM = "You make the tool calls you are asked to make, exactly as written, then reply with the word done. You never call any other tool.";

/** One read turn's prompt: load the tools, then each call once, in order, with exactly these arguments. */
export function readPrompt(calls: readonly { name: string; args: Record<string, unknown> }[]): string {
  const names = [...new Set(calls.map(c => c.name))];
  return [
    `Load these tools with one ToolSearch call: query "select:${names.join(",")}".`,
    "Then make each call below once, in this order, with exactly these arguments. Don't call anything else. Then reply done.",
    ...calls.map((c, i) => `${i + 1}. ${c.name} ${JSON.stringify(c.args)}`),
  ].join("\n");
}

/** What a reader turn's event stream holds: the tools ToolSearch loaded and each tool call's input and result. */
export type StreamCall = { id: string; name: string; input: unknown; ok: boolean | null; text: string | null };
export type ReaderStream = { loaded: string[]; calls: StreamCall[]; reply: string | null; costUsd: number | null; inputTokens: number | null; cachedInputTokens: number | null; outputTokens: number | null; denials: unknown; error: string | null };

/** A tool result's text: the CLI's `tool_use_result` (the whole result, even one the model only saw a pointer to). */
function resultText(v: unknown): string | null {
  if (typeof v === "string") return v;
  const blocks = Array.isArray(v) ? v : v && typeof v === "object" && Array.isArray((v as { content?: unknown }).content) ? (v as { content: unknown[] }).content : null;
  if (!blocks) return null;
  return blocks.map(b => b && typeof b === "object" && (b as { type?: unknown }).type === "text" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : "").filter(Boolean).join("\n");
}

/**
 * `claude -p --output-format stream-json --verbose`: each assistant `tool_use` (its id, name, input), each user
 * `tool_result` with the event's `tool_use_result` (the full result), ToolSearch's `matches`, and the final `result`.
 */
export function parseReaderStream(stdout: string): ReaderStream {
  const out: ReaderStream = { loaded: [], calls: [], reply: null, costUsd: null, inputTokens: null, cachedInputTokens: null, outputTokens: null, denials: null, error: null };
  const byId = new Map<string, StreamCall>();
  for (const line of stdout.split("\n")) {
    let e: Record<string, unknown>;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    const content = (e.message as { content?: unknown } | undefined)?.content;
    if (e.type === "assistant" && Array.isArray(content)) {
      for (const b of content) if (b?.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string") {
        const call: StreamCall = { id: b.id, name: b.name, input: b.input ?? {}, ok: null, text: null };
        byId.set(b.id, call); out.calls.push(call);
      }
    } else if (e.type === "user" && Array.isArray(content)) {
      for (const b of content) {
        if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue;
        const call = byId.get(b.tool_use_id); if (!call) continue;
        const full = e.tool_use_result;
        const matches = full && typeof full === "object" && Array.isArray((full as { matches?: unknown }).matches) ? (full as { matches: unknown[] }).matches : null;
        if (matches) out.loaded.push(...matches.filter((m): m is string => typeof m === "string"));
        call.ok = b.is_error !== true;
        call.text = (call.ok ? resultText(full) : null) ?? resultText(b.content) ?? "";
      }
    } else if (e.type === "result") {
      out.reply = typeof e.result === "string" ? e.result : null;
      if (e.is_error === true) out.error = typeof e.subtype === "string" ? e.subtype : "error";
      out.costUsd = typeof e.total_cost_usd === "number" ? e.total_cost_usd : null;
      const u = e.usage as { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number } | undefined;
      if (u) { out.inputTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0); out.cachedInputTokens = u.cache_read_input_tokens ?? 0; out.outputTokens = u.output_tokens ?? null; }
      out.denials = e.permission_denials;
    }
  }
  return out;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = (v: unknown): unknown => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)])) : v;

/**
 * Each planned call's result: the stream call of the same tool with exactly the planned arguments (a call the model
 * changed is not the planned one, so its result is never used). Unmatched: the reader didn't make it.
 */
export function plannedResults(stream: Pick<ReaderStream, "calls">, planned: readonly { name: string; args: Record<string, unknown> }[]): ({ ok: true; text: string } | { ok: false; error: string })[] {
  const used = new Set<StreamCall>();
  return planned.map(p => {
    const hit = stream.calls.find(c => !used.has(c) && c.name === p.name && c.ok !== null && same(c.input, p.args));
    if (!hit) return { ok: false as const, error: "The reader didn't make this call." };
    used.add(hit);
    return hit.ok ? { ok: true as const, text: hit.text ?? "" } : { ok: false as const, error: (hit.text ?? "The tool failed.").split("\n")[0].slice(0, 200) };
  });
}
