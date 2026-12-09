import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PRS_KEY } from "./prs-entry";
import { Pressable, Text } from "./text";
import { Button, errorText, SubmitScope, text, focusRing, type Theme } from "./kit";
import { isLight, withAlpha } from "./theme";
import { RichText } from "./rich-text";
import { changeNoun, forgeOf } from "../shared/forge";
import { prDetailRpc, prImageRpc, prPatchRpc, prThreadRpc } from "../shared/contracts";
import { Field } from "./field";
import { useKept } from "./kept";
import {
  ago, bodyMarkdown, conversation, conversationCount, initials, threadRefusal, threadWhere, fileName, patchLines, patchGutter, gutterDigits, hangingIndent, PATCH_LINES,
  type PrDetail, type PrFile, type PatchLine, type Reviewer, type ReviewThread, type ThreadAction,
} from "../shared/pr-inbox";
import type { PrSubject } from "../shared/pr-subject";

/**
 * One PR's detail (invariant 377, `one-pr-detail`): its description, conversation and changed files beside (or, in a
 * narrow box, under) the facts its caller draws. The Pull requests page's pane (client/prs.tsx) and the workspace
 * view's PR sheet (client/pr-sheet.tsx) draw this one component from the one read, `follow.pr-detail`, made only while
 * it is on screen (invariants 328, 329, 331). Each caller brings its own facts and actions: the page its status glyphs
 * and row actions, the sheet its workspace's checks, repairs and merge controls.
 */
export type DetailCtx = { theme: Theme; compact: boolean; now: number; openLink: (url: string) => void };
export type Description = { enabled: boolean; body: string | null; loading: boolean; error: unknown; detail: PrDetail | undefined; queryKey: readonly unknown[] };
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
export function PrDetailBody({ ctx, s, description, facts, rail, anchors, initialWidth = 0 }: { ctx: DetailCtx; s: PrSubject; description: Description; facts: (wide: boolean) => ReactNode; rail?: ReactNode; anchors?: DetailAnchors;
  /** The box's width before it lays out (the pane's split), so a wide pane doesn't draw folded first. */ initialWidth?: number }) {
  const { theme, compact } = ctx; const c = theme.colors; const t = text(c, compact);
  const [w, setW] = useState(initialWidth);
  const wide = !compact && w >= WIDE_DETAIL;
  const github = forgeOf(s.repo) === "github";
  const reading = description.enabled ? <View style={{ flex: 1, minWidth: 0, maxWidth: 760, gap: 18 }}>
    <View ref={anchors?.description} collapsable={false}><Block theme={theme} label="Description">
      {description.body ? <RichText markdown={c} style={t.body}>{bodyMarkdown(description.body)}</RichText>
        : description.loading ? <Text style={[t.body, { color: c.foregroundMuted }]}>Reading the description…</Text>
        : description.error ? <Text style={[t.body, { color: c.statusDanger }]}>{`Couldn't read the description: ${errorText(description.error)}`}</Text>
        : <Text style={[t.body, { color: c.foregroundMuted }]}>No description.</Text>}
    </Block></View>
    {/* Threads and files are GitHub's only for now: a merge request's detail has its description (absent, not empty). */}
    {description.detail && github && <View ref={anchors?.conversation} collapsable={false}><Conversation ctx={ctx} s={s} detail={description.detail} queryKey={description.queryKey} /></View>}
    {description.detail && github && <View ref={anchors?.files} collapsable={false}><Files ctx={ctx} s={s} detail={description.detail} queryKey={description.queryKey} /></View>}
  </View> : null;
  const beside = wide && !!reading;
  return <View testID="follow-up-pr-detail" style={{ gap: 16 }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
    {!beside && facts(wide)}
    {rail}
    {beside ? <View style={{ flexDirection: "row", gap: 24, alignItems: "flex-start" }}>{reading}<View style={{ width: FACTS_W }}>{facts(true)}</View></View> : reading}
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
  const detail = useQuery({ queryKey, queryFn: () => read({ key: s.key }), staleTime: 5 * 60_000, enabled });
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
  return { enabled, body, loading: enabled && detail.isPending, error: detail.error, detail: detail.data, queryKey };
}

// ---------- the pane's conversation (invariants 329, 330) ----------

export const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

/**
 * The PR's review threads, from the pane's one read (invariant 329): open ones first, oldest first, each with Reply and
 * Resolve; resolved ones fold. A write updates the read in place (no read again), and the list reads again for its
 * threads column. Resolve and Unresolve move the thread at once and move it back with a toast if GitHub refuses.
 */
export function Conversation({ ctx, s, detail, queryKey }: { ctx: DetailCtx; s: PrSubject; detail: PrDetail; queryKey: readonly unknown[] }) {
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
  if (!detail.threads.length) return null;
  return <View accessibilityLabel="Conversation" testID="follow-up-pr-conversation" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Conversation</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{conversationCount(detail.threads, detail.threadsTotal)}</Text>
    </View>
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

/** Description · Conversation 4 · Files 7, held at the pane's top while it scrolls; each jumps to its section. */
export function AnchorLine({ ctx, detail, onJump }: { ctx: DetailCtx; detail: PrDetail; onJump: (to: Anchor) => void }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const open = conversation(detail.threads).open.length;
  const items: { to: Anchor; label: string; count?: number }[] = [
    { to: "description", label: "Description" },
    ...(detail.threads.length ? [{ to: "conversation" as const, label: "Conversation", count: open }] : []),
    ...(detail.files.length ? [{ to: "files" as const, label: "Files", count: detail.filesTotal || detail.files.length }] : []),
  ];
  return <View accessibilityRole="toolbar" accessibilityLabel="Jump to" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 2, minHeight: ANCHOR_H, paddingHorizontal: compact ? 12 : 16, backgroundColor: c.surface0, borderBottomWidth: 1, borderBottomColor: c.border }}>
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
  const total = detail.filesTotal || detail.files.length;
  return <View accessibilityLabel="Files" testID="follow-up-pr-files" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Files</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`${total} · `}<Text style={{ color: c.statusSuccess }}>{`+${s.additions ?? detail.files.reduce((n, f) => n + f.additions, 0)}`}</Text>{" "}<Text style={{ color: c.statusDanger }}>{`−${s.deletions ?? detail.files.reduce((n, f) => n + f.deletions, 0)}`}</Text></Text>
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
        <Disc theme={theme} name={m.name ?? m.author} size={20} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>{m.name ?? m.author}<Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{` · ${ago(now - m.at)}`}</Text></Text>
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

export function Block({ theme, label, children }: { theme: Theme; label: string; children: ReactNode }) {
  const c = theme.colors;
  return <View style={{ gap: 8 }}>
    <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>{label}</Text>
    {children}
  </View>;
}

export function Disc({ theme, name, size, mark, team }: { theme: Theme; name: string; size: number; mark?: Reviewer["state"]; team?: boolean }) {
  const c = theme.colors;
  const markColor = mark === "approved" ? c.statusSuccess : mark === "changes" ? c.statusWarning : mark === "commented" ? c.foregroundMuted : null;
  return <View style={{ width: size, height: size }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.14 : 0.22) }}>
      {team ? <Icon name="Users" size={Math.round(size * 0.55)} color={c.foregroundMuted} /> : <Text style={{ color: c.foreground, fontSize: Math.max(8, Math.round(size * 0.42)), fontWeight: "600", letterSpacing: -0.2 }}>{initials(name)}</Text>}
    </View>
    {mark && <View style={{ position: "absolute", right: -2, bottom: -2, width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: c.surface0, backgroundColor: markColor ?? c.surface0, ...(markColor ? {} : { borderColor: c.foregroundMuted, borderWidth: 1.5 }) }} />}
  </View>;
}


