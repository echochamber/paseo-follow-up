import { z } from "zod";

/**
 * The reply box's `/` list (docs/client.md#slash-commands): the agent's own slash commands and skills, as its provider
 * reports them through Paseo (`list_commands`). Pure logic shared by the worker's cache and the client's list.
 */
export const agentCommandSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).catch(""),
  argumentHint: z.string().max(400).catch(""),
  kind: z.enum(["command", "skill"]).optional().catch(undefined),
});
export type AgentCommand = z.infer<typeof agentCommandSchema>;

/**
 * Where a list came from. `live`: asked the loaded agent just now. `saved`: the last list the agent gave while it was
 * loaded (it isn't loaded now, or asking failed). `none`: never asked it while loaded; listing would load it, which
 * Follow-up never does (invariant 1).
 */
export const COMMAND_SOURCES = ["live", "saved", "none"] as const;
export type CommandSource = typeof COMMAND_SOURCES[number];

/** Most commands a list keeps; a provider with more is trimmed (a skill-heavy setup lists a few hundred). */
export const MAX_COMMANDS = 500;

/** A provider's list, cleaned: valid entries, no leading slash, one entry per name (the first wins), capped. */
export function cleanCommands(raw: unknown): AgentCommand[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AgentCommand[] = [];
  for (const item of raw) {
    const parsed = agentCommandSchema.safeParse(item);
    if (!parsed.success) continue;
    const name = parsed.data.name.replace(/^\/+/, "").trim();
    if (!name || /\s/.test(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({ ...parsed.data, name });
    if (out.length >= MAX_COMMANDS) break;
  }
  return out;
}

/**
 * The query when the box holds a command being typed: `/` first, then the name so far (no space, slash or quote), the
 * way Paseo's composer reads a command at the start. Null otherwise: a space after the name closes the list.
 */
export function slashQuery(text: string): string | null {
  const m = /^\/([^\s/"']*)$/.exec(text);
  return m ? m[1] : null;
}

/** How well a name matches: 0 a prefix, 1 a prefix of a later word (`-`, `_`, `:` or `.`), 2 anywhere; null none. */
function rank(name: string, query: string): number | null {
  const n = name.toLowerCase();
  if (n.startsWith(query)) return 0;
  if (n.split(/[-_:.]/).slice(1).some(part => part.startsWith(query))) return 1;
  return n.includes(query) ? 2 : null;
}

/**
 * The commands that match, best first. An empty query lists them all in the provider's order; otherwise by match
 * kind, then the shorter name, then alphabetically. Names only, like Paseo's composer.
 */
export function filterCommands(commands: readonly AgentCommand[], query: string): AgentCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  const scored: { c: AgentCommand; r: number }[] = [];
  for (const c of commands) {
    const r = rank(c.name, q);
    if (r !== null) scored.push({ c, r });
  }
  return scored.sort((a, b) => a.r - b.r || a.c.name.length - b.c.name.length || a.c.name.localeCompare(b.c.name)).map(s => s.c);
}

/** The box's words after picking `name`: the command and a space, ready for its arguments. */
export function pickCommand(name: string): string {
  return `/${name} `;
}

/**
 * The next highlighted row for an arrow key, wrapping. The list sits above the box with the best match nearest it, so
 * Up moves away from the box (to a worse match) and Down back toward it.
 */
export function nextIndex(current: number, count: number, key: "ArrowUp" | "ArrowDown"): number {
  if (count <= 0) return 0;
  const step = key === "ArrowUp" ? 1 : -1;
  return ((current + step) % count + count) % count;
}

/** What a key does while the list is open; null leaves it to the box. */
export type ListKey = { kind: "move"; key: "ArrowUp" | "ArrowDown" } | { kind: "pick" } | { kind: "close" };
export function listKey(e: { key: string; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; isComposing?: boolean }, hasOptions: boolean): ListKey | null {
  if (e.isComposing) return null;
  if (e.key === "Escape") return { kind: "close" };
  if (!hasOptions || e.altKey || e.metaKey || e.ctrlKey) return null;
  if (e.key === "ArrowUp" || e.key === "ArrowDown") return { kind: "move", key: e.key };
  if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) return { kind: "pick" };
  return null;
}
