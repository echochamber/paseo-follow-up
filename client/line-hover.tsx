import { useEffect, useReducer, useRef } from "react";
import { Platform } from "react-native";
import type { Theme } from "./kit";
import { floating, isLight } from "./theme";
import { PEEK_CLOSED, peekStep, peekWait } from "../shared/peek";
import { isCut, LINE_CARD, lineCardPlace } from "../shared/line-hover";

/**
 * A cut ask line shows itself whole (`a-cut-ask-line-shows-itself-whole`, shared/line-hover.ts). One card for every
 * Needs-you ask line cut to one row (the sidebar view, Home's rows without a peek of their own, the workspace view's
 * index in the tab and the side panel): a rest of OPEN_MS on the row, or keyboard focus on it, opens a card beside the
 * row with the whole line, wrapped; it stays while the pointer crosses onto it (its text can be selected) and leaves on
 * mouse-out (CLOSE_MS grace), Esc, a click elsewhere or a scroll that moves the row. Only when the line is actually cut,
 * desktop web only (phones tap the row, which already opens the question). Timing is the agent peek's machine
 * (`peekStep`). The card is plain DOM on document.body (`buildCard`, why there), so nothing in the sidebar clips or
 * covers it (the harness hit-tests it). Screen readers already hear the whole line in the row's label, so the card is
 * hidden from them.
 */
type Node = {
  getBoundingClientRect?(): { left: number; top: number; width: number; height: number };
  scrollWidth?: number; clientWidth?: number; scrollHeight?: number; clientHeight?: number;
  contains?(n: unknown): boolean; style?: Record<string, string>;
  addEventListener?(t: string, f: (e: unknown) => void, o?: boolean): void; removeEventListener?(t: string, f: (e: unknown) => void, o?: boolean): void;
};
type Doc = { addEventListener(t: string, f: (e: { key?: string; target?: unknown }) => void, o?: boolean): void; removeEventListener(t: string, f: (e: { key?: string; target?: unknown }) => void, o?: boolean): void };
const clock = () => (globalThis as { performance?: { now(): number } }).performance?.now() ?? Date.now();
const ID = "line";
/** One card at a time app-wide: opening one closes the one before. */
let closeOpen: (() => void) | null = null;

/** The text element itself, or a box whose first element is the text (a wrapper around RichText). */
export function lineIsCut(node: unknown): boolean {
  const cut = (n: Node | null | undefined) => !!n && typeof n.scrollWidth === "number" && isCut({ scrollWidth: n.scrollWidth, clientWidth: n.clientWidth ?? 0, scrollHeight: n.scrollHeight ?? 0, clientHeight: n.clientHeight ?? 0 });
  const n = node as (Node & { firstElementChild?: Node | null }) | null;
  return cut(n) || cut(n?.firstElementChild);
}

export function useLineHover({ on, row, text, beside, skip, word, line, note, recommended = false, color, theme, onOpen }: {
  /** Off on touch, and where the row already peeks something on hover (Home's question card or agent turn). */
  on: boolean;
  /** The hovered element (where the pointer and focus are read) and the cut text's element (what is measured). */
  row: { current: unknown }; text: { current: unknown };
  /** The element the card sits beside (default `row`): a chip's card sits beside its whole row, like the line's. */
  beside?: { current: unknown };
  /** A selector inside `row` that doesn't count as the row (its chips have their own card). */
  skip?: string;
  /** The row's word ("Question Q1") or the option's letter, in its tone, then the whole line or label. */
  word?: string | null; line: string;
  /** Under the line, muted: an option's consequence. */
  note?: string | null; recommended?: boolean; color: string; theme: Theme;
  /** Called as the card opens (a chip's card closes its row's peek, which would sit in the same place). */
  onOpen?: () => void;
}): void {
  const web = Platform.OS === "web";
  const [state, dispatch] = useReducer(peekStep, PEEK_CLOSED);
  const card = useRef<El | null>(null);
  const onOpenRef = useRef(onOpen); onOpenRef.current = onOpen;
  const enabled = web && on && !!line;
  // The row's pointer and focus. Only a cut line arms the card; one measured fine never opens anything. Over a `skip`
  // element (a chip, which has its own card) the row doesn't count: it disarms, and arms again once the pointer is back.
  const armed = useRef(false); armed.current = !!state.open || !!state.pending;
  useEffect(() => {
    if (!enabled) return;
    const n = row.current as Node | null;
    if (!n?.addEventListener) return;
    const skipped = (t: unknown) => !!skip && !!(t as { closest?(q: string): unknown } | null)?.closest?.(skip);
    const over = (e: unknown) => {
      const away = skipped((e as { target?: unknown }).target);
      if (away) { if (armed.current) dispatch({ type: "leave", t: clock() }); return; }
      if (!armed.current && lineIsCut(text.current)) dispatch({ type: "enter", id: ID, t: clock() });
    };
    const leave = () => dispatch({ type: "leave", t: clock() });
    const focus = (e: unknown) => { if ((e as { target?: unknown }).target === n && lineIsCut(text.current)) dispatch({ type: "focus", id: ID, t: clock() }); };
    const blur = (e: unknown) => { const to = (e as { relatedTarget?: unknown }).relatedTarget; if (!card.current?.contains(to)) dispatch({ type: "blur", t: clock() }); };
    n.addEventListener("mouseover", over); n.addEventListener("mouseleave", leave); n.addEventListener("focusin", focus); n.addEventListener("focusout", blur);
    return () => { n.removeEventListener?.("mouseover", over); n.removeEventListener?.("mouseleave", leave); n.removeEventListener?.("focusin", focus); n.removeEventListener?.("focusout", blur); };
  }, [enabled, row, text, skip]);
  useEffect(() => { if (!enabled) dispatch({ type: "close" }); }, [enabled]);
  // One timer: the pending open or the grace close (peekWait waits again when a browser fires a little early).
  useEffect(() => {
    const first = peekWait(state, clock());
    if (first === null) return;
    let id: ReturnType<typeof setTimeout>;
    const fire = () => { const now = clock(); const wait = peekWait(state, now); if (wait === null) return; if (wait > 0) { id = setTimeout(fire, wait); return; } dispatch({ type: "tick", t: now }); };
    id = setTimeout(fire, first);
    return () => clearTimeout(id);
  }, [state]);
  const open = state.open === ID && enabled;
  const c = theme.colors;
  // Opening: close any other card, build this one on document.body, place it beside its row, and take it down on close.
  useEffect(() => {
    if (!open) return;
    const close = () => dispatch({ type: "close" });
    closeOpen?.(); closeOpen = close; onOpenRef.current?.();
    const g = globalThis as unknown as { document?: Dom; innerWidth?: number; innerHeight?: number; getComputedStyle?(n: unknown): { fontFamily: string } };
    const doc = g.document;
    const own = (row.current as Node | null)?.getBoundingClientRect?.();
    const by = beside ? (beside.current as Node | null)?.getBoundingClientRect?.() : own;
    if (!doc || !own || !by || !g.innerWidth || !g.innerHeight) { close(); return; }
    const el = buildCard(doc, { word, line, note, recommended, color, colors: c, font: g.getComputedStyle?.(row.current)?.fontFamily ?? "" });
    doc.body.appendChild(el);
    const at = lineCardPlace({ x: by.left, y: own.top, width: by.width, height: own.height }, { width: LINE_CARD.width, height: el.offsetHeight }, { x: 0, y: 0, width: g.innerWidth, height: g.innerHeight });
    // A short line gets a card its own size (up to the reading width); a card placed left of its row keeps its right edge there.
    const w = Math.min(at.width, el.offsetWidth);
    Object.assign(el.style, { left: `${at.side === "left" ? at.left + at.width - w : at.left}px`, top: `${at.top}px`, width: `${w}px`, maxHeight: `${at.maxHeight}px`, visibility: "visible" });
    // A long line fades out at the card's cap instead of ending mid-word on a hard edge.
    if (el.scrollHeight > at.maxHeight + 1) { const fade = "linear-gradient(to bottom, #000 calc(100% - 36px), transparent)"; el.style.maskImage = fade; el.style.webkitMaskImage = fade; }
    card.current = el;
    const enter = () => dispatch({ type: "peekEnter", t: clock() });
    const leave = () => dispatch({ type: "peekLeave", t: clock() });
    el.addEventListener("mouseenter", enter); el.addEventListener("mouseleave", leave);
    return () => { el.removeEventListener("mouseenter", enter); el.removeEventListener("mouseleave", leave); el.remove(); if (card.current === el) card.current = null; if (closeOpen === close) closeOpen = null; };
  }, [open, row, beside, word, line, note, recommended, color, c]);
  // Esc, a press elsewhere, or a scroll that moves the row closes it.
  useEffect(() => {
    if (!open) return;
    const doc = (globalThis as { document?: Doc }).document;
    if (!doc) return;
    const inCard = (t: unknown) => !!card.current?.contains(t);
    const at = (row.current as Node | null)?.getBoundingClientRect?.()?.top ?? null;
    const key = (e: { key?: string }) => { if (e.key === "Escape") dispatch({ type: "close" }); };
    const down = (e: { target?: unknown }) => { if (!inCard(e.target)) dispatch({ type: "close" }); };
    const scroll = (e: { target?: unknown }) => { if (inCard(e.target)) return; const top = (row.current as Node | null)?.getBoundingClientRect?.()?.top ?? null; if (at === null || top === null || Math.abs(top - at) > 4) dispatch({ type: "close" }); };
    doc.addEventListener("keydown", key, true); doc.addEventListener("pointerdown", down, true); doc.addEventListener("scroll", scroll, true);
    return () => { doc.removeEventListener("keydown", key, true); doc.removeEventListener("pointerdown", down, true); doc.removeEventListener("scroll", scroll, true); };
  }, [open, row]);
}

type El = { style: Record<string, string>; textContent: string | null; offsetHeight: number; offsetWidth: number; scrollHeight: number; appendChild(n: unknown): void; setAttribute(k: string, v: string): void; remove(): void; contains(n: unknown): boolean;
  addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void; innerHTML: string };
type Dom = { body: El; createElement(tag: string): El };
/** Lucide's thumbs-up, the card's Recommended mark (the chip's own glyph). Static markup, no outside text. */
const THUMB = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2h0a3.13 3.13 0 0 1 3 3.88Z"/></svg>';

/**
 * The card itself, as plain DOM on document.body: React Native Web has no non-modal portal, its Modal traps focus (a
 * rest on a row would steal the caret), and `position: fixed` inside the sidebar is caught by Paseo's transformed
 * container, which offsets and clips it. Words go in as text, never markup; colours are the host's theme tokens.
 */
function buildCard(doc: Dom, o: { word?: string | null; line: string; note?: string | null; recommended: boolean; color: string; colors: Theme["colors"]; font: string }): El {
  const c = o.colors;
  const el = doc.createElement("div");
  el.setAttribute("data-follow-line-card", "");
  el.setAttribute("aria-hidden", "true");
  Object.assign(el.style, { position: "fixed", left: "0px", top: "0px", width: "max-content", maxWidth: `${LINE_CARD.width}px`, zIndex: "2147483000", visibility: "hidden", boxSizing: "border-box", overflow: "hidden",
    borderRadius: "10px", padding: "9px 12px", background: isLight(c) ? c.surface0 : c.surface1, boxShadow: String((floating(c) as { boxShadow?: string }).boxShadow ?? ""),
    color: c.foreground, fontFamily: o.font, fontSize: "13px", lineHeight: "19px", userSelect: "text", cursor: "auto", overflowWrap: "anywhere", whiteSpace: "pre-wrap", textAlign: "left" });
  const main = doc.createElement("div");
  if (o.word) { const w = doc.createElement("span"); w.textContent = o.word; Object.assign(w.style, { color: o.color, fontWeight: "600" }); main.appendChild(w); const dot = doc.createElement("span"); dot.textContent = " · "; main.appendChild(dot); }
  const words = doc.createElement("span"); words.textContent = o.line; main.appendChild(words);
  el.appendChild(main);
  if (o.recommended) {
    const r = doc.createElement("div");
    Object.assign(r.style, { display: "flex", alignItems: "center", gap: "5px", marginTop: "4px", color: c.foregroundMuted, fontSize: "12px", lineHeight: "17px" });
    const icon = doc.createElement("span"); icon.innerHTML = THUMB; Object.assign(icon.style, { display: "inline-flex" });
    const t = doc.createElement("span"); t.textContent = "Recommended";
    r.appendChild(icon); r.appendChild(t); el.appendChild(r);
  }
  if (o.note) { const n = doc.createElement("div"); n.textContent = o.note; Object.assign(n.style, { marginTop: "4px", color: c.foregroundMuted, fontSize: "12px", lineHeight: "17px" }); el.appendChild(n); }
  return el;
}
