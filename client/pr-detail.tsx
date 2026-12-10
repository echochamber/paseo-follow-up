import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { Image, Platform, View, type LayoutChangeEvent } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PRS_KEY } from "./prs-entry";
import { Pressable, Text } from "./text";
import { Button, errorText, IconButton, SubmitScope, Switch, text, focusRing, type Theme } from "./kit";
import { isLight, mergedColor, withAlpha, type Colors } from "./theme";
import { usePagedList } from "./paged-list";
import { ReviewerPicker } from "./reviewers";
import { RichText } from "./rich-text";
import { ReviewBodyView, ReviewDescription } from "./pr-review";
import { changeNoun, forgeOf, parsePrKey } from "../shared/forge";
import { prDetailRpc, prImageRpc, prPatchRpc, prThreadRpc } from "../shared/contracts";
import { Field } from "./field";
import { useKept } from "./kept";
import { useAvatar } from "./face";
import {
  ago, bodyMarkdown, conversation, conversationCount, REVIEW_STATE_WORDS, type SubmittedReview, initials, threadRefusal, threadWhere, fileName, patchLines, patchGutter, gutterDigits, hangingIndent, PATCH_LINES,
  canAddReviewers, checksInOrder, checksUrl, checksWords, foldedFacts, issueRef, reviewerName, paneFacts,
  type BatchKind, type FoldedFact, type Outcome, type PrCheck, type PrIssue, type Row, type Tone,
  type PrDetail, type PrFile, type PatchLine, type Reviewer, type ReviewThread, type ThreadAction,
  issueStateWord, issueTone, mergeWhenReadyShown, reviewerStateWord,
} from "../shared/pr-inbox";
import { fileTotals, type PrSubject } from "../shared/pr-subject";

/**
 * One PR's detail (invariant 377, `one-pr-detail`): its description, conversation and changed files beside (or, in a
 * narrow box, under) the facts its caller draws. The Pull requests page's pane (client/prs.tsx) and the workspace
 * view's PR sheet (client/pr-sheet.tsx) draw this one component from the one read, `follow.pr-detail`, made only while
 * it is on screen (invariants 328, 329, 331). Each caller brings its own facts and actions: the page its status glyphs
 * and row actions, the sheet its workspace's checks, repairs and merge controls.
 */
export type DetailCtx = { theme: Theme; compact: boolean; now: number; openLink: (url: string) => void };
export type Description = { enabled: boolean; body: string | null; loading: boolean; error: unknown; detail: PrDetail | undefined; queryKey: readonly unknown[];
  /** Each loaded image's data URL by the source the body writes (the review's boxes and its read-back draw them). */ shown?: Record<string, string> };
export type DetailAnchors = Record<Anchor, RefObject<View | null>>;

/** At this inner width and over, the facts stand in a column beside the reading (the pane's 720 less its padding). */
export const WIDE_DETAIL = 680;
const FACTS_W = 280;
/** At most this many signed images load in one description. */
const IMAGES_MAX = 12;
const hovered = (s: unknown) => !!(s as { hovered?: boolean }).hovered;
const focused = (s: unknown) => (s as { focused?: boolean }).focused;

/**
 * The detail's body: the facts (folded above the reading in a narrow box, a column beside it when wide), the stack
 * rail when there is one, then Description, Conversation and Files. Without a read (`description.enabled` false) it is
 * the facts alone. `anchors` marks each section for a caller's jump line.
 */
export function PrDetailBody({ ctx, s, description, facts, rail, anchors, edit, initialWidth = 0 }: { ctx: DetailCtx; s: PrSubject; description: Description; facts: (wide: boolean) => ReactNode; rail?: ReactNode; anchors?: DetailAnchors;
  /** Description's Edit (`editLink`): the developer's own open PR on its forge. */ edit?: { label: string; url: string } | null;
  /** The box's width before it lays out (the pane's split), so a wide pane doesn't draw folded first. */ initialWidth?: number }) {
  const { theme, compact } = ctx; const c = theme.colors; const t = text(c, compact);
  const [w, setW] = useState(initialWidth);
  const wide = !compact && w >= WIDE_DETAIL;
  const github = forgeOf(s.repo) === "github";
  // Reviews on the description work on both forges (invariants 384, 410); Conversation and Files are GitHub's for now.
  const reviewable = github || forgeOf(s.repo) === "gitlab";
  const reading = description.enabled ? <View style={{ flex: 1, minWidth: 0, maxWidth: 760, gap: 18 }}>
    <View ref={anchors?.description} collapsable={false}><Block theme={theme} label="Description" action={edit ? <IconButton theme={theme} compact={compact} icon="Pencil" label={edit.label} tooltip onPress={() => ctx.openLink(edit.url)} /> : undefined}>
      {description.body ? reviewable && description.detail ? <ReviewDescription ctx={ctx} s={s} body={description.body} raw={description.detail.body} shown={description.shown ?? {}} style={t.body} /> : <RichText markdown={c} style={t.body}>{bodyMarkdown(description.body)}</RichText>
        : description.loading ? <Text style={[t.body, { color: c.foregroundMuted }]}>Reading the description…</Text>
        : description.error ? <Text style={[t.body, { color: c.statusDanger }]}>{`Couldn't read the description: ${errorText(description.error)}`}</Text>
        : <Text style={[t.body, { color: c.foregroundMuted }]}>No description.</Text>}
    </Block></View>
    {/* Threads and files are GitHub's only for now: a merge request's detail has its description (absent, not empty). */}
    {description.detail && github && <View ref={anchors?.conversation} collapsable={false}><Conversation ctx={ctx} s={s} detail={description.detail} queryKey={description.queryKey} shown={description.shown} /></View>}
    {description.detail && github && <View ref={anchors?.files} collapsable={false}><Files ctx={ctx} s={s} detail={description.detail} queryKey={description.queryKey} /></View>}
  </View> : null;
  const beside = wide && !!reading;
  // The facts keep one parent and key across the breakpoint, so what they hold (the sheet's reviewer picker) stays
  // mounted through a resize: only the row's direction changes (beside: the reading first, the facts on the right).
  return <View testID="follow-up-pr-detail" style={{ gap: 16 }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
    {beside && rail}
    <View style={beside ? { flexDirection: "row-reverse", gap: 24, alignItems: "flex-start" } : { gap: 16 }}>
      <View key="facts" style={beside ? { width: FACTS_W } : undefined}>{facts(beside || wide)}</View>
      {!beside && rail ? <View key="rail">{rail}</View> : null}
      {reading ? <View key="reading" style={beside ? { flex: 1, minWidth: 0 } : undefined}>{reading}</View> : null}
    </View>
  </View>;
}

/**
 * The PR's description with its images: GitHub signs an attachment's address only in its rendered HTML
 * (server/pr-inbox.ts `signedImages`), so each image the body names loads through follow.pr-image as a data URL and
 * the body draws it in place. An image that doesn't load stays a link chip (invariant 185).
 */
export function useDescription(s: PrSubject, enabled = true): Description {
  const read = useRpc(prDetailRpc); const image = useRpc(prImageRpc);
  const queryKey = ["follow-up", "pr-detail", s.key, s.headSha, s.updatedAt] as const;
  const detail = useQuery({ queryKey, queryFn: () => read({ key: s.key, ...(s.headSha ? { head: s.headSha } : {}) }), staleTime: 5 * 60_000, enabled });
  const images = useQuery({
    queryKey: ["follow-up", "pr-images", s.key, detail.data ? Object.values(detail.data.images).join("|") : ""],
    enabled: enabled && !!detail.data && Object.keys(detail.data.images).length > 0, staleTime: 30 * 60_000,
    queryFn: async () => {
      const pairs = Object.entries((detail.data as PrDetail).images).slice(0, IMAGES_MAX);
      const loaded = await Promise.all(pairs.map(([src, signed]) => image({ url: signed }).then(r => [src, r.dataUrl] as const, () => null)));
      return Object.fromEntries(loaded.filter((x): x is readonly [string, string] => !!x));
    },
  });
  const body = useMemo(() => {
    if (!detail.data) return null;
    let b = detail.data.body;
    for (const [src, data] of Object.entries(images.data ?? {})) b = b.split(src).join(data);
    return b;
  }, [detail.data, images.data]);
  // Off (invariant 328), a warm cache still draws nothing: what shows never depends on what was read before.
  if (!enabled) return { enabled, body: null, loading: false, error: null, detail: undefined, queryKey };
  return { enabled, body, loading: detail.isPending, error: detail.error, detail: detail.data, queryKey, shown: images.data ?? {} };
}

/**
 * After a thread write, this PR's other kept reads (keyed by an older head or activity time) hold the thread as it
 * was; drop them, so a subject that moves back to one of those keys reads again instead of showing it.
 */
export function dropOtherReads(queryClient: ReturnType<typeof useQueryClient>, key: string, current: readonly unknown[]) {
  queryClient.removeQueries({ queryKey: ["follow-up", "pr-detail", key], predicate: q => JSON.stringify(q.queryKey) !== JSON.stringify(current) });
}

// ---------- the pane's conversation (invariants 329, 330) ----------

export const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

/**
 * The PR's review threads, from the pane's one read (invariant 329): open ones first, oldest first, each with Reply and
 * Resolve; resolved ones fold. A write updates the read in place (no read again), and the list reads again for its
 * threads column. Resolve and Unresolve move the thread at once and move it back with a toast if GitHub refuses.
 */
export function Conversation({ ctx, s, detail, queryKey, shown = {} }: { ctx: DetailCtx; s: PrSubject; detail: PrDetail; queryKey: readonly unknown[]; shown?: Record<string, string> }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const queryClient = useQueryClient(); const toast = useToast();
  const write = useRpc(prThreadRpc); const read = useRpc(prDetailRpc);
  const [showResolved, setShowResolved] = useKept(`prs:${s.key}:resolved-open`, false);
  const [paging, setPaging] = useState(false);
  const { open, resolved } = conversation(detail.threads);
  const put = (thread: ReviewThread) => queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, threads: d.threads.map(x => x.id === thread.id ? thread : x) } : d);
  const act = async (t: ReviewThread, action: ThreadAction, body?: string): Promise<boolean> => {
    // Resolve and Unresolve read as done at once; a refusal puts the thread back.
    if (action !== "reply") put({ ...t, resolved: action === "resolve" });
    try {
      const out = await write({ key: s.key, thread: t.id, action, ...(body !== undefined ? { body } : {}) });
      put(out.thread);
      dropOtherReads(queryClient, s.key, queryKey);
      void queryClient.invalidateQueries({ queryKey: PRS_KEY });
      return true;
    } catch (error) {
      put(t);
      toast.error(`${action === "reply" ? "Reply not sent" : action === "resolve" ? "Not resolved" : "Not unresolved"}: ${errorText(error)}`);
      return false;
    }
  };
  const more = async () => {
    if (!detail.threadsCursor) return;
    setPaging(true);
    try {
      const page = await read({ key: s.key, after: detail.threadsCursor });
      queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, threads: [...d.threads.filter(x => !page.threads.some(n => n.id === x.id)), ...page.threads], threadsCursor: page.threadsCursor } : d);
    } catch (error) { toast.error(`Couldn't read more threads: ${errorText(error)}`); }
    finally { setPaging(false); }
  };
  const reviews = detail.reviews ?? [];
  if (!detail.threads.length && !reviews.length) return null;
  return <View accessibilityLabel="Conversation" testID="follow-up-pr-conversation" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Conversation</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{conversationCount(detail.threads, detail.threadsTotal, reviews.length)}</Text>
    </View>
    {reviews.map(r => <SentReviewCard key={r.id} ctx={ctx} s={s} review={r} description={detail.body} shown={shown} />)}
    {open.map(t => <ThreadCard key={t.id} ctx={ctx} s={s} thread={t} onAct={act} />)}
    {resolved.length > 0 && <Pressable accessibilityRole="button" aria-expanded={showResolved} accessibilityLabel={`${resolved.length} resolved ${resolved.length === 1 ? "thread" : "threads"}, ${showResolved ? "shown" : "folded"}`} onPress={() => setShowResolved(v => !v)}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: compact ? 44 : 28, paddingHorizontal: 4, borderRadius: 6, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
      <Icon name={showResolved ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
      <Icon name="CircleCheck" size={13} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{`${resolved.length} resolved`}</Text>
    </Pressable>}
    {showResolved && resolved.map(t => <ThreadCard key={t.id} ctx={ctx} s={s} thread={t} onAct={act} />)}
    {detail.threadsCursor && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} compact={compact} kind="ghost" icon="ChevronsDown" title={paging ? "Reading…" : `Show more · ${detail.threadsTotal - detail.threads.length}`} disabled={paging} onPress={() => void more()} />
    </View>}
  </View>;
}

// ---------- the pane's anchor line and files (invariant 331) ----------

export type Measured = { measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void };
export type Anchor = "description" | "conversation" | "files";
export const ANCHOR_H = 40;
/** Room a jump leaves between the held line and the section's heading, so the heading reads whole under it. */
export const ANCHOR_GAP = 8;

/** Description · Conversation 4 · Files 7, held at the pane's top while it scrolls; each jumps to its section. */
export function AnchorLine({ ctx, detail, onJump, onHeight }: { ctx: DetailCtx; detail: PrDetail; onJump: (to: Anchor) => void; onHeight?: (h: number) => void }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const open = conversation(detail.threads).open.length;
  const items: { to: Anchor; label: string; count?: number }[] = [
    { to: "description", label: "Description" },
    ...(detail.threads.length || detail.reviews?.length ? [{ to: "conversation" as const, label: "Conversation", count: open }] : []),
    ...(detail.files.length ? [{ to: "files" as const, label: "Files", count: detail.filesTotal || detail.files.length }] : []),
  ];
  return <View accessibilityRole="toolbar" accessibilityLabel="Jump to" onLayout={e => onHeight?.(e.nativeEvent.layout.height)} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 2, minHeight: ANCHOR_H, paddingHorizontal: compact ? 12 : 16, backgroundColor: c.surface0, borderBottomWidth: 1, borderBottomColor: c.border }}>
    {items.map((it, i) => <View key={it.to} style={{ flexDirection: "row", alignItems: "center" }}>
      {i > 0 && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>·</Text>}
      <Pressable accessibilityRole="link" accessibilityLabel={it.count === undefined ? it.label : `${it.label}, ${it.count}`} onPress={() => onJump(it.to)}
        style={state => ({ ...focusRing(focused(state), c, true), minHeight: compact ? 44 : 28, justifyContent: "center", paddingHorizontal: 6, borderRadius: 6, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
          <Text style={{ color: c.foreground, fontSize: 13 }}>{it.label}</Text>
          {it.count !== undefined && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{String(it.count)}</Text>}
        </View>
      </Pressable>
    </View>)}
  </View>;
}

const CHANGE_ICON: Record<PrFile["change"], string> = { added: "FilePlus", removed: "FileMinus", modified: "FileDiff", renamed: "FileDiff", copied: "FileDiff", changed: "FileDiff" };

/**
 * The PR's changed files, from the pane's one read (invariant 331): each with what changed and its +/−. A file opens
 * its patch in place, read then (one page of patches serves the next 99 files). Past the first 100, Show more reads
 * the next page on ask. No line comments yet.
 */
export function Files({ ctx, s, detail, queryKey }: { ctx: DetailCtx; s: PrSubject; detail: PrDetail; queryKey: readonly unknown[] }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const queryClient = useQueryClient(); const toast = useToast();
  const read = useRpc(prDetailRpc);
  const [paging, setPaging] = useState(false);
  const more = async () => {
    if (!detail.filesCursor) return;
    setPaging(true);
    try {
      const page = await read({ key: s.key, filesAfter: detail.filesCursor });
      queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, files: [...d.files.filter(x => !page.files.some(n => n.path === x.path)), ...page.files], filesCursor: page.filesCursor } : d);
    } catch (error) { toast.error(`Couldn't read more files: ${errorText(error)}`); }
    finally { setPaging(false); }
  };
  if (!detail.files.length) return null;
  const totals = fileTotals(s, detail);
  const total = totals.files;
  return <View accessibilityLabel="Files" testID="follow-up-pr-files" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Files</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`${total}`}{totals.additions !== undefined && <>{" · "}<Text style={{ color: c.statusSuccess }}>{`+${totals.additions}`}</Text>{" "}<Text style={{ color: c.statusDanger }}>{`−${totals.deletions}`}</Text></>}</Text>
    </View>
    <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden" }}>
      {detail.files.map((f, i) => <FileRow key={f.path} ctx={ctx} s={s} file={f} first={i === 0} />)}
    </View>
    {detail.filesCursor && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} compact={compact} kind="ghost" icon="ChevronsDown" title={paging ? "Reading…" : `Show more files · ${total - detail.files.length}`} disabled={paging} onPress={() => void more()} />
    </View>}
    {!compact && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`Line comments are on ${changeNoun([s.repo]).site} for now.`}</Text>}
  </View>;
}

function FileRow({ ctx, s, file: f, first }: { ctx: DetailCtx; s: PrSubject; file: PrFile; first: boolean }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const [open, setOpen] = useKept(`prs:${s.key}:file:${f.path}`, false);
  const { dir, name } = fileName(f.path);
  const words = `${f.change}, ${f.additions} added, ${f.deletions} removed`;
  return <View style={first ? undefined : { borderTopWidth: 1, borderTopColor: c.border }}>
    <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={`${f.path}, ${words}, ${open ? "patch shown" : "open the patch"}`} onPress={() => setOpen(v => !v)}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 34, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: hovered(state) || open ? c.surface1 : "transparent" })}>
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
      <Icon name={CHANGE_ICON[f.change] as never} size={13} color={f.change === "added" ? c.statusSuccess : f.change === "removed" ? c.statusDanger : c.foregroundMuted} />
      <Text numberOfLines={compact ? 2 : 1} style={{ flex: 1, minWidth: 0, fontFamily: MONO, fontSize: 12.5, color: c.foreground }}>
        <Text style={{ color: c.foregroundMuted, fontFamily: MONO }}>{dir}</Text>{name}
      </Text>
      <Text style={{ fontSize: 12, fontVariant: ["tabular-nums"] }}>
        {f.additions > 0 && <Text style={{ color: c.statusSuccess }}>{`+${f.additions}`}</Text>}{f.additions > 0 && f.deletions > 0 ? " " : ""}{f.deletions > 0 && <Text style={{ color: c.statusDanger }}>{`−${f.deletions}`}</Text>}
      </Text>
    </Pressable>
    {open && <Patch ctx={ctx} s={s} file={f} />}
  </View>;
}

/** One file's patch, read when it opens (follow.pr-patch) and kept for the PR's head. Lines wrap: nothing scrolls sideways (invariant 155). */
function Patch({ ctx, s, file: f }: { ctx: DetailCtx; s: PrSubject; file: PrFile }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const read = useRpc(prPatchRpc);
  const q = useQuery({ queryKey: ["follow-up", "pr-patch", s.key, s.headSha, f.path], queryFn: () => read({ key: s.key, path: f.path }), staleTime: 30 * 60_000 });
  const lines = useMemo(() => q.data?.patch ? patchLines(q.data.patch) : [], [q.data]);
  const all = q.data?.patch ? q.data.patch.split("\n").length : 0;
  const pad = { paddingHorizontal: 10, paddingVertical: 8 };
  if (q.isPending) return <Text style={[pad, { color: c.foregroundMuted, fontSize: 12.5 }]}>Reading the patch…</Text>;
  if (q.error) return <Text style={[pad, { color: c.statusDanger, fontSize: 12.5 }]}>{`Couldn't read the patch: ${errorText(q.error)}`}</Text>;
  if (!q.data?.patch) return <Text style={[pad, { color: c.foregroundMuted, fontSize: 12.5 }]}>{q.data?.why ?? "No patch."}</Text>;
  // Desktop: old | new, as a unified diff reads. A phone: one column of new numbers, a removed line's old one dimmed.
  const layout = compact ? "one" as const : "two" as const;
  const colPx = (digits: number) => digits * 7 + 12;
  const widths = layout === "two" ? [colPx(gutterDigits(lines, "old")), colPx(gutterDigits(lines, "new"))]
    : [colPx(Math.max(gutterDigits(lines, "new"), gutterDigits(lines.filter(l => l.kind === "del"), "old")))];
  return <View testID="follow-up-pr-patch" style={{ borderTopWidth: 1, borderTopColor: c.border, paddingVertical: 4, backgroundColor: c.surface0 }}>
    {lines.map((l: PatchLine, i: number) => <View key={i} style={{ flexDirection: "row", backgroundColor: l.kind === "add" ? withAlpha(c.statusSuccess, 0.12) : l.kind === "del" ? withAlpha(c.statusDanger, 0.12) : l.kind === "hunk" ? withAlpha(c.foregroundMuted, 0.08) : "transparent" }}>
      {patchGutter(l, layout).map((cell, j) => <Text key={j} accessibilityElementsHidden importantForAccessibility="no" style={{ width: widths[j], textAlign: "right", paddingRight: 6, fontFamily: MONO, fontSize: 11.5, lineHeight: 18, color: c.foregroundMuted, opacity: cell.dim ? 0.5 : 1 }}>{cell.text}</Text>)}
      <Text style={{ width: 14, textAlign: "center", fontFamily: MONO, fontSize: 12, lineHeight: 18, color: l.kind === "add" ? c.statusSuccess : l.kind === "del" ? c.statusDanger : c.foregroundMuted }}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</Text>
      <CodeText text={l.text} code={l.kind !== "hunk" && l.kind !== "note"} cap={compact ? HANG_CAP_PHONE : HANG_CAP} color={l.kind === "hunk" || l.kind === "note" ? c.foregroundMuted : c.foreground} />
    </View>)}
    {all > PATCH_LINES && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(`${s.url}/files`)} style={state => ({ ...focusRing(focused(state), c, true), ...pad, minHeight: compact ? 44 : undefined })}>
      <Text style={{ color: c.foregroundMuted, fontSize: 12.5 }}>{`${all - PATCH_LINES} more lines · `}<Text style={{ color: c.accent }}>{`Open on ${changeNoun([s.repo]).site}`}</Text></Text>
    </Pressable>}
  </View>;
}

/** Columns a wrapped line may hang by before its rest keeps its own spaces: enough for deep code, and room left on a phone. */
const HANG_CAP = 40, HANG_CAP_PHONE = 16;
/**
 * One diff line's code. On the web a wrapped continuation hangs under the line's own indent (`hangingIndent`): the
 * line is one selectable text whose start is padded by the indent's columns, and its real leading whitespace is an
 * inline box as wide as those columns pulled back over the padding, so a copy gives the patch line, tabs and spaces
 * as written. A phone app's text can't size an inline box, so there the line wraps from the code's edge.
 */
export function CodeText({ text, code, cap, color }: { text: string; code: boolean; cap: number; color: string }) {
  const style = { fontFamily: MONO, fontSize: 12, lineHeight: 18, color };
  const box = { flex: 1, minWidth: 0, paddingRight: 8 };
  const hang = code && Platform.OS === "web" ? hangingIndent(text, 4, cap) : { columns: 0, rest: text };
  if (hang.columns === 0) return <Text selectable style={[style, box]}>{text || " "}</Text>;
  const w = `${hang.columns}ch`;
  const lead = text.slice(0, text.length - hang.rest.length);
  return <Text selectable style={[style, box, { paddingLeft: w } as object]}>
    <Text style={{ display: "inline-block", width: w, marginLeft: `-${w}`, overflow: "hidden", whiteSpace: "pre", tabSize: 4 } as object}>{lead}</Text>
    {hang.rest}
  </Text>;
}

/**
 * A review someone sent, with its words (invariant 386): who, the verdict and when, then the body with Follow-up's
 * sections drawn back (ReviewBodyView). Open on GitHub for the rest (replies to a review live there).
 */
function SentReviewCard({ ctx, s, review: r, description, shown }: { ctx: DetailCtx; s: PrSubject; review: SubmittedReview; description: string; shown: Record<string, string> }) {
  const { theme, compact, now } = ctx; const c = theme.colors; const tx = text(c, compact);
  const who = reviewerName({ login: r.author, name: r.name }, s.me ?? []);
  const tone = r.state === "approved" ? c.statusSuccess : r.state === "changes_requested" ? c.statusDanger : c.foregroundMuted;
  const glyph = r.state === "approved" ? "CircleCheck" : r.state === "changes_requested" ? "FileDiff" : "MessageSquare";
  return <View accessibilityLabel={`Review by ${who}, ${REVIEW_STATE_WORDS[r.state]}`} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden" }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <Disc theme={theme} name={r.name ?? r.author} login={r.author} repo={s.repo} size={20} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 13, fontWeight: "600" }}>{who}<Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` · ${ago(now - r.at)}`}</Text></Text>
      <Icon name={glyph} size={13} color={tone} />
      <Text style={{ color: tone, fontSize: 12, fontWeight: "600" }}>{REVIEW_STATE_WORDS[r.state].replace(/^./, m => m.toUpperCase())}</Text>
      {r.url ? <IconButton theme={theme} compact={compact} icon="ExternalLink" label={`Open on ${changeNoun([s.repo]).site}`} tooltip onPress={() => ctx.openLink(r.url)} /> : null}
    </View>
    <View style={{ paddingHorizontal: 12, paddingVertical: 10 }}>
      <ReviewBodyView c={c} style={tx.body} body={r.body} description={description} shown={shown} />
    </View>
  </View>;
}

function ThreadCard({ ctx, s, thread: t, onAct }: { ctx: DetailCtx; s: PrSubject; thread: ReviewThread; onAct: (t: ReviewThread, action: ThreadAction, body?: string) => Promise<boolean> }) {
  const { theme, compact, now } = ctx; const c = theme.colors; const tx = text(c, compact);
  // The reply field and its words survive a view rebuild (invariant 184).
  const [replying, setReplying] = useKept(`prs:${s.key}:${t.id}:replying`, false);
  const [words, setWords] = useKept(`prs:${s.key}:${t.id}:reply`, "");
  const [sending, setSending] = useState(false);
  const site = changeNoun([s.repo]).site;
  const send = async () => {
    const body = words.trim(); if (!body || sending) return;
    setSending(true);
    const ok = await onAct(t, "reply", body);
    setSending(false);
    if (ok) { setWords(""); setReplying(false); }
  };
  const replyWhy = threadRefusal(t, "reply");
  const flip: ThreadAction = t.resolved ? "unresolve" : "resolve";
  const flipWhy = threadRefusal(t, flip);
  const first = t.comments[0];
  return <View accessibilityLabel={`Thread on ${threadWhere(t)}${t.resolved ? ", resolved" : ""}`} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden", opacity: t.resolved ? 0.85 : 1 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: c.surface1, borderBottomWidth: 1, borderBottomColor: c.border }}>
      <Icon name="FileCode" size={13} color={c.foregroundMuted} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12, fontFamily: MONO }}>{threadWhere(t)}</Text>
      {t.resolved && <Text style={{ color: c.statusSuccess, fontSize: 12, fontWeight: "600" }}>Resolved</Text>}
    </View>
    <View style={{ paddingHorizontal: 12, paddingVertical: 10, gap: 12 }}>
      {t.comments.map((m, i) => <View key={m.id} style={{ flexDirection: "row", gap: 8 }}>
        <Disc theme={theme} name={m.name ?? m.author} login={m.author} repo={s.repo} size={20} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{reviewerName({ login: m.author, name: m.name }, s.me ?? [])}<Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` · ${ago(now - m.at)}`}</Text></Text>
          <RichText markdown={c} style={tx.body}>{bodyMarkdown(m.body)}</RichText>
          {i === 0 && t.more > 0 && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(first!.url || s.url)} style={{ alignSelf: "flex-start", minHeight: compact ? 44 : 24, justifyContent: "center" }}>
            <Text style={{ color: c.foregroundMuted, fontSize: 12, textDecorationLine: "underline" }}>{`${t.more} more on ${site}`}</Text>
          </Pressable>}
        </View>
      </View>)}
      {replying && <SubmitScope enabled={!!words.trim() && !sending} onSubmit={() => void send()} compact={compact} style={{ gap: 8 }}>
        <Field multiline autoFocus value={words} onChangeText={setWords} placeholder={["Reply…"]} accessibilityLabel={`Reply on ${threadWhere(t)}`} editable={!sending}
          onKeyPress={e => { if (e.nativeEvent.key === "Escape") setReplying(false); }}
          style={{ minHeight: compact ? 88 : 72, borderWidth: 1, borderColor: c.border, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 8, color: c.foreground, backgroundColor: c.surface0, fontSize: compact ? 15 : 13, lineHeight: compact ? 20 : 18, textAlignVertical: "top" }} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Button theme={theme} compact={compact} kind="primary" icon="Send" title={sending ? "Sending…" : "Reply"} shortcut disabled={!words.trim() || sending} onPress={() => void send()} />
          <Button theme={theme} compact={compact} kind="ghost" title="Cancel" disabled={sending} onPress={() => setReplying(false)} />
        </View>
      </SubmitScope>}
      {!replying && <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {!replyWhy && <Button theme={theme} compact={compact} kind="secondary" icon="Reply" title={words.trim() ? "Reply · draft" : "Reply"} onPress={() => setReplying(true)} />}
        {!flipWhy && <Button theme={theme} compact={compact} kind="ghost" icon={t.resolved ? "RotateCcw" : "Check"} title={t.resolved ? "Unresolve" : "Resolve"} onPress={() => void onAct(t, flip)} />}
        {replyWhy && flipWhy && <Text style={tx.meta}>{replyWhy}</Text>}
      </View>}
    </View>
  </View>;
}

export function Block({ theme, label, children, action }: { theme: Theme; label: string; children: ReactNode; action?: ReactNode }) {
  const c = theme.colors;
  const head = <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>{label}</Text>;
  return <View style={{ gap: 8 }}>
    {action ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 }}><View style={{ flex: 1 }}>{head}</View>{action}</View> : head}
    {children}
  </View>;
}

/**
 * A person's face, the one drawing of a person on every surface (invariant 393, `every-person-draws-one-face`): their
 * forge picture (`useAvatar`, read through the worker) over their initials, which show while it loads and whenever
 * there is none or it fails to draw. A team draws the team glyph, never a picture. `mark` is a reviewer's state dot.
 */
export function Disc({ theme, name, login, repo, size, mark, team }: { theme: Theme; name: string; login: string | null; repo: string | null; size: number; mark?: Reviewer["state"]; team?: boolean }) {
  const c = theme.colors;
  const face = useAvatar(repo, team ? null : login);
  const markColor = mark === "approved" ? c.statusSuccess : mark === "changes" ? c.statusWarning : mark === "commented" ? c.foregroundMuted : null;
  return <View style={{ width: size, height: size }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.14 : 0.22) }}>
      {team ? <Icon name="Users" size={Math.round(size * 0.55)} color={c.foregroundMuted} /> : <Text style={{ color: c.foreground, fontSize: Math.max(8, Math.round(size * 0.42)), fontWeight: "600", letterSpacing: -0.2 }}>{initials(name)}</Text>}
      {face.src && <Image source={{ uri: face.src }} onError={face.broken} accessibilityIgnoresInvertColors style={{ position: "absolute", left: 0, top: 0, width: size, height: size, borderRadius: size / 2 }} />}
    </View>
    {mark && <View style={{ position: "absolute", right: -2, bottom: -2, width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: c.surface0, backgroundColor: markColor ?? c.surface0, ...(markColor ? {} : { borderColor: c.foregroundMuted, borderWidth: 1.5 }) }} />}
  </View>;
}

/** What the pane's facts act through: the page's row actions, the reviewer picker and its fresh read (client/prs.tsx). */
export type FactsCtx = DetailCtx & {
  outcomes: Record<string, Outcome>; act: (action: BatchKind, keys: string[]) => void;
  picking: string | null; setPicking: (key: string | null) => void;
  pickReviewers: (key: string, reviewers: { login: string; name: string | null }[], remember: boolean) => void;
  refresh: () => void; refreshing: boolean;
};

/**
 * The facts only the detail read knows (Linked, Assignees), each a block when there is something to show. The pane
 * draws them under its Checks and Reviewers; the workspace sheet draws them under its own status, which already says
 * the checks and reviewers (one place per fact, invariant 377).
 */
export function DetailFacts({ ctx, detail }: { ctx: DetailCtx; detail: PrDetail | undefined }) {
  const { theme, compact } = ctx; const t = text(theme.colors, compact);
  return <>
    {!!detail?.linked.length && <Block theme={theme} label="Linked"><LinkedFacts ctx={ctx} detail={detail} compact={compact} /></Block>}
    {!!detail?.assignees.length && <Block theme={theme} label="Assignees"><People theme={theme} repo={parsePrKey(detail.key)?.repo ?? null} people={detail.assignees} t={t} /></Block>}
  </>;
}

export const GLYPH_ICON: Record<string, string> = { approved: "CircleCheck", changes: "CircleAlert", required: "CircleDashed", none: "Minus", merged: "GitMerge", passed: "Check", failed: "X", running: "LoaderCircle", clean: "GitMerge", conflicts: "TriangleAlert", behind: "ArrowDown", blocked: "Lock" };

export const toneInk = (c: Colors, t: Tone) => t === "danger" ? c.statusDanger : t === "warning" ? warnInk(c) : t === "approved" ? c.statusSuccess : t === "merged" ? mergedColor(c) : c.foregroundMuted;

/** Amber text on a light page needs a darker ink to read (DESIGN.md's readable rule). */
export const warnInk = (c: Colors) => isLight(c) ? "#a15c00" : c.statusWarning;

export function SmallButton({ theme, compact, title, onPress, kind = "secondary", icon, spinning, disabled }: { theme: Theme; compact: boolean; title: string; onPress: () => void; kind?: "primary" | "secondary"; icon?: string; spinning?: boolean; disabled?: boolean }) {
  const c = theme.colors;
  const primary = kind === "primary";
  const fg = primary ? c.accentForeground : c.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!disabled, busy: !!spinning }} onPress={onPress} disabled={disabled}
    style={state => ({ ...focusRing(focused(state), c), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: compact ? 44 : 28, minWidth: compact ? 44 : undefined, paddingHorizontal: compact ? 12 : 10, borderRadius: 6,
      backgroundColor: primary ? (hovered(state) ? withAlpha(c.accent, 0.9) : c.accent) : hovered(state) ? c.surface2 : c.surface1, borderWidth: primary ? 0 : 1, borderColor: c.border, opacity: disabled && !spinning ? 0.5 : 1 })}>
    {spinning ? <Icon name="LoaderCircle" size={13} color={c.foregroundMuted} /> : icon ? <Icon name={icon} size={13} color={fg} /> : null}
    <Text numberOfLines={1} style={{ color: spinning ? c.foregroundMuted : fg, fontSize: compact ? 14 : 12, fontWeight: "600" }}>{title}</Text>
  </Pressable>;
}

/** The pane's facts (invariant 376). Status reads the row's three glyphs in the same words as their hover tips (paneFacts). */
export function Facts({ ctx, row, state, compact, folded, detail }: { ctx: FactsCtx; row: Row; state: { text: string; tone: Tone }; compact: boolean; folded: boolean; detail: PrDetail | undefined }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr; const ck = p.checks;
  const glyphs = paneFacts(row);
  // Narrow pane and phone: the column folds into lines (invariant 376), each opening its block in place. Pick
  // reviewers… from the row menu opens Reviewers, where the picker is.
  const [opened, setOpened] = useKept<string | null>(`prs:${row.key}:fact`, null);
  const showing = (id: string) => opened === id || (id === "reviewers" && ctx.picking === row.key);
  const canAuto = mergeWhenReadyShown(row);
  const statusLines = <View style={{ gap: compact ? 4 : 2 }}>
    {glyphs.map(g => <View key={g.what} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: compact ? 32 : 24 }}>
      <Icon name={GLYPH_ICON[g.kind] ?? "Minus"} size={13} color={g.kind === "none" ? c.foregroundMuted : toneInk(c, g.tone)} />
      <Text numberOfLines={2} style={[t.meta, { flex: 1, color: g.tone === "muted" ? c.foregroundMuted : toneInk(c, g.tone) }]}>{g.words}</Text>
    </View>)}
  </View>;
  const blocks: Record<FoldedFact["id"], ReactNode> = {
    checks: ck.state !== "none" ? <ChecksFacts ctx={ctx} row={row} detail={detail} compact={compact} /> : null,
    reviewers: <ReviewersFacts ctx={ctx} row={row} detail={detail} compact={compact} folded={folded} />,
    linked: <LinkedFacts ctx={ctx} detail={detail} compact={compact} />,
    assignees: detail?.assignees.length ? <People theme={theme} repo={p.repo} people={detail.assignees} t={t} /> : null,
  };
  // With nothing left for Status to say, the folded lines start right under the head's own divider: no second rule.
  if (folded) return <View style={{ gap: 6 }}>
    {glyphs.length > 0 && statusLines}
    <View style={glyphs.length ? { borderTopWidth: 1, borderTopColor: c.border } : undefined}>
      {foldedFacts(p, detail, row.me ?? []).map(f => {
        const on = showing(f.id);
        return <View key={f.id} style={{ borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Pressable accessibilityRole="button" aria-expanded={on} accessibilityState={{ expanded: on }} accessibilityLabel={`${f.label}: ${f.text}`}
            onPress={() => { if (on && ctx.picking === row.key && f.id === "reviewers") ctx.setPicking(null); setOpened(on ? null : f.id); }}
            style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 32, paddingHorizontal: 2, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
            <Icon name={on ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
            <Text style={{ width: compact ? 82 : 76, color: c.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>{f.label}</Text>
            <Text numberOfLines={1} style={[t.meta, { flex: 1, color: c.foreground }]}>{f.text}</Text>
          </Pressable>
          {on && <View style={{ paddingLeft: 23, paddingRight: 2, paddingBottom: 10, paddingTop: 2 }}>{blocks[f.id]}</View>}
        </View>;
      })}
    </View>
    {canAuto && <View style={{ alignSelf: "flex-start" }}><Switch theme={theme} compact={compact} label="Merge when ready" value={p.autoMerge} onChange={on => ctx.act(on ? "auto_merge" : "auto_merge_off", [row.key])} /></View>}
  </View>;
  return <View style={{ gap: 18 }}>
    <Block theme={theme} label="Status">
      {statusLines}
      {canAuto && <View style={{ alignSelf: "flex-start" }}><Switch theme={theme} label="Merge when ready" value={p.autoMerge} onChange={on => ctx.act(on ? "auto_merge" : "auto_merge_off", [row.key])} hint={`${changeNoun([p.repo]).site} merges it once checks and reviews pass.`} /></View>}
    </Block>
    {blocks.checks && <Block theme={theme} label="Checks">{blocks.checks}</Block>}
    <Block theme={theme} label="Reviewers" action={<IconButton theme={theme} compact={compact} icon="RefreshCw" label={`Read ${changeNoun([p.repo]).site} again`} tooltip spinning={ctx.refreshing} disabled={ctx.refreshing} onPress={ctx.refresh} />}>{blocks.reviewers}</Block>
    <DetailFacts ctx={ctx} detail={detail} />
    {!!p.labels?.length && <Block theme={theme} label="Labels">
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{p.labels.map(l => <View key={l} style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1, borderColor: c.border }}><Text style={{ color: c.foreground, fontSize: 12 }}>{l}</Text></View>)}</View>
    </Block>}
  </View>;
}

function People({ theme, repo, people, t }: { theme: Theme; repo: string | null; people: { login: string; name?: string }[]; t: ReturnType<typeof text> }) {
  return <View style={{ gap: 6 }}>{people.map(a => <View key={a.login} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
    <Disc theme={theme} name={a.name ?? a.login} login={a.login} repo={repo} size={20} />
    <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>{a.name ?? a.login}</Text>
  </View>)}</View>;
}

/** Checks: the bar, the failed ones by name, and View all (every check in place from the pane's read, else the forge's tab). */
function ChecksFacts({ ctx, row, detail, compact }: { ctx: FactsCtx; row: Row; detail: PrDetail | undefined; compact: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr; const ck = p.checks;
  const total = Math.max(1, ck.passed + ck.failed + ck.running);
  const [all, setAll] = useKept(`prs:${row.key}:checks-all`, false);
  const listed = detail?.checks.length ? checksInOrder(detail.checks) : null;
  const more = detail ? detail.checksTotal - detail.checks.length : 0;
  // View all is the fold; opened, the rows page through the shared list (every list that grows draws one page at a time).
  const paged = usePagedList({ items: listed ?? [], resetKey: row.key, theme, compact, noun: "checks" });
  const site = changeNoun([p.repo]).site;
  const ink = (s: PrCheck["state"]) => s === "failed" ? c.statusDanger : s === "passed" ? c.statusSuccess : c.foregroundMuted;
  const icon = (s: PrCheck["state"]) => s === "failed" ? "CircleX" : s === "passed" ? "CircleCheck" : s === "running" ? "LoaderCircle" : "CircleMinus";
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: withAlpha(c.foregroundMuted, 0.18) }}>
      <View style={{ flex: ck.passed / total, backgroundColor: c.statusSuccess }} /><View style={{ flex: ck.failed / total, backgroundColor: c.statusDanger }} /><View style={{ flex: ck.running / total, backgroundColor: withAlpha(c.foregroundMuted, 0.5) }} />
    </View>
    <Text style={t.meta}>{checksWords(ck)}</Text>
    {all && listed && <View accessibilityLabel="Every check" style={{ gap: 2 }}>
      {paged.shown.map((k, i) => <Pressable key={`${k.name}-${(paged.info?.from ?? 0) + i}`} accessibilityRole={k.url ? "link" : undefined} disabled={!k.url} onPress={() => k.url && ctx.openLink(k.url)}
        accessibilityLabel={`${k.name}, ${k.state}`}
        style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 6, minHeight: compact ? 40 : 24, borderRadius: 4, backgroundColor: hovered(state) && k.url ? c.surface1 : "transparent" })}>
        <Icon name={icon(k.state) as never} size={13} color={ink(k.state)} />
        <Text numberOfLines={1} style={[t.meta, { flex: 1, color: k.state === "failed" ? c.statusDanger : c.foreground }]}>{k.name}</Text>
        {k.url && <Icon name="ExternalLink" size={11} color={c.foregroundMuted} />}
      </Pressable>)}
      {paged.footer}
      {more > 0 && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(checksUrl(p))}
        style={state => ({ ...focusRing(focused(state), c, true), alignSelf: "flex-start", minHeight: compact ? 44 : 22, justifyContent: "center" })}>
        <Text style={{ color: c.accent, fontSize: 12.5 }}>{`${more} more on ${site}`}</Text>
      </Pressable>}
    </View>}
    <Pressable accessibilityRole={listed ? "button" : "link"} aria-expanded={listed ? all : undefined}
      onPress={() => listed ? setAll(!all) : ctx.openLink(checksUrl(p))}
      style={state => ({ ...focusRing(focused(state), c, true), alignSelf: "flex-start", minHeight: compact ? 44 : 22, justifyContent: "center" })}>
      <Text style={{ color: c.accent, fontSize: 12.5 }}>{listed ? all ? "Show fewer" : `View all ${detail!.checksTotal}` : `View all on ${site}`}</Text>
    </Pressable>
  </View>;
}

/** Reviewers: people and bots with their state, Add (the picker in place) on the developer's own PR. */
function ReviewersFacts({ ctx, row, detail, compact, folded }: { ctx: FactsCtx; row: Row; detail: PrDetail | undefined; compact: boolean; folded: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr;
  const picking = ctx.picking === row.key;
  return <View style={{ gap: 6 }}>
    {p.reviewers.length ? p.reviewers.map(r => <View key={r.login} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Disc theme={theme} name={r.name ?? r.login} login={r.login} repo={p.repo} size={20} mark={r.state} team={r.team} />
      <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>{reviewerName(r, row.me ?? [])}{r.bot ? <Text style={{ color: c.foregroundMuted }}> · bot</Text> : null}</Text>
      {/* The decision's own reviewers show no state word: Status already says it with who (reviewWords). */}
      {reviewerStateWord(r, p) && <Text style={{ flexShrink: 0, color: r.state === "approved" ? c.statusSuccess : r.state === "changes" ? warnInk(c) : c.foregroundMuted, fontSize: 12 }}>{reviewerStateWord(r, p)}</Text>}
    </View>) : <Text style={t.meta}>Nobody asked yet</Text>}
    {picking && <ReviewerPicker key={row.key} repo={p.repo} author={p.author.login} theme={theme} compact={compact} busy={ctx.outcomes[row.key]?.phase === "running"}
      onCancel={() => ctx.setPicking(null)} onRequest={(picked, remember) => ctx.pickReviewers(row.key, picked, remember)} />}
    {!picking && <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {canAddReviewers(row) && <SmallButton theme={theme} compact={compact} title="Add" icon="UserPlus" kind="secondary" disabled={ctx.outcomes[row.key]?.phase === "running"} onPress={() => ctx.setPicking(row.key)} />}
      {folded && <SmallButton theme={theme} compact={compact} title="Refresh" icon="RefreshCw" kind="secondary" spinning={ctx.refreshing} disabled={ctx.refreshing} onPress={ctx.refresh} />}
    </View>}
  </View>;
}

/** Linked: the issues the PR is about (invariant 376), each opening where it lives; one nobody located is plain words. */
function LinkedFacts({ ctx, detail, compact }: { ctx: DetailCtx; detail: PrDetail | undefined; compact: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const items = detail?.linked ?? [];
  if (!items.length) return <Text style={t.meta}>Nothing linked</Text>;
  // Colour carries meaning (DESIGN.md): done is green, anything else pending; never the merged purple.
  const tone = (x: PrIssue["tone"]) => toneInk(c, issueTone(x));
  return <View style={{ gap: 4 }}>{items.map(issue => <Pressable key={issue.key} accessibilityRole={issue.url ? "link" : undefined} disabled={!issue.url} onPress={() => issue.url && ctx.openLink(issue.url)}
    accessibilityLabel={[issue.key, issue.title, issue.status].filter(Boolean).join(", ")}
    style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 26, borderRadius: 4, backgroundColor: hovered(state) && issue.url ? c.surface1 : "transparent" })}>
    <Icon name={issue.kind === "issue" ? "CircleDot" : "SquareKanban"} size={13} color={tone(issue.tone)} />
    <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>
      <Text style={{ color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>{issueRef(issue)}</Text>
      {issue.title ? <RichText plain>{` ${issue.title}`}</RichText> : null}
    </Text>
    {issue.status && <Text style={{ color: tone(issue.tone), fontSize: 12 }}>{issueStateWord(issue.status)}</Text>}
  </Pressable>)}</View>;
}
