import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pressable, Text } from "./text";
import { Button, errorText, IconButton, SubmitScope, text, focusRing, type Theme } from "./kit";
import { withAlpha, type Colors } from "./theme";
import { RichText } from "./rich-text";
import { Field } from "./field";
import { FloatingSurface } from "./floating-surface";
import { DialogFrame } from "./dialog-frame";
import { useKept } from "./kept";
import { MenuItemContent, menuItemRow } from "./menu-item";
import { BADGE_KEY, PRS_KEY } from "./prs-entry";
import { pushToast } from "./toast-store";
import { prReviewActRpc, prReviewRpc } from "../shared/contracts";
import { forgeOf } from "../shared/forge";
import { commentKey } from "../shared/prs-keys";
import {
  EVENT_LABEL, QUOTE_MAX, REVIEW_EVENTS, blockOfQuote, descriptionBlocks, fold, quoteOf, reviewRefusal, sentWords, startEvent, submitLabel,
  type Quote, type ReviewAct, type ReviewEvent, type ReviewView,
} from "../shared/pr-review";
import type { PrSubject } from "../shared/pr-subject";

/**
 * A review written on a PR's description (docs/prs.md#reviews-on-the-description, invariants 384 and 385): select text
 * (or, on a phone, long-press a paragraph) → Comment → a composer under that paragraph → a Pending card in place.
 * The pane's Approve becomes a split button whose chevron offers Request changes… and Comment…, and which reads
 * "Submit review · N" once something is written; it opens the review box (a popover; a sheet on a phone) that sends
 * everything as one GitHub review. Every write is `follow.pr-review-act`, which pr_review runs too.
 */
type Ctx = { theme: Theme; compact: boolean; openLink: (url: string) => void };
const hovered = (s: unknown) => !!(s as { hovered?: boolean }).hovered;
const focused = (s: unknown) => (s as { focused?: boolean }).focused;
export const reviewKey = (key: string) => ["follow-up", "pr-review", key] as const;

/** One PR's review: the pending comments and summary (no GitHub read), and one change at a time. */
export function useReview(s: Pick<PrSubject, "key" | "repo" | "headSha">, enabled = true) {
  const read = useRpc(prReviewRpc); const write = useRpc(prReviewActRpc);
  const queryClient = useQueryClient();
  const on = enabled && forgeOf(s.repo) === "github";
  const q = useQuery({ queryKey: reviewKey(s.key), queryFn: () => read({ key: s.key }), enabled: on, staleTime: 30_000 });
  const act = async (a: Omit<ReviewAct, "key">) => {
    const out = await write({ key: s.key, ...(s.headSha ? { head: s.headSha } : {}), ...a });
    queryClient.setQueryData(reviewKey(s.key), out.review);
    // The list's Submit review · N and Approve's refusal follow (invariant 385).
    void queryClient.invalidateQueries({ queryKey: PRS_KEY });
    // A sent review takes its PR out of Needs your review at once, and the sidebar's count with it (invariant 384).
    if (out.sent) { void queryClient.invalidateQueries({ queryKey: ["follow-up", "pr-detail", s.key] }); void queryClient.invalidateQueries({ queryKey: BADGE_KEY }); }
    return out;
  };
  return { on, review: on ? q.data : undefined, act };
}

// ---------- web: the selection, and the quotes drawn highlighted ----------

type Dom = { contains(n: unknown): boolean; getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number }; textContent: string | null;
  closest?(q: string): Dom | null; getAttribute?(k: string): string | null; querySelectorAll?(q: string): ArrayLike<Dom>; ownerDocument?: unknown };
type DomRange = { startContainer: unknown; startOffset: number; endContainer: unknown; endOffset: number; getBoundingClientRect(): { right: number; bottom: number; left: number; top: number }; cloneRange(): DomRange; setStart(n: unknown, o: number): void; setEnd(n: unknown, o: number): void; toString(): string };
type DomSelection = { isCollapsed: boolean; rangeCount: number; getRangeAt(i: number): DomRange; toString(): string; anchorNode: unknown; focusNode: unknown };
type Doc = { getSelection(): DomSelection | null; createRange(): DomRange; createTreeWalker(root: unknown, what: number): { nextNode(): { nodeValue: string | null } | null }; head: { appendChild(n: unknown): void }; createElement(t: string): { id: string; textContent: string };
  getElementById(id: string): unknown; addEventListener(t: string, f: (e: never) => void, c?: boolean): void; removeEventListener(t: string, f: (e: never) => void, c?: boolean): void; activeElement: { tagName?: string; isContentEditable?: boolean } | null };
const doc = () => Platform.OS === "web" ? (globalThis as { document?: Doc }).document ?? null : null;
const parentEl = (n: unknown): Dom | null => { const x = n as { nodeType?: number; parentElement?: Dom }; return x?.nodeType === 3 ? x.parentElement ?? null : (n as Dom) ?? null; };

type Selected = { quote: Quote; block: number; x: number; y: number };
/** Whether text is selected in a description now: the keys sheet lists C only then (PRS_KEYS `quote`). */
let quoting = false; const quoteListeners = new Set<() => void>();
const setQuoting = (v: boolean) => { if (v !== quoting) { quoting = v; for (const f of quoteListeners) f(); } };
export function useQuoting(): boolean { return useSyncExternalStore(f => { quoteListeners.add(f); return () => { quoteListeners.delete(f); }; }, () => quoting, () => false); }
/** The developer's selection inside the description, as a quote with its context and the block it ends in. */
function useSelection(root: { current: unknown }, on: boolean): [Selected | null, () => void] {
  const [sel, setSel] = useState<Selected | null>(null);
  useEffect(() => {
    const d = doc(); if (!d || !on) return;
    let hide: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      const box = root.current as Dom | null; const s = d.getSelection();
      if (!box || !s || s.isCollapsed || !s.rangeCount || !box.contains(s.anchorNode) || !box.contains(s.focusNode)) {
        // Collapsing as the Comment button is pressed must not take the button away first.
        if (hide) clearTimeout(hide); hide = setTimeout(() => setSel(null), 250); return;
      }
      if (hide) { clearTimeout(hide); hide = null; }
      const r = s.getRangeAt(0); const exact = s.toString();
      if (!exact.trim()) return;
      const all = box.textContent ?? "";
      const before = d.createRange(); before.setStart(box, 0); before.setEnd(r.startContainer, r.startOffset);
      const start = before.toString().length;
      const block = Number(parentEl(r.endContainer)?.closest?.("[data-review-block]")?.getAttribute?.("data-review-block") ?? -1);
      const outer = box.getBoundingClientRect(); const at = r.getBoundingClientRect();
      setSel({ quote: quoteOf(all, start, start + exact.length), block, x: Math.max(0, Math.min(at.right - outer.left, outer.width - 160)), y: at.bottom - outer.top + 4 });
    };
    d.addEventListener("selectionchange", read);
    return () => { d.removeEventListener("selectionchange", read); if (hide) clearTimeout(hide); };
  }, [on]);
  useEffect(() => { setQuoting(!!sel); return () => setQuoting(false); }, [!!sel]);
  return [sel, () => setSel(null)];
}

const HIGHLIGHT = "follow-up-review";
/** Draws each quote highlighted in place with the CSS Custom Highlight API: no DOM change, web only (where it exists). */
function useHighlights(root: { current: unknown }, quotes: readonly string[], c: Colors) {
  const key = quotes.join("\u0000");
  useEffect(() => {
    const d = doc(); const css = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
    const H = (globalThis as { Highlight?: new (...r: unknown[]) => unknown }).Highlight;
    if (!d || !css?.highlights || !H) return;
    if (!d.getElementById(`${HIGHLIGHT}-style`)) { const st = d.createElement("style"); st.id = `${HIGHLIGHT}-style`; d.head.appendChild(st); }
    (d.getElementById(`${HIGHLIGHT}-style`) as { textContent: string }).textContent = `::highlight(${HIGHLIGHT}) { background-color: ${withAlpha(c.statusWarning, 0.28)}; }`;
    const box = root.current; if (!box) return;
    const nodes: { node: unknown; at: number }[] = []; let all = "";
    const walk = d.createTreeWalker(box, 4); for (let n = walk.nextNode(); n; n = walk.nextNode()) { nodes.push({ node: n, at: all.length }); all += n.nodeValue ?? ""; }
    const pos = (i: number) => { let k = nodes.length - 1; while (k > 0 && nodes[k]!.at > i) k--; return { node: nodes[k]!.node, offset: i - nodes[k]!.at }; };
    const ranges = quotes.flatMap(q => {
      const i = all.indexOf(q.trim()); if (i < 0 || !nodes.length) return [];
      const r = d.createRange(); const a = pos(i); const b = pos(i + q.trim().length);
      try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); return [r]; } catch { return []; }
    });
    css.highlights.set(HIGHLIGHT, new H(...ranges));
    return () => { css.highlights?.delete(HIGHLIGHT); };
  }, [key, c.statusWarning]);
}

// ---------- the description with its comments ----------

/**
 * The description drawn a block at a time, so a comment's composer and its Pending card sit under the paragraph its
 * quote ends in. A quote no longer in the description keeps its card at the end, saying so.
 */
export function ReviewDescription({ ctx, s, body, style }: { ctx: Ctx; s: PrSubject; body: string; style: object }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const { on, review, act } = useReview(s);
  const blocks = useMemo(() => descriptionBlocks(body), [body]);
  const root = useRef<View>(null);
  const [selection, clearSelection] = useSelection(root, on && !compact);
  const [composing, setComposing] = useState<{ quote: Quote; block: number } | null>(null);
  const [offer, setOffer] = useState<number | null>(null);
  const placed = useMemo(() => (review?.comments ?? []).map((cm, i) => ({ cm, n: i + 1, block: cm.found ? blockOfQuote(blocks, cm.quote) : -1 })), [review, blocks]);
  useHighlights(root, [...placed.filter(p => p.block >= 0).map(p => p.cm.quote.exact), ...(composing ? [composing.quote.exact] : [])], c);
  const compose = (q: Selected | { quote: Quote; block: number }) => { setComposing({ quote: q.quote, block: q.block < 0 ? blocks.length - 1 : q.block }); clearSelection(); setOffer(null); };
  // C comments on the selection (invariant 384's key, PRS_KEYS), as the button does; never while typing.
  useEffect(() => {
    const d = doc(); if (!d || !selection) return;
    const key = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; preventDefault(): void }) => {
      const a = d.activeElement; const typing = !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || !!a.isContentEditable);
      if (commentKey(e, typing)) { e.preventDefault(); compose(selection); }
    };
    d.addEventListener("keydown", key as never);
    return () => d.removeEventListener("keydown", key as never);
  }, [selection]);
  if (!on) return <RichText markdown={c} style={style}>{body}</RichText>;
  const add = async (quote: Quote, words: string) => { try { await act({ op: "add", quote, body: words }); setComposing(null); return true; } catch (e) { pushToast("error", `Comment not added: ${errorText(e)}`); return false; } };
  const cards = (i: number) => placed.filter(p => p.block === i).map(p => <PendingCard key={p.cm.id} ctx={ctx} n={p.n} comment={p.cm} act={act} />);
  return <View ref={root} collapsable={false} style={{ gap: 10, position: "relative" }}>
    {blocks.map((b, i) => <View key={i} {...({ dataSet: { reviewBlock: String(i) } } as object)} style={{ gap: 8 }}>
      {compact
        ? <Pressable accessibilityHint="Long-press to comment on it" delayLongPress={450} onLongPress={() => setOffer(i)}><RichText markdown={c} style={style} selectable={Platform.OS === "web"}>{b.source}</RichText></Pressable>
        : <RichText markdown={c} style={style} selectable>{b.source}</RichText>}
      {offer === i && !composing && <View style={{ flexDirection: "row", gap: 8 }}>
        <Button theme={theme} compact kind="secondary" icon="MessageSquarePlus" title="Comment on this" onPress={() => compose({ quote: { exact: b.plain.slice(0, QUOTE_MAX), prefix: "", suffix: "" }, block: i })} />
        <Button theme={theme} compact kind="ghost" title="Cancel" onPress={() => setOffer(null)} />
      </View>}
      {cards(i)}
      {composing && composing.block === i && !compact && <Composer ctx={ctx} keep={s.key} quote={composing.quote} onAdd={add} onCancel={() => setComposing(null)} />}
    </View>)}
    {placed.some(p => p.block < 0) && <View style={{ gap: 8 }}>{placed.filter(p => p.block < 0).map(p => <PendingCard key={p.cm.id} ctx={ctx} n={p.n} comment={p.cm} act={act} />)}</View>}
    {selection && !composing && <View style={{ position: "absolute", left: selection.x, top: selection.y, zIndex: 20 }}>
      <Button theme={theme} kind="primary" icon="MessageSquarePlus" title="Comment" keyHint="C" onPress={() => compose(selection)} />
    </View>}
    {/* Phone: the composer docks at the bottom over the keyboard (Paseo's sheet), the quote trimmable. */}
    {composing && compact && <Modal title="Comment" open onOpenChange={o => { if (!o) setComposing(null); }}>
      <Composer ctx={ctx} keep={s.key} quote={composing.quote} trimmable onAdd={add} onCancel={() => setComposing(null)} />
    </Modal>}
  </View>;
}

function QuoteBlock({ c, children, muted = false }: { c: Colors; children: string; muted?: boolean }) {
  return <View style={{ borderLeftWidth: 3, borderLeftColor: withAlpha(c.statusWarning, 0.7), paddingLeft: 10, paddingVertical: 2 }}>
    <Text numberOfLines={4} style={{ color: muted ? c.foregroundMuted : c.foreground, fontSize: 13, lineHeight: 18, fontStyle: "italic" }}>{fold(children)}</Text>
  </View>;
}

const FIELD = (c: Colors, compact: boolean) => ({ minHeight: compact ? 88 : 72, borderWidth: 1, borderColor: c.border, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, color: c.foreground, backgroundColor: c.surface0, fontSize: compact ? 15 : 13, lineHeight: compact ? 20 : 18, textAlignVertical: "top" as const });

/** The composer: the quote in a ruled block, the words, Add to review (⌘↵) and Cancel (Esc). */
function Composer({ ctx, keep, quote, onAdd, onCancel, trimmable = false }: { ctx: Ctx; keep: string; quote: Quote; onAdd: (q: Quote, words: string) => Promise<boolean>; onCancel: () => void; trimmable?: boolean }) {
  const { theme, compact } = ctx; const c = theme.colors;
  // The words outlive a view rebuild (open-work-survives-a-view-rebuild): kept per PR until added or cancelled.
  const [words, setWords] = useKept(`pr-review:${keep}:compose`, ""); const [busy, setBusy] = useState(false);
  const [exact, setExact] = useState(quote.exact); const [trimming, setTrimming] = useState(false);
  const go = async () => { if (!words.trim() || busy) return; setBusy(true); if (await onAdd({ ...quote, exact: exact.trim() || quote.exact }, words.trim())) setWords(""); setBusy(false); };
  const cancel = () => { setWords(""); onCancel(); };
  const actions = <View style={{ flexDirection: "row", alignItems: "center", gap: 8, ...(compact ? { padding: 16, paddingTop: 8 } : {}) }}>
    <Button theme={theme} compact={compact} kind="primary" icon="Plus" title={busy ? "Adding…" : "Add to review"} shortcut disabled={!words.trim() || busy} onPress={() => void go()} />
    <Button theme={theme} compact={compact} kind="ghost" title="Cancel" disabled={busy} onPress={cancel} />
  </View>;
  const body = <>
    {trimming
      ? <Field multiline value={exact} onChangeText={setExact} accessibilityLabel="The quoted text" placeholder={["The quoted text"]} style={FIELD(c, compact)} />
      : trimmable ? <Pressable accessibilityRole="button" accessibilityLabel="Trim the quote" onPress={() => setTrimming(true)}><QuoteBlock c={c}>{exact}</QuoteBlock></Pressable>
      : <QuoteBlock c={c}>{exact}</QuoteBlock>}
    <Field multiline autoFocus value={words} onChangeText={setWords} placeholder={["Comment on this…"]} accessibilityLabel="Your comment" editable={!busy}
      onKeyPress={e => { if (e.nativeEvent.key === "Escape") cancel(); }} style={FIELD(c, compact)} />
  </>;
  const scope = (inner: ReactNode) => <SubmitScope enabled={!!words.trim() && !busy} onSubmit={() => void go()} compact={compact} style={{ gap: 8 }}>{inner}</SubmitScope>;
  // A phone: the composer is the sheet's body, its actions pinned under it (DialogFrame, invariant 43).
  if (compact) return <DialogFrame compact pinOnPhone footer={actions} scope={scope} contentContainerStyle={{ padding: 16, gap: 8 }}>{body}</DialogFrame>;
  return <View style={{ padding: 12, borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface1 }}>{scope(<>{body}{actions}</>)}</View>;
}

/** A comment waiting to be sent, in place under its paragraph: its number, Pending, the words, Edit and Delete. */
function PendingCard({ ctx, n, comment: cm, act }: { ctx: Ctx; n: number; comment: ReviewView["comments"][number]; act: ReturnType<typeof useReview>["act"] }) {
  const { theme, compact } = ctx; const c = theme.colors; const t = text(c, compact);
  const [editing, setEditing] = useState(false); const [words, setWords] = useKept(`pr-review:edit:${cm.id}`, cm.body); const [busy, setBusy] = useState(false);
  const run = async (a: Omit<ReviewAct, "key">, failed: string) => { setBusy(true); try { await act(a); setEditing(false); } catch (e) { pushToast("error", `${failed}: ${errorText(e)}`); } finally { setBusy(false); } };
  return <View nativeID={`follow-up-review-${cm.id}`} accessibilityLabel={`Pending comment ${n}`} style={{ flexDirection: "row", gap: 10, padding: 10, borderWidth: 1, borderColor: withAlpha(c.statusWarning, 0.45), borderRadius: 8, backgroundColor: withAlpha(c.statusWarning, 0.06) }}>
    <View style={{ width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(c.statusWarning, 0.25) }}>
      <Text style={{ color: c.foreground, fontSize: 11, fontWeight: "700" }}>{String(n)}</Text>
    </View>
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <Text style={{ color: c.statusWarning, fontSize: 11, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" }}>Pending</Text>
        {cm.byName ? <Text style={t.meta}>{`Added by ${cm.byName}`}</Text> : null}
      </View>
      {!cm.found && <><QuoteBlock c={c} muted>{cm.quote.exact}</QuoteBlock><Text style={[t.meta, { color: c.statusWarning }]}>This text isn't in the description anymore. It still sends with its quote.</Text></>}
      {editing
        ? <SubmitScope enabled={!!words.trim() && !busy} onSubmit={() => void run({ op: "edit", id: cm.id, body: words.trim() }, "Not saved")} compact={compact} style={{ gap: 8 }}>
          <Field multiline autoFocus value={words} onChangeText={setWords} accessibilityLabel="Edit your comment" placeholder={["Your comment"]} onKeyPress={e => { if (e.nativeEvent.key === "Escape") setEditing(false); }} style={FIELD(c, compact)} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button theme={theme} compact={compact} kind="primary" title="Save" shortcut disabled={!words.trim() || busy} onPress={() => void run({ op: "edit", id: cm.id, body: words.trim() }, "Not saved")} />
            <Button theme={theme} compact={compact} kind="ghost" title="Cancel" onPress={() => { setWords(cm.body); setEditing(false); }} />
          </View>
        </SubmitScope>
        : <RichText markdown={c} style={t.body}>{cm.body}</RichText>}
    </View>
    {!editing && <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
      <IconButton theme={theme} compact={compact} icon="Pencil" label="Edit comment" tooltip disabled={busy} onPress={() => setEditing(true)} />
      <IconButton theme={theme} compact={compact} icon="Trash2" label="Delete comment" tooltip disabled={busy} onPress={() => void run({ op: "remove", id: cm.id }, "Not deleted")} />
    </View>}
  </View>;
}

// ---------- the pane's Approve, split, and the review box ----------

export type ReviewTarget = { key: string; repo: string; headSha: string; url: string; mine: boolean; review: boolean; open: boolean };

/**
 * The pane's review button: Approve while nothing is written (one click, the page's own approve), its chevron (▾)
 * for Request changes… and Comment…; with comments it reads "Submit review · N" and opens the review box.
 */
export function ReviewButton({ ctx, pr, approve, dock = false, open, setOpen, busy = false }: { ctx: Ctx; pr: ReviewTarget; approve: (() => void) | null; dock?: boolean;
  open: ReviewEvent | null; setOpen: (e: ReviewEvent | null) => void; busy?: boolean }) {
  const { theme } = ctx; const c = theme.colors;
  const { on, review, act } = useReview(pr);
  const [menu, setMenu] = useState(false);
  if (!on) return approve ? <Button theme={theme} compact={dock} kind="primary" icon="Check" title="Approve" grow={dock} disabled={busy} onPress={approve} /> : null;
  const n = (review?.comments.length ?? 0);
  const written = n > 0 || !!review?.summary.trim();
  const main = written || !approve
    ? <Button theme={theme} compact={dock} kind="primary" icon={written ? "Send" : "MessageSquare"} title={written ? submitLabel(n) : "Comment…"} grow={dock} onPress={() => setOpen(startEvent(pr))} />
    : <Button theme={theme} compact={dock} kind="primary" icon="Check" title="Approve" grow={dock} disabled={busy} onPress={approve} />;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 2, ...(dock ? { flex: 1 } : {}) }}>
    <View style={dock ? { flex: 1 } : undefined}>{main}</View>
    <View style={{ position: "relative" }}>
      <IconButton theme={theme} compact={dock} icon="ChevronDown" label="More ways to review" tooltip onPress={() => setMenu(true)} />
      {menu && <FloatingSurface width={220} onClose={() => setMenu(false)} role="menu" label="Review" style={{ backgroundColor: c.surface0, borderWidth: 1, borderColor: c.border, borderRadius: 8, padding: 4 }}>
        {(["request_changes", "comment", ...(written && approve ? ["approve" as const] : [])] as ReviewEvent[]).map(e => <Pressable key={e} accessibilityRole="menuitem" onPress={() => { setMenu(false); setOpen(e); }}
          style={st => ({ ...focusRing(focused(st), c, true), ...menuItemRow(dock), paddingHorizontal: 10, minHeight: dock ? 44 : 32, borderRadius: 6, backgroundColor: hovered(st) ? c.surface1 : "transparent" })}>
          <MenuItemContent theme={theme} touch={dock} glyph={e === "approve" ? "Check" : e === "comment" ? "MessageSquare" : "FileDiff"} label={`${EVENT_LABEL[e]}…`} />
        </Pressable>)}
      </FloatingSurface>}
    </View>
    {open && (dock
      ? <Modal title="Submit review" open onOpenChange={o => { if (!o) setOpen(null); }}><Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}><ReviewBox ctx={{ ...ctx, compact: true }} pr={pr} review={review} act={act} start={open} onClose={() => setOpen(null)} /></Modal.Content></Modal>
      : <FloatingSurface width={440} onClose={() => setOpen(null)} label="Submit review" style={{ backgroundColor: c.surface0, borderWidth: 1, borderColor: c.border, borderRadius: 10, padding: 14, gap: 12, maxHeight: 640 }}>
        <ReviewBox ctx={ctx} pr={pr} review={review} act={act} start={open} onClose={() => setOpen(null)} />
      </FloatingSurface>)}
  </View>;
}

/** The review box: each pending comment (a click goes to it), the Summary, the three verdicts, Submit, Discard review. */
export function ReviewBox({ ctx, pr, review, act, start, onClose }: { ctx: Ctx; pr: ReviewTarget; review: ReviewView | undefined; act: ReturnType<typeof useReview>["act"]; start: ReviewEvent; onClose: () => void }) {
  const { theme, compact } = ctx; const c = theme.colors; const t = text(c, compact);
  const [event, setEvent] = useState<ReviewEvent>(start);
  const [summary, setSummary] = useState(review?.summary ?? "");
  const [busy, setBusy] = useState(false); const [discarding, setDiscarding] = useState(false);
  const comments = review?.comments ?? []; const onGithub = review?.onGithub ?? 0;
  const why = (e: ReviewEvent) => reviewRefusal({ key: pr.key, event: e, mine: pr.mine, open: pr.open, pinned: "", head: "", comments: comments.length, onGithub, summary });
  const saveSummary = () => { if (summary !== (review?.summary ?? "")) void act({ op: "summary", summary }).catch(() => undefined); };
  const submit = async () => {
    if (busy || why(event)) return;
    setBusy(true);
    try {
      const out = await act({ op: "submit", event, summary });
      onClose();
      pushToast("success", sentWords(pr.key, event, out.sent?.comments ?? comments.length), [{ label: "Open on GitHub", onPress: () => ctx.openLink(out.sent?.url ?? pr.url) }]);
    } catch (e) { pushToast("error", errorText(e)); }
    finally { setBusy(false); }
  };
  const jump = (id: string) => { onClose(); (doc()?.getElementById(`follow-up-review-${id}`) as { scrollIntoView?(o: object): void } | null)?.scrollIntoView?.({ block: "center", behavior: "smooth" }); };
  return <SubmitScope enabled={!busy && !why(event)} onSubmit={() => void submit()} compact={compact} style={{ gap: 12 }}>
    {comments.length > 0 && <View style={{ gap: 6 }}>
      {comments.map((cm, i) => <Pressable key={cm.id} accessibilityRole="button" accessibilityLabel={`Comment ${i + 1}: ${cm.body}`} onPress={() => jump(cm.id)}
        style={st => ({ ...focusRing(focused(st), c, true), flexDirection: "row", gap: 8, padding: 8, borderRadius: 6, backgroundColor: hovered(st) ? c.surface1 : "transparent" })}>
        <Text style={{ color: c.foregroundMuted, fontSize: 12, fontWeight: "700", width: 14 }}>{String(i + 1)}</Text>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 12, fontStyle: "italic" }}>{`“${fold(cm.quote.exact)}”`}</Text>
          <Text numberOfLines={2} style={t.body}>{cm.body}</Text>
        </View>
      </Pressable>)}
    </View>}
    {onGithub > 0 && <Text style={t.meta}>{`and ${onGithub} ${onGithub === 1 ? "comment" : "comments"} you started on GitHub`}</Text>}
    <Field multiline value={summary} onChangeText={setSummary} onBlur={saveSummary} placeholder={["Summary (optional)"]} accessibilityLabel="Summary" style={FIELD(c, compact)} />
    <View accessibilityRole="radiogroup" style={{ gap: 4 }}>
      {REVIEW_EVENTS.map(e => { const no = e === "comment" ? null : why(e); const on = event === e;
        return <Pressable key={e} accessibilityRole="radio" aria-checked={on} disabled={!!no} onPress={() => setEvent(e)}
          style={st => ({ ...focusRing(focused(st), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 30, paddingHorizontal: 6, borderRadius: 6, opacity: no ? 0.55 : 1, backgroundColor: hovered(st) && !no ? c.surface1 : "transparent" })}>
          <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: on ? c.accent : c.border, alignItems: "center", justifyContent: "center" }}>{on && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.accent }} />}</View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: c.foreground, fontSize: 13, fontWeight: on ? "600" : "400" }}>{EVENT_LABEL[e]}</Text>
            {no && <Text style={t.meta}>{no}</Text>}
          </View>
        </Pressable>; })}
    </View>
    {event !== "approve" && why(event) && <Text style={[t.meta, { color: c.statusWarning }]}>{why(event)}</Text>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <Button theme={theme} compact={compact} kind="primary" icon="Send" title={busy ? "Submitting…" : "Submit"} shortcut disabled={busy || !!why(event)} onPress={() => void submit()} />
      <View style={{ flex: 1 }} />
      {(comments.length > 0 || !!review?.summary) && (discarding
        ? <><Button theme={theme} compact={compact} kind="ghost" title="Keep" onPress={() => setDiscarding(false)} />
          <Button theme={theme} compact={compact} kind="danger" title={`Discard ${comments.length} ${comments.length === 1 ? "comment" : "comments"}`} onPress={() => { void act({ op: "discard" }).then(onClose, e => pushToast("error", errorText(e))); }} /></>
        : <Button theme={theme} compact={compact} kind="ghost" title="Discard review" onPress={() => setDiscarding(true)} />)}
    </View>
  </SubmitScope>;
}
