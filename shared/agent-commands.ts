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

/** The `/` word being typed: where it starts, where it ends (the caret), the name so far, and whether it starts the text. */
export type SlashRange = { start: number; end: number; query: string; position: "start" | "inline" };
const NOT_IN_QUERY = /[/\s"']/;
/**
 * The `/` word that ends at the caret, as Paseo's composer reads it (findActiveSlashCommand): a `/` at the start of the
 * text or after whitespace (a space, a newline), then the name so far with no space, slash or quote. So a path
 * (`read /tmp/app`) or a slash inside a word (`and/or`) never opens it, and a space after the name closes it.
 */
export function activeSlash(text: string, caret = text.length): SlashRange | null {
  const end = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, end);
  for (let at = before.lastIndexOf("/"); at >= 0; at = at === 0 ? -1 : before.lastIndexOf("/", at - 1)) {
    if (at > 0 && !/\s/.test(text[at - 1])) continue;
    const query = before.slice(at + 1);
    if (NOT_IN_QUERY.test(query)) continue;
    return { start: at, end, query, position: at === 0 ? "start" : "inline" };
  }
  return null;
}
/** The name so far when the whole box is a command being typed (the start case), else null. */
export function slashQuery(text: string): string | null {
  const r = activeSlash(text);
  return r && r.position === "start" ? r.query : null;
}

/**
 * What the list offers for a `/` word: at the start of the message every command and skill; mid-message only skills,
 * as Paseo's composer does (a provider runs a command only at the start of a message).
 */
export function offeredCommands(commands: readonly AgentCommand[], position: SlashRange["position"]): AgentCommand[] {
  return position === "start" ? [...commands] : commands.filter(c => c.kind === "skill");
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

/**
 * The box after picking `name` for the `/` word `range`: only that word is replaced, the rest of the message kept. At
 * the end of the text a space follows, ready for arguments (Paseo's applySlashCommandReplacement); the caret lands
 * after the command (and its space).
 */
export function pickCommand(text: string, range: SlashRange, name: string): { text: string; caret: number } {
  const tail = range.end >= text.length;
  const word = `/${name}${tail ? " " : ""}`;
  return { text: text.slice(0, range.start) + word + text.slice(range.end), caret: range.start + word.length };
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

/** The most rows the list shows before it scrolls. */
export const MAX_ROWS = 6;
/**
 * The floating list's height (the-slash-list-floats): as tall as its rows, at most MAX_ROWS, and never taller than the
 * room between the box and the nearest edge above that clips it, so it never draws past the card. Capped, it shows
 * whole rows; at least one, so a box with almost no room still shows its best match; `room` null is not measured yet.
 */
export function listHeight({ rows, rowHeight, room }: { rows: number; rowHeight: number; room: number | null }): number {
  const want = rowHeight * Math.min(Math.max(rows, 1), MAX_ROWS) + 8;
  if (room === null || want <= room) return want;
  // Capped: whole rows only, so the edge row never shows cut in half and the list reads as one that scrolls.
  return rowHeight * Math.max(1, Math.floor((room - 8) / rowHeight)) + 8;
}

/** Fewer whole rows than this fitting above the box, with more room below, opens the list below it. */
export const MIN_ROWS_ABOVE = 3;
/**
 * Where the list opens and how tall (the-slash-list-floats): above the box, unless fewer than MIN_ROWS_ABOVE rows (or
 * the whole list, when shorter) fit there and below has more room; then below it, as a popover would. Either side is
 * capped to whole rows of its own room (`listHeight`). Unmeasured rooms open above.
 */
export function listPlacement({ rows, rowHeight, above, below }: { rows: number; rowHeight: number; above: number | null; below: number | null }): { side: "above" | "below"; height: number } {
  const need = rowHeight * Math.min(Math.max(rows, 1), MIN_ROWS_ABOVE) + 8;
  const side = above === null || below === null || above >= need || below <= above ? "above" : "below";
  return { side, height: listHeight({ rows, rowHeight, room: side === "above" ? above : below }) };
}

/**
 * An arrow key as the list reads it. Rows run best match nearest the box: above the box that's the bottom row, below it
 * the top row. `nextIndex` reads ArrowUp as "away from the box"; below the box the screen's Up is toward it, so the
 * keys swap and ↑/↓ always move the way they look.
 */
export function arrowOnScreen(key: "ArrowUp" | "ArrowDown", side: "above" | "below"): "ArrowUp" | "ArrowDown" {
  return side === "below" ? (key === "ArrowUp" ? "ArrowDown" : "ArrowUp") : key;
}
