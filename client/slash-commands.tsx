import { useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Platform, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { agentCommandsRpc } from "../shared/contracts";
import { activeSlash, arrowOnScreen, filterCommands, listPlacement, listKey, nextIndex, offeredCommands, pickCommand, type AgentCommand, type CommandSource } from "../shared/agent-commands";
import { ScrollView } from "./keyboard";
import { Pressable, Text } from "./text";
import { type Theme } from "./kit";
import { floating, isLight, withAlpha } from "./theme";
import { Spinner } from "./motion";
import { LetListOut } from "./float-over";

/**
 * The reply box's `/` list (docs/client.md#slash-commands), like Paseo's composer: a `/` word at the caret (the start
 * of the box, or after a space or newline anywhere in it) lists the agent's slash commands and skills (mid-message,
 * skills only) and filters as you type; ↑/↓ move, Enter or Tab pick, Esc closes. Picking replaces that word with
 * `/name`, and Send sends the words as they are, as Paseo's composer does.
 *
 * Its own hook and component, wired into `ReplyBox` in one spot: the hook takes the field's ref and handles its keys
 * itself (a keydown listener on the field's own element, so nothing above the field sees an Enter the list took).
 */

type Cached = { commands: AgentCommand[]; source: CommandSource; fetchedAt: number; pending?: boolean; tries?: number };
/** Per agent, for this app session: a list opens at once after its first read and refreshes behind it. */
const cache = new Map<string, Cached>();
const inFlight = new Map<string, Promise<Cached | null>>();
/** A list read within this long isn't read again when the box opens it. */
export const CLIENT_FRESH_MS = 60_000;
/** For tests. */
export function resetCommandCache() { cache.clear(); inFlight.clear(); }
export function cachedCommands(agentId: string): Cached | undefined { return cache.get(agentId); }

type Read = (input: { agentId: string; fresh?: boolean }) => Promise<{ commands: AgentCommand[]; source: CommandSource; pending?: boolean }>;
/** A pending answer is read again this often, at most PENDING_TRIES times, while the list is open. */
export const PENDING_RETRY_MS = 1_500;
export const PENDING_TRIES = 4;
/** One read per agent at a time; the answer lands in the cache. Exported for tests. */
export function loadCommands(read: Read, agentId: string, now = Date.now()): Promise<Cached | null> {
  const running = inFlight.get(agentId);
  if (running) return running;
  const p = read({ agentId }).then(r => {
    const tries = r.pending ? (cache.get(agentId)?.pending ? (cache.get(agentId)!.tries ?? 0) + 1 : 1) : 0;
    const next = { commands: r.commands, source: r.source, fetchedAt: now, pending: !!r.pending, tries };
    cache.set(agentId, next);
    return next;
  }, () => null).finally(() => inFlight.delete(agentId));
  inFlight.set(agentId, p);
  return p;
}

type DomKey = { key: string; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; isComposing?: boolean; preventDefault(): void; stopPropagation(): void };
type DomNode = { addEventListener(t: string, f: (e: DomKey) => void, capture?: boolean): void; removeEventListener(t: string, f: (e: DomKey) => void, capture?: boolean): void; focus?(): void;
  selectionStart?: number | null; value?: string; setSelectionRange?(a: number, b: number): void };

type Rect = { top: number; bottom: number };
type El = { getBoundingClientRect(): Rect; parentElement: El | null; hasAttribute?(name: string): boolean };
type Win = { getComputedStyle?(el: El): { overflow: string; overflowY: string }; visualViewport?: { offsetTop: number; height: number } | null; innerHeight?: number };
/** Between the list and the box, and between the list and the edge it stops at. */
export const LIST_GAP = 8;
/** The agent card: it lets an open list out past its edges (below the box), but the list never rises past its top. */
const CARD = "data-follow-agent-card";
const clips = (el: El, win: Win) => {
  const s = win.getComputedStyle?.(el);
  return !!s && /hidden|auto|scroll|clip/.test(`${s.overflow} ${s.overflowY}`);
};
/**
 * The room above the box on the web: from its top edge up to the nearest edge that would clip a list floating over it,
 * the lowest top of every clipping ancestor (the agent card, a scroll view, a pane) and of the visible viewport (a phone
 * keyboard can scroll the page under it), less a gap on each side of the list.
 */
export function roomAbove(node: El, win: Win): number {
  const top = node.getBoundingClientRect().top;
  let edge = win.visualViewport?.offsetTop ?? 0;
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (el.hasAttribute?.(CARD) || clips(el, win)) edge = Math.max(edge, el.getBoundingClientRect().top);
  }
  // A gap below the list (above the box) and one above it, so its top edge and corners never meet the clipping edge.
  return top - edge - 2 * LIST_GAP;
}
/**
 * The room below the box on the web: down to the highest bottom of every clipping ancestor except the agent card (it
 * lets the open list out, over the cards after it) and of the visible viewport (a phone keyboard's top), less the gaps.
 */
export function roomBelow(node: El, win: Win): number {
  const bottom = node.getBoundingClientRect().bottom;
  const vv = win.visualViewport;
  let edge = vv ? vv.offsetTop + vv.height : win.innerHeight ?? Infinity;
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (!el.hasAttribute?.(CARD) && clips(el, win)) edge = Math.min(edge, el.getBoundingClientRect().bottom);
  }
  return edge - bottom - 2 * LIST_GAP;
}

export type SlashModel = {
  open: boolean;
  options: AgentCommand[];
  selected: number;
  /** Shown in place of rows: still reading, or why there's nothing. */
  status: string | null;
  pick(command: AgentCommand): void;
  hover(index: number): void;
  /** Where the list is drawn (set by SlashCommandList as it places itself), so ↑/↓ move the way the rows look. */
  side: { current: "above" | "below" };
  /** For the field's onSelectionChange (native): where the caret is, so the list follows the `/` word at it. */
  onSelectionChange(e: { nativeEvent: { selection: { start: number; end: number } } }): void;
};

/**
 * The list's state for the box holding `text`. `agentId` null (the Overseer's box, no agent) never opens. Reading
 * happens when the list first opens for an agent; later opens show the cached list at once and refresh it once a minute.
 */
export function useSlashCommands({ agentId, text, setText, inputRef }: { agentId: string | null; text: string; setText: (next: string) => void; inputRef: RefObject<unknown> }): SlashModel {
  const rpc = useRpc(agentCommandsRpc) as unknown as Read;
  const readRef = useRef(rpc); readRef.current = rpc;
  // The caret, with the text it was read for: a caret read for other words isn't trusted, the end is used instead.
  const [caret, setCaret] = useState<{ at: number; text: string } | null>(null);
  const textRef = useRef(text); textRef.current = text;
  const at = caret && caret.text === text ? caret.at : text.length;
  // The `/` word at the caret, anywhere in the message (Paseo's composer's rule, shared/agent-commands.ts).
  const range = agentId ? activeSlash(text, at) : null;
  const query = range?.query ?? null;
  const position = range?.position ?? "start";
  const [dismissed, setDismissed] = useState<string | null>(null);
  const open = range !== null && dismissed !== text;
  const [, setVersion] = useState(0);
  const [reading, setReading] = useState(false);
  useEffect(() => { if (dismissed !== null && dismissed !== text) setDismissed(null); }, [text, dismissed]);
  useEffect(() => {
    if (!open || !agentId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => void loadCommands(input => readRef.current(input), agentId).then(got => {
      if (!live) return;
      setReading(false); setVersion(v => v + 1);
      // Paseo hadn't answered within the worker's reply budget: its answer lands in the worker's saved list shortly.
      if (got?.pending && (got.tries ?? 0) < PENDING_TRIES) timer = setTimeout(load, PENDING_RETRY_MS);
    });
    const have = cache.get(agentId);
    if (have && !have.pending && Date.now() - have.fetchedAt < CLIENT_FRESH_MS) return;
    if (!have) setReading(true);
    load();
    return () => { live = false; clearTimeout(timer); };
  }, [open, agentId]);
  const have = agentId ? cache.get(agentId) : undefined;
  const options = useMemo(() => open && have ? filterCommands(offeredCommands(have.commands, position), query ?? "") : [], [open, have, query, position]);
  const [selected, setSelected] = useState(0);
  useEffect(() => setSelected(0), [query, open]);
  const index = Math.min(selected, Math.max(0, options.length - 1));
  const status = !open ? null
    : !have || (have.pending && !have.commands.length && (have.tries ?? 0) < PENDING_TRIES) ? (reading || have ? "Reading the agent's commands" : "Couldn't read the agent's commands")
    : have.source === "none" ? "Commands show once this agent is running. Send it a message or open its chat."
    : !options.length ? (position === "inline"
      ? (offeredCommands(have.commands, "inline").length ? `No skill matches /${query}` : "This agent has no skills to use mid-message")
      : (have.commands.length ? `No command matches /${query}` : "This agent has no commands"))
    : null;
  const place = useRef<{ text: string; caret: number } | null>(null);
  // Picking replaces only the `/` word at the caret and keeps the rest of the message; the caret lands after it.
  const pick = useCallback((command: AgentCommand) => {
    if (!range) return;
    const next = pickCommand(text, range, command.name);
    setText(next.text);
    setCaret({ at: next.caret, text: next.text });
    place.current = next;
    (inputRef.current as DomNode | null)?.focus?.();
  }, [setText, inputRef, range, text]);
  // After a pick, the field's caret goes after the command once the new words are in it (an effect, no timer).
  useEffect(() => {
    const want = place.current;
    const node = inputRef.current as DomNode | null;
    if (!want || want.text !== text) return;
    place.current = null;
    if (Platform.OS === "web" && node?.value === text) node.setSelectionRange?.(want.caret, want.caret);
  }, [text, inputRef]);
  const side = useRef<"above" | "below">("above");
  const latest = useRef({ open, options, index, pick, text });
  latest.current = { open, options, index, pick, text };
  useEffect(() => {
    const node = inputRef.current as DomNode | null;
    if (Platform.OS !== "web" || !node?.addEventListener) return;
    const onKey = (e: DomKey) => {
      const s = latest.current;
      if (!s.open) return;
      const k = listKey(e, s.options.length > 0);
      if (!k) return;
      e.preventDefault(); e.stopPropagation();
      if (k.kind === "close") setDismissed(s.text);
      else if (k.kind === "move") setSelected(nextIndex(s.index, s.options.length, arrowOnScreen(k.key, side.current)));
      else { const c = s.options[s.index]; if (c) s.pick(c); }
    };
    node.addEventListener("keydown", onKey);
    return () => node.removeEventListener("keydown", onKey);
  }, [inputRef]);
  // A row the pointer rests on only because the list opened under it isn't a choice: hover
  // counts once the pointer has really moved since the list opened.
  const moved = useRef(false);
  useEffect(() => {
    moved.current = false;
    const doc = (globalThis as { document?: { addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void } }).document;
    if (!open || Platform.OS !== "web" || !doc) return;
    const onMove = () => { moved.current = true; };
    doc.addEventListener("pointermove", onMove);
    return () => doc.removeEventListener("pointermove", onMove);
  }, [open]);
  const hover = useCallback((i: number) => { if (moved.current || Platform.OS !== "web") setSelected(i); }, []);
  // The caret, through the field's own onSelectionChange (React's event, batched with onChange, so a keystroke is never
  // lost to a re-render between them). The words it belongs to come from the field itself where it has them.
  const onSelectionChange = useCallback((e: { nativeEvent: { selection: { start: number; end: number } } }) => {
    const node = inputRef.current as DomNode | null;
    setCaret({ at: e.nativeEvent.selection.end, text: typeof node?.value === "string" ? node.value : textRef.current });
  }, [inputRef]);
  return { open, options, selected: index, status, pick, hover, side, onSelectionChange };
}

const ROW = 36;

type Measurable = { measureInWindow?(f: (x: number, y: number, w: number, h: number) => void): void };
type Events = { addEventListener(t: string, f: () => void, capture?: boolean): void; removeEventListener(t: string, f: () => void, capture?: boolean): void };
/**
 * The room above and below the box while the list is open, kept current as the page scrolls, resizes or a phone keyboard moves
 * the viewport. Web reads the clipping edges (`roomAbove`); native measures the box in the window.
 */
type Room = { above: number; below: number };
function useRoom(anchor: RefObject<unknown> | undefined, open: boolean): Room | null {
  const [room, setRoom] = useState<Room | null>(null);
  useEffect(() => {
    if (!open || !anchor) { setRoom(null); return; }
    const win = globalThis as unknown as Win & Events & { visualViewport?: Events & { offsetTop: number }; ResizeObserver?: new (f: () => void) => { observe(n: unknown): void; disconnect(): void } };
    const save = (next: Room) => setRoom(old => old && Math.abs(old.above - next.above) < 1 && Math.abs(old.below - next.below) < 1 ? old : next);
    const measure = () => {
      const node = anchor.current as (El & Measurable) | null;
      if (!node) return;
      if (Platform.OS === "web" && typeof node.getBoundingClientRect === "function") save({ above: roomAbove(node, win), below: roomBelow(node, win) });
      // Native: above only (the keyboard sits below the box there).
      else node.measureInWindow?.((_x, y) => save({ above: y - 2 * LIST_GAP, below: 0 }));
    };
    measure();
    if (Platform.OS !== "web" || !win.addEventListener) return;
    win.addEventListener("resize", measure); win.addEventListener("scroll", measure, true);
    win.visualViewport?.addEventListener("resize", measure); win.visualViewport?.addEventListener("scroll", measure);
    const observer = win.ResizeObserver ? new win.ResizeObserver(measure) : null;
    if (anchor.current) observer?.observe(anchor.current);
    return () => { win.removeEventListener("resize", measure); win.removeEventListener("scroll", measure, true); win.visualViewport?.removeEventListener("resize", measure); win.visualViewport?.removeEventListener("scroll", measure); observer?.disconnect(); };
  }, [open, anchor]);
  return room;
}

/**
 * The list, floating over the chat by the box it belongs to (the-slash-list-floats), best match nearest the words.
 * `anchor` is the composer: the list is drawn inside it, absolutely, above its top edge (or below its bottom edge when
 * fewer than three rows fit above and below has more room, `listPlacement`), so opening it never changes the size of
 * the card or pane holding the box. Above, its height is capped to whole rows of the room up to the nearest clipping
 * edge (the agent card's top, a scroll view, the visible viewport); below, to the room down to the scroll view or the
 * viewport, the card letting it out over the cards after it. Not a portal: a modal portal would take focus from the
 * field, and the field keeps its keys.
 */
export function SlashCommandList({ model, theme, compact, anchor }: { model: SlashModel; theme: Theme; compact: boolean; anchor?: RefObject<unknown> }) {
  const c = theme.colors;
  const room = useRoom(anchor, model.open);
  const rowHeight = compact ? 44 : ROW;
  const place = listPlacement({ rows: model.status ? 1 : model.options.length, rowHeight, above: room?.above ?? null, below: room?.below ?? null });
  const below = model.open && place.side === "below";
  model.side.current = place.side;
  // Below the box the list draws past the agent card's edge: the card lets it out while it's there.
  const letOut = useContext(LetListOut);
  useEffect(() => { letOut?.(below); }, [letOut, below]);
  useEffect(() => () => letOut?.(false), [letOut]);
  if (!model.open) return null;
  const edge = below ? { top: "100%" as const, marginTop: LIST_GAP } : { bottom: "100%" as const, marginBottom: LIST_GAP };
  const float = [{ position: "absolute" as const, left: 0, right: 0, ...edge, zIndex: 40, borderRadius: compact ? 12 : 10, backgroundColor: c.surface1, overflow: "hidden" as const }, floating(c)];
  if (model.status) return <View testID="slash-list" style={[...float, { flexDirection: "row", alignItems: "center", gap: 8, minHeight: rowHeight, paddingHorizontal: 12 }]}>
    {model.status.startsWith("Reading") ? <Spinner color={c.foregroundMuted} size={12} label={model.status} /> : <Text style={{ flex: 1, color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{model.status}</Text>}
  </View>;
  // Best match against the words: last above the box, first below it; the list opens scrolled to it.
  return <View testID="slash-list" style={float}><Rows model={model} theme={theme} compact={compact} rowHeight={rowHeight} viewport={place.height} below={below} /></View>;
}

/** The highlighted row: Enter picks it, so it must read at a glance; surface2 alone barely shows on a light surface1. */
const selectedFill = (c: Theme["colors"]) => isLight(c) ? withAlpha(c.foreground, 0.08) : c.surface2;

type Scroller = { scrollTo?(o: { y: number; animated: boolean }): void; scrollToEnd?(o: { animated: boolean }): void };
function Rows({ model, theme, compact, rowHeight, viewport, below }: { model: SlashModel; theme: Theme; compact: boolean; rowHeight: number; viewport: number; below: boolean }) {
  const c = theme.colors;
  const rows = below ? model.options : [...model.options].reverse();
  const scroller = useRef<Scroller | null>(null);
  // Keep the highlighted row in view: the list rests at the best match (its end above the box, its start below), and an
  // arrow past the edge scrolls.
  const offset = useRef<number | null>(null);
  const want = useRef(0);
  const reveal = (force: boolean) => {
    const top = 4 + (below ? model.selected : rows.length - 1 - model.selected) * rowHeight;
    const end = Math.max(0, rows.length * rowHeight + 8 - viewport);
    const at = offset.current ?? (below ? 0 : end);
    const y = top < at ? top - 4 : top + rowHeight > at + viewport ? top + rowHeight - viewport + 4 : at;
    const next = Math.min(end, Math.max(0, y));
    want.current = next;
    if (force || next !== offset.current) { offset.current = next; scroller.current?.scrollTo?.({ y: next, animated: false }); }
  };
  useEffect(() => reveal(false), [model.selected, rows.length, rowHeight, viewport, below]);
  return <View accessibilityRole="list" accessibilityLabel="Agent commands">
    <ScrollView ref={scroller as never} onScroll={e => { offset.current = e.nativeEvent.contentOffset.y; }} onContentSizeChange={() => { offset.current = null; reveal(true); }} scrollEventThrottle={32} style={{ maxHeight: viewport }} contentContainerStyle={{ paddingVertical: 4 }} keyboardShouldPersistTaps="always">
      {rows.map(cmd => {
        const i = model.options.indexOf(cmd);
        const active = i === model.selected;
        const skill = cmd.kind === "skill";
        return <Pressable key={cmd.name} accessibilityRole="button" accessibilityState={{ selected: active }} aria-selected={active}
          accessibilityLabel={cmd.description ? `/${cmd.name}, ${cmd.description}` : `/${cmd.name}`}
          onHoverIn={() => model.hover(i)} onPress={() => model.pick(cmd)}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: rowHeight, paddingHorizontal: 12, backgroundColor: active || pressed ? selectedFill(c) : "transparent" })}>
          <Icon name={skill ? "Sparkles" : "SquareSlash"} size={14} color={c.foregroundMuted} />
          <Text numberOfLines={1} style={{ flexShrink: 0, maxWidth: "60%", color: c.foreground, fontSize: 13 }}>/{cmd.name}</Text>
          {!compact && !!cmd.argumentHint && <Text numberOfLines={1} style={{ flexShrink: 0, maxWidth: "30%", color: c.foregroundMuted, fontSize: 12, fontFamily: Platform.OS === "web" ? "ui-monospace, monospace" : undefined }}>{cmd.argumentHint}</Text>}
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12 }}>{cmd.description}</Text>
          {skill && <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>Skill</Text>}
        </Pressable>;
      })}
    </ScrollView>
  </View>;
}
