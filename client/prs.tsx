import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { markPrsShown, notePrsNoun, PRS_KEY } from "./prs-entry";
import { useFeatureOn } from "./features";
import { Pressable, Text } from "./text";
import { Button, errorText, IconButton, SubmitScope, Switch, bottomInset, text, focusRing, rowDomId, useNow, type Theme } from "./kit";
import { focusRow, useListKeys } from "./list-keys";
import { KeysSheet } from "./catch-up";
import { extendSelection, keyBatch, keyTargets, nextSectionKey, prsKey, prsKeysSheet } from "../shared/prs-keys";
import { isLight, mergedColor, withAlpha, type Colors } from "./theme";
import { ResizableSplit } from "./split";
import { RichText } from "./rich-text";
import { useOpenLink } from "./open-link";
import { PagedRows, usePagedList } from "./paged-list";
import { useHoverWithin } from "./hover-within";
import { changeNoun, forgeOf, numberOfKey, parsePrKey, refOf, prRef } from "../shared/forge";
import { prBatchRpc, prDetailRpc, prImageRpc, prInboxRpc, prPatchRpc, prSeenRpc, prThreadRpc, setPrSectionsRpc } from "../shared/contracts";
import { Field } from "./field";
import { copyText } from "@getpaseo/plugin/client/ui";
import { RowMenu, useRowMenuTrigger, type DomNode, type MenuAnchor, type RowMenuOpen } from "./row-menu";
import { runPrAction, runSectionAction } from "./row-actions";
import { applySectionOp, checkSection, SECTION_WORDS, sectionMenu, type SectionOp } from "../shared/pr-sections";
import { Modal } from "@getpaseo/plugin/client/ui";
import { DialogFrame } from "./dialog-frame";
import { pushToast, runAction } from "./toast-store";
import { ToastHost } from "./toasts";
import { UNDO_MS, undoToast } from "../shared/pr-undo";
import { openNew } from "./new";
import { ReviewerPicker, reviewerSettingsKey } from "./reviewers";
import { setReviewerConfig } from "../shared/reviewers";
import { prRowMenu, retryReviewers, sendWords, stackLines } from "../shared/pr-menu";
import { saveReviewersRpc } from "../shared/contracts";
import type { RowMenuItem } from "../shared/row-menu";
import type { Workstream } from "../shared/home";
import { useKept } from "./kept";
import {
  ago, age, batchOf, bodyMarkdown, forgeActs, pageNoun, buildInbox, conversation, conversationCount, countLine, initials, mergeState, outcomeWord, pageColumns, pageOffered, paneFacts, prKey, PREVIEW, railPill, refusedLine,
  canAddReviewers, issueRef, type FoldedFact, checksInOrder, checksUrl, checksWords, editLink, foldedFacts, type PrCheck, type PrIssue,
  reviewersBesideWords, threadRefusal, threadWhere, type ReviewThread, type ThreadAction, fileName, patchLines, patchGutter, gutterDigits, hangingIndent, PATCH_LINES, type PrFile, type PatchLine,
  rowLabel, CUSTOM_MAX, SORTS, statusGlyphs, threadsTone, threadsWords, type Action, type BatchKind, type Column, type Glyph, type Inbox, type InboxPr,
  type Outcome, type PageNoun, type PrDetail, type PrInboxView, type PrSections, type Reviewer, type Row, type Section, type SectionPref, type Tone,
} from "../shared/pr-inbox";

/**
 * The Pull requests page (screen `prs`, docs/prs.md#the-pull-requests-page). Every open PR the developer is on, in
 * sections by what each needs from them (shared/pr-inbox.ts decides the section, word, columns and actions), with the
 * PR open in a pane beside the list. It reads `follow.pr-inbox` while on screen (every 60 s, never while hidden or
 * off: invariant 328) and acts through `follow.pr-batch`, the same path as `pr_batch` (invariant 327).
 */
export type PrsParams = { item?: string; view?: string; repo?: string };
export type PrsDeps = {
  openPr?: (key: string) => void; openSettings?: () => void; onView?: (view: "list" | "stats") => void;
  openWorkspace?: (workspaceId: string) => void;
};

const WIDE_LIST = 900;
const WIDE_PANE = 720;
const COLUMN_W = 200;
/** The pane opens wide enough for its facts column (WIDE_PANE) when the list keeps 380 px, else half. */
const paneFraction = (total: number) => total >= WIDE_PANE + 380 ? Math.min(0.7, Math.max(0.5, (WIDE_PANE + 2) / total)) : 0.5;
const FACTS_W = 280;
const POLL_MS = 60_000;
/** How soon the page reads again while the worker's search runs. */
const READING_MS = 1_500;
/** At most this many signed images load in one description. */
const IMAGES_MAX = 12;

const toneInk = (c: Colors, t: Tone) => t === "danger" ? c.statusDanger : t === "warning" ? warnInk(c) : t === "approved" ? c.statusSuccess : t === "merged" ? mergedColor(c) : c.foregroundMuted;
/** Amber text on a light page needs a darker ink to read (DESIGN.md's readable rule). */
const warnInk = (c: Colors) => isLight(c) ? "#a15c00" : c.statusWarning;
const hovered = (s: unknown) => !!(s as { hovered?: boolean }).hovered;
const focused = (s: unknown) => (s as { focused?: boolean }).focused;

/** The page's outcome words take the actions a row shows; Undo's two (draft, auto_merge_off) read as their opposite's. */
const OUTCOME_ACTION: Record<string, Action | undefined> = { approve: "approve", merge: "merge", add_reviewers: "add_reviewers", auto_merge: "auto_merge", ready: "ready" };
function toOutcome(key: string, o: PrInboxView["outcomes"][string]): Outcome | null {
  const action = OUTCOME_ACTION[o.action];
  if (!action) return null;
  if (o.state === "running") return { action, phase: "running" };
  if (o.state === "submitted") return { action, phase: "done" };
  return { action, phase: "failed", reason: o.result || (o.state === "uncertain" ? `${changeNoun([parsePrKey(key)?.repo ?? ""]).site} didn't confirm it` : undefined) };
}

/** The page's read, shared with the sidebar row's badge (one key). */
function useInboxRead(on: boolean) {
  const read = useRpc(prInboxRpc);
  // The worker never waits on GitHub: while its search runs (`reading`) the page reads again shortly.
  return useQuery({ queryKey: PRS_KEY, queryFn: () => read({}), enabled: on, refetchInterval: q => q.state.data?.reading ? READING_MS : POLL_MS, refetchIntervalInBackground: false, staleTime: 30_000, placeholderData: prev => prev });
}

export function PrsPage({ theme, compact, params, deps, stats }: { theme: Theme; compact: boolean; params: PrsParams; deps: PrsDeps;
  /** The Stats view's body (StatsPage, embedded), drawn under the page header when `params.view` is "stats". */ stats?: ReactNode }) {
  const c = theme.colors;
  const on = useFeatureOn("prs");
  const view: "list" | "stats" = params.view === "stats" ? "stats" : "list";
  const query = useInboxRead(on && view === "list");
  const cache = useQueryClient();
  const toast = useToast();
  const readFresh = useRpc(prInboxRpc);
  const batch = useRpc(prBatchRpc);
  const seenRpc = useRpc(prSeenRpc);
  const saveSections = useRpc(setPrSectionsRpc);
  const openLink = useOpenLink();
  const now = useNow(30_000);
  useEffect(() => markPrsShown(), []);
  // Esc on the Stats view goes back to the list where it was (web).
  useEffect(() => {
    if (view !== "stats" || Platform.OS !== "web") return;
    const onKey = (e: { key: string }) => { if (e.key === "Escape") deps.onView?.("list"); };
    const d = (globalThis as { document?: { addEventListener(t: string, f: (e: { key: string }) => void): void; removeEventListener(t: string, f: (e: { key: string }) => void): void } }).document;
    d?.addEventListener("keydown", onKey); return () => d?.removeEventListener("keydown", onKey);
  }, [view, deps]);
  const [repo, setRepo] = useState<string | null>(params.repo ?? null);
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(params.item ?? null);
  const [selecting, setSelecting] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [pending, setPending] = useState<Record<string, Outcome>>({});
  const [refreshing, setRefreshing] = useState(false);
  /** The keyboard's row (invariant 370): J/K move it, X selects it, M and A act on it when nothing is selected. */
  const [cursor, setCursor] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  /** The row menu open now (invariant 371): its row, where it opens (null: the phone's sheet) and where focus goes back. */
  const [menu, setMenu] = useState<{ key: string; anchor: MenuAnchor; returnTo: DomNode | null; keyboard?: boolean } | null>(null);
  /** Pick reviewers… shows the picker in this PR's pane (kept across the phone's list → PR screen). */
  const [picking, setPicking] = useKept<string | null>("prs:pick-reviewers", null);
  const dispatchOn = useFeatureOn("dispatch");
  const saveReviewers = useRpc(saveReviewersRpc);
  /** Where a range select (⇧J/K, ⇧click) started, and what was selected then. */
  const range = useRef<{ anchor: string; base: string[] } | null>(null);
  const rootRef = useRef<View>(null);
  const v = query.data;
  const inbox = useMemo(() => buildInbox({ prs: v?.prs ?? [], logins: v?.logins ?? [], now, seen: v?.seen, repo, sections: v?.sections, customKeys: v?.customKeys, customErrors: v?.customErrors }), [v, now, repo]);
  useEffect(() => { if (v) notePrsNoun(inbox.noun); }, [v === undefined, inbox.noun.Many]);
  const outcomes = useMemo(() => {
    const out: Record<string, Outcome> = {};
    for (const [k, o] of Object.entries(v?.outcomes ?? {})) { const x = toOutcome(k, o); if (x) out[k] = x; }
    return { ...out, ...pending };
  }, [v, pending]);

  const setView = (next: PrInboxView) => cache.setQueryData(PRS_KEY, next);
  const refresh = () => { setRefreshing(true); readFresh({ fresh: true }).then(setView, e => toast.error(errorText(e))).finally(() => setRefreshing(false)); };
  /** Runs one action on some PRs through follow.pr-batch: the rows read "Approving…" at once, then the server's outcome. */
  /** The logins Pick reviewers… last asked per PR, so Retry asks the same people (never the saved list in their place). */
  const pickedLogins = useRef<Record<string, string[]>>({});
  const act = (action: BatchKind, keys: string[], reviewers?: string[], undoing = false) => {
    if (action === "add_reviewers") for (const k of keys) { if (reviewers?.length) pickedLogins.current[k] = reviewers; else delete pickedLogins.current[k]; }
    const shown = OUTCOME_ACTION[action];
    if (shown) setPending(p => ({ ...p, ...Object.fromEntries(keys.map(k => [k, { action: shown, phase: "running" } as Outcome])) }));
    const clear = () => setPending(p => { const n = { ...p }; for (const k of keys) delete n[k]; return n; });
    batch({ action, keys, ...(reviewers?.length ? { reviewers } : {}) }).then(async r => {
      if (r.refused.length) toast.show(r.refused.length === 1 ? r.refused[0]!.why : `${r.refused.length} weren't changed: ${r.refused[0]!.why}`, { variant: "warning" });
      // Undo (invariant 372): one toast for the whole batch, whose Undo runs the inverse through follow.pr-batch.
      // An Undo's own run offers no Undo of its own.
      const undo = undoing ? null : undoToast(action, r.results);
      if (undo) pushToast("success", undo.message, [{ label: "Undo", onPress: () => { for (const run of undo.runs) act(run.action, run.keys, run.reviewers, true); } }], { durationMs: UNDO_MS, keep: true });
      // The server's outcome (follow.pr-inbox `outcomes`) takes over from the local "running" once it's read.
      await cache.invalidateQueries({ queryKey: PRS_KEY });
      clear();
    }, e => {
      toast.error(errorText(e));
      if (shown) setPending(p => ({ ...p, ...Object.fromEntries(keys.map(k => [k, { action: shown, phase: "failed", reason: errorText(e) } as Outcome])) }));
    });
  };
  const markSeen = (key: string) => {
    const row = inbox.rows.get(key);
    if (!row || !row.unread || !v) return;
    setView({ ...v, seen: { ...v.seen, [key]: row.pr.updatedAt } });
    seenRpc({ key, updatedAt: row.pr.updatedAt }).catch(() => undefined);
  };
  /**
   * One section edit (invariant 375): the gear, Add section and a card's fold all send the whole new value through
   * follow.set-pr-sections, which set_pr_sections runs with plan → confirm. Shown at once; a refusal puts it back.
   */
  const editSections = (op: SectionOp) => {
    if (!v) return;
    let next: PrSections;
    try { next = applySectionOp(v.sections, op); } catch (e) { toast.error(errorText(e)); return; }
    setView({ ...v, sections: next });
    saveSections(next).then(saved => { const now = cache.getQueryData<PrInboxView>(PRS_KEY); if (now) setView({ ...now, sections: saved }); },
      e => { toast.error(errorText(e)); void cache.invalidateQueries({ queryKey: PRS_KEY }); });
  };
  const savePref = (id: string, patch: SectionPref) => editSections({ op: "pref", id, patch });
  /** The gear open now: its section, where it opens (null: the phone's sheet) and where focus goes back. */
  const [gear, setGear] = useState<{ id: string; anchor: MenuAnchor; returnTo: DomNode | null } | null>(null);
  /** The section form: Add section (no id), or Rename… / Edit filter… on a custom one. */
  const [form, setForm] = useState<{ id?: string; field: "name" | "filter" } | null>(null);
  const toggle = (key: string) => {
    const next = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key];
    setSelected(next); setCursor(key); range.current = { anchor: key, base: next };
  };
  const clearSelection = () => { setSelected([]); range.current = null; };
  const openRow = (key: string) => { setCursor(key); markSeen(key); if (compact && deps.openPr && !params.item) deps.openPr(key); else setOpen(key); };
  // The rows as the list draws them (folds and pages are the sections' own), read at the key press or click.
  const drawn = (): { key: string; section: string }[] => {
    const root = rootRef.current as unknown as { querySelectorAll?(s: string): Iterable<{ getAttribute(n: string): string | null }> } | null;
    // A PR in a custom section is drawn twice; the walk takes it where it is first drawn.
    const seen = new Set<string>();
    return [...(root?.querySelectorAll?.("[data-pr-key]") ?? [])].map(el => ({ key: el.getAttribute("data-pr-key") ?? "", section: el.getAttribute("data-pr-section") ?? "" })).filter(r => r.key && !seen.has(r.key) && !!seen.add(r.key));
  };
  /** ⇧click or ⇧J/K: every row from where the range started to `to`, on top of what was selected then. */
  const extendTo = (to: string, order: readonly string[] = drawn().map(r => r.key)) => {
    const start = range.current ?? { anchor: cursor && order.includes(cursor) ? cursor : to, base: selected };
    range.current = start;
    setSelected(extendSelection({ order, base: start.base, anchor: start.anchor, to }));
    setCursor(to);
  };
  const running = (k: string) => outcomes[k]?.phase === "running";
  const targets = keyTargets(selected, cursor && inbox.rows.has(cursor) ? cursor : null);
  const keyMerge = keyBatch("merge", targets, inbox, running);
  const keyApprove = keyBatch("approve", targets, inbox, running);
  const ctx: RowCtx = {
    theme, compact, now, inbox, selected, outcomes, open, selecting: selecting || selected.length > 0, toggle, openRow, act, savePref,
    openGear: (id, anchor, returnTo) => setGear({ id, anchor: compact ? null : anchor, returnTo }), gearId: gear?.id ?? null,
    addSection: canAddSection(inbox, v?.sections) ? () => setForm({ field: "name" }) : null,
    editFilter: id => setForm({ id, field: "filter" }),
    openLink, openWorkspace: deps.openWorkspace, cursor, extendTo,
    retry: (row, action) => action === "add_reviewers" ? act("add_reviewers", [row.key], retryReviewers(action, pickedLogins.current[row.key])) : runPrimary(ctx, row, action),
    dispatchOn, menuKey: menu?.key ?? null,
    openMenu: (key, anchor, returnTo, keyboard) => setMenu({ key, anchor: compact ? null : anchor, returnTo, keyboard }),
    picking, setPicking,
    refresh: () => { refresh(); void cache.invalidateQueries({ queryKey: ["follow-up", "pr-detail"] }); }, refreshing: refreshing || !!v?.reading,
    pickReviewers: (key, reviewers, remember) => {
      setPicking(null);
      const repo = parsePrKey(key)?.repo;
      // Remember's saved list is what the next picker starts from, so the cache takes the reply (as Settings' list does).
      if (remember && repo) saveReviewers({ repo, reviewers }).then(data => { cache.setQueryData(reviewerSettingsKey, data); setReviewerConfig(data.config); }, e => toast.error(errorText(e)));
      act("add_reviewers", [key], reviewers.map(r => r.login));
    },
  };
  /** The open menu's items and what each runs: the page's own paths (follow.pr-batch, the pane, Dispatch's form). */
  const menuRow = menu ? inbox.rows.get(menu.key) ?? null : null;
  const menuItems = menuRow ? prRowMenu({ row: menuRow, workspace: !!menuRow.pr.workspace && !!deps.openWorkspace, dispatch: dispatchOn }) : [];
  const pickItem = (item: RowMenuItem) => {
    const row = menuRow; if (!row) return;
    void runPrAction(item, {
      url: row.pr.url, title: row.pr.title, openLink,
      openWorkspace: row.pr.workspace && deps.openWorkspace ? () => deps.openWorkspace!(row.pr.workspace!) : undefined,
      act: action => act(action, [row.key]),
      pickReviewers: () => { setPicking(row.key); openRow(row.key); },
    });
  };
  const menuOpen: RowMenuOpen | null = menuRow && menuItems.length ? { s: { key: menuRow.key, title: menuRow.pr.title } as unknown as Workstream, anchor: menu!.anchor, sections: [{ key: "pr", items: menuItems }], returnTo: menu!.returnTo, keyboard: menu!.keyboard } : null;
  const gearSection = gear ? inbox.sections.find(s => s.id === gear.id) ?? null : null;
  const customs = inbox.sections.filter(s => s.custom);
  const gearItems = gearSection ? sectionMenu(gearSection, gearSection.custom ? { index: customs.indexOf(gearSection), of: customs.length } : null) : [];
  const gearOpen: RowMenuOpen | null = gearSection && gear ? { s: { key: gearSection.id, title: gearSection.name } as unknown as Workstream, anchor: gear.anchor, sections: [{ key: "section", items: gearItems }], returnTo: gear.returnTo } : null;
  const rowMenu = menuOpen ? <RowMenu menu={menuOpen} theme={theme} onClose={() => setMenu(null)} onPick={pickItem} />
    : gearOpen ? <RowMenu menu={gearOpen} theme={theme} onClose={() => setGear(null)} onPick={item => {
      const s = gearSection!;
      void runSectionAction(item, { id: s.id, customId: s.custom?.id, edit: editSections, form: field => setForm({ id: s.custom?.id, field }) });
    }} /> : null;
  const formDialog = form && v ? <SectionForm theme={theme} compact={compact} sections={v.sections} id={form.id} field={form.field} mixed={inbox.repos.some(r => forgeOf(r) !== "github")}
    onClose={() => setForm(null)} onSave={op => { editSections(op); setForm(null); }} /> : null;
  const listOn = on && view === "list" && !compact && !!v && pageOffered(v);
  // The page's keys (desktop web, invariant 370): Home's walk (J/K, ↑/↓, Home/End, ↵/O, S) plus the page's own.
  useListKeys({
    enabled: listOn, mode: "select", selectedKey: cursor, claimBody: true,
    order: () => drawn().map(r => r.key),
    scope: () => rootRef.current as unknown as { contains(n: unknown): boolean } | null,
    // With the pane open it follows the cursor, as Home's detail pane does.
    onSelect: key => { setCursor(key); if (open) { markSeen(key); setOpen(key); } },
    onOpen: key => openRow(key),
    onKeys: () => setKeysOpen(o => !o),
    reveal: () => undefined,
    onExtra: (e, { focused: at }) => {
      const k = prsKey(e, false);
      if (!k) return false;
      const from = at ?? (cursor && drawn().some(r => r.key === cursor) ? cursor : null);
      const root = rootRef.current as unknown as { querySelector(s: string): { focus(o?: object): void } | null };
      switch (k) {
        case "extend-next": case "extend-prev": {
          const order = drawn().map(r => r.key);
          if (!order.length) return false;
          const i = from ? order.indexOf(from) : -1;
          const to = order[Math.max(0, Math.min(order.length - 1, i < 0 ? 0 : i + (k === "extend-next" ? 1 : -1)))]!;
          if (!range.current && from) range.current = { anchor: from, base: selected };
          extendTo(to, order);
          focusRow(root, to, () => undefined);
          return true;
        }
        case "section": {
          const to = nextSectionKey(drawn(), from);
          if (!to) return false;
          setCursor(to); if (open) { markSeen(to); setOpen(to); }
          focusRow(root, to, () => undefined);
          return true;
        }
        case "select": if (!from || e.repeat) return false; toggle(from); return true;
        case "merge": case "approve": {
          const b = k === "merge" ? keyMerge : keyApprove;
          if (!b || e.repeat) return false;
          act(b.action, b.keys);
          if (selected.length) clearSelection();
          return true;
        }
        case "esc":
          if (open) { setOpen(null); if (from) focusRow(root, from, () => undefined); return true; }
          if (selected.length) { clearSelection(); return true; }
          return false;
      }
    },
  });
  const sheet = keysOpen && listOn ? <KeysSheet theme={theme} label={`${inbox.noun.Many} keys`} keyWidth={84} onClose={() => setKeysOpen(false)} sections={prsKeysSheet({
    rows: drawn().length || [...inbox.rows.values()].length, sections: new Set(drawn().map(r => r.section)).size, pane: !!open, selected: selected.length,
    merge: keyMerge, approve: keyApprove, cursor,
  })} /> : null;

  // The phone's PR screen (params.item): the host's ← returns to the list.
  useEffect(() => { if (compact && params.item) markSeen(params.item); }, [compact, params.item, v === undefined]);

  const toasts = <ToastHost theme={theme} compact={compact} />;
  const header = <PageHeader ctx={ctx} view={view} meta={metaLine(v, now, inbox.noun)} warn={!!v?.error || !!v?.waitUntil} repo={repo} onRepo={setRepo} deps={deps}
    selecting={selecting} onSelecting={() => { setSelecting(s => !s); clearSelection(); }} refreshing={refreshing || !!v?.reading} onRefresh={refresh} onKeys={listOn && Platform.OS === "web" ? () => setKeysOpen(o => !o) : undefined} />;
  if (view === "stats") return <View style={{ flex: 1, backgroundColor: c.surface0 }}>{header}<View style={{ flex: 1 }}>{stats}</View></View>;
  if (!on) return <View style={{ flex: 1, backgroundColor: c.surface0 }}>{header}<OffPage theme={theme} compact={compact} noun={inbox.noun} onSettings={deps.openSettings} /></View>;
  if (v && !pageOffered(v)) return <View style={{ flex: 1, backgroundColor: c.surface0 }}>{header}<NothingToList theme={theme} compact={compact} noun={inbox.noun} /></View>;
  if (!v || (v.at === null && v.reading)) return <View style={{ flex: 1, backgroundColor: c.surface0 }}>{header}
    {query.error && !v ? <Text style={[text(c, compact).body, { color: c.statusDanger, padding: 20 }]}>{`Couldn't read your ${inbox.noun.many}: ${errorText(query.error)}`}</Text>
      : <Text style={[text(c, compact).meta, { padding: 20 }]}>{`Reading your ${inbox.noun.many} from ${inbox.noun.site}…`}</Text>}
  </View>;

  if (compact && params.item) {
    const row = inbox.rows.get(params.item);
    return <View style={{ flex: 1, backgroundColor: c.surface0 }}>
      {row ? <PrPane ctx={ctx} row={row} width={390} phone onSwitch={k => deps.openPr?.(k)} /> : <Text style={[text(c, true).body, { padding: 16 }]}>{`This ${inbox.noun.short} isn't in your list any more.`}</Text>}
      {rowMenu}
      {toasts}
    </View>;
  }

  const empty = inbox.rows.size === 0;
  const paneRow = open && !compact ? inbox.rows.get(open) ?? null : null;
  // Custom sections follow the built-in ones as cards of their own, even empty (their card says why), unless hidden.
  const shownSections = focus ? inbox.sections.filter(s => s.id === focus) : inbox.sections.filter(s => !s.hidden && (builtIn(s) ? s.count : !!s.custom));
  const bar = selected.length > 0 ? <BatchBar ctx={ctx} onClear={() => { clearSelection(); if (compact) setSelecting(false); }} /> : null;
  const focusLine = focus ? <FocusLine theme={theme} compact={compact} name={inbox.sections.find(s => s.id === focus)?.name ?? ""} onClear={() => setFocus(null)} /> : null;

  if (compact) return <View style={{ flex: 1, backgroundColor: c.surface0 }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: bar ? 168 : 48 }}>
      {header}
      {empty ? <EmptyPage theme={theme} compact repos={inbox.repos} noun={inbox.noun} /> : shownSections.map(s => <PhoneSection key={s.id} ctx={ctx} section={s} />)}
      {!empty && !focus && <AddSectionButton ctx={ctx} />}
    </ScrollView>
    {bar && <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface0, paddingHorizontal: 16, paddingTop: 10, ...bottomInset(true) }}>{bar}</View>}
    {rowMenu}
    {formDialog}
    {toasts}
  </View>;

  const list = (narrowCounts: boolean) => <ListColumn ctx={ctx} header={header} bar={bar} empty={empty} counts={narrowCounts} sections={shownSections} focusLine={focusLine}
    add={narrowCounts && !focus} />;
  return <View ref={rootRef} style={{ flex: 1, backgroundColor: c.surface0 }} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
    {paneRow
      ? <ResizableSplit theme={theme} main={list(true)} side={<PrPane ctx={ctx} row={paneRow} width={Math.round(width * paneFraction(width))} onSwitch={k => { markSeen(k); setOpen(k); }} onClose={() => setOpen(null)} />}
        fraction={undefined} defaultFraction={paneFraction(width)} minSide={360} minMain={380} range={[0.3, 0.75]} onCommit={() => undefined} label={`Resize the ${inbox.noun.one} pane`} testID="follow-up-prs-split" />
      : <View style={{ flex: 1, flexDirection: "row" }}>
        {!empty && <SectionsColumn ctx={ctx} focus={focus} onFocus={setFocus} />}
        {list(false)}
      </View>}
    {sheet}
    {rowMenu}
    {formDialog}
    {toasts}
  </View>;
}

const builtIn = (s: Section) => s.id !== "all" && !s.custom;

/** When the list last read GitHub, or why it can't. */
function metaLine(v: PrInboxView | undefined, now: number, noun: PageNoun): string {
  if (!v) return `Reads your open ${noun.shorts} from ${noun.site}`;
  if (v.waitUntil && v.waitUntil > now) return `GitHub limit low · updates again at ${new Date(v.waitUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  // A GitLab host's error already names its host (server/pr-inbox.ts); GitHub's is said here.
  if (v.error) return /^GitLab\b/.test(v.error) ? v.error : `Couldn't read GitHub: ${v.error}`;
  return v.at ? `Updated ${ago(Math.max(0, now - v.at))} ago` : "Not read yet";
}

type RowCtx = {
  theme: Theme; compact: boolean; now: number; inbox: Inbox; selected: string[]; outcomes: Record<string, Outcome>; open: string | null;
  selecting: boolean; toggle: (key: string) => void; openRow: (key: string) => void; act: (action: BatchKind, keys: string[]) => void;
  savePref: (id: string, patch: SectionPref) => void; openLink: (url: string) => void; openWorkspace?: (workspaceId: string) => void;
  /** The keyboard's row (desktop web). */ cursor?: string | null;
  /** ⇧click: select every row from where the range started to this one. */ extendTo?: (key: string) => void;
  /** Dispatch is on: Send to an agent opens its form. */ dispatchOn: boolean;
  /** The row whose menu is open (its ⋯ stays drawn). */ menuKey: string | null;
  /** Opens a row's menu (invariant 371): the ⋯, right-click, the menu key, a long-press. */
  openMenu: (key: string, anchor: MenuAnchor, returnTo: DomNode | null, keyboard?: boolean) => void;
  /** The PR whose pane shows the reviewer picker (Pick reviewers…). */ picking: string | null; setPicking: (key: string | null) => void;
  pickReviewers: (key: string, reviewers: { login: string; name: string | null }[], remember: boolean) => void;
  /** A failed outcome's Retry: the same action, and for Add reviewers the logins Pick reviewers… asked. */
  retry: (row: Row, action: Action) => void;
  /** The pane's Refresh: the page's own fresh read (pr_inbox fresh), and the open PR's pane read again. */
  refresh: () => void; refreshing: boolean;
  /** Opens a section card's gear (invariant 375); the card whose gear is open keeps it drawn. */
  openGear: (id: string, anchor: MenuAnchor, returnTo: DomNode | null) => void; gearId: string | null;
  /** Add section's form, or null at the cap or where custom sections can't search (a GitLab-only page). */ addSection: (() => void) | null;
  /** A refused filter's Edit filter. */ editFilter: (customId: string) => void;
};

/** A press with Shift held (react-native-web hands the DOM event over; native has none). */
const shiftPress = (e: unknown) => !!(e as { nativeEvent?: { shiftKey?: boolean } } | undefined)?.nativeEvent?.shiftKey;
/** The attributes the keyboard walk reads off a row: its id (focus) and its key and section (order, G). */
const rowKeys = (row: Row, section: string) => ({ nativeID: rowDomId(row.key), dataSet: { prKey: row.key, prSection: section } });
/** The keyboard's row: a bar on its left edge, so it reads with focus elsewhere and beside a selection's tint. */
function CursorMark({ ctx, row }: { ctx: RowCtx; row: Row }) {
  if (ctx.compact || ctx.cursor !== row.key) return null;
  return <View testID="follow-up-pr-cursor" pointerEvents="none" style={{ position: "absolute", left: 0, top: 6, bottom: 6, width: 3, borderRadius: 2, backgroundColor: ctx.theme.colors.accent }} />;
}

// ---------- header, sections column, count line ----------

/** The page's two-way switch: the list or Stats (the name follows the forge's noun). */
function ViewSwitch({ theme, compact, noun, view, onView }: { theme: Theme; compact: boolean; noun: string; view: "list" | "stats"; onView?: (v: "list" | "stats") => void }) {
  const c = theme.colors;
  const seg = (v: "list" | "stats", label: string) => <Pressable key={v} accessibilityRole="tab" aria-selected={view === v} accessibilityState={{ selected: view === v }} onPress={() => onView?.(v)}
    style={state => ({ ...focusRing(focused(state), c), minHeight: compact ? 40 : 28, paddingHorizontal: compact ? 14 : 12, justifyContent: "center", borderRadius: 5,
      backgroundColor: view === v ? c.surface0 : hovered(state) ? withAlpha(c.foregroundMuted, 0.08) : "transparent", ...(view === v ? { boxShadow: isLight(c) ? "0px 1px 2px rgba(0,0,0,0.12), 0px 0px 0px 1px rgba(0,0,0,0.06)" : "0px 0px 0px 1px rgba(255,255,255,0.10)" } : {}) } as object)}>
    <Text style={{ color: view === v ? c.foreground : c.foregroundMuted, fontSize: compact ? 14 : 13, fontWeight: view === v ? "600" : "500" }}>{label}</Text>
  </Pressable>;
  return <View accessibilityRole="tablist" style={{ flexDirection: "row", padding: 2, gap: 2, borderRadius: 7, backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.1 : 0.16), alignSelf: "flex-start" }}>
    {seg("list", noun)}{seg("stats", "Stats")}
  </View>;
}

function PageHeader({ ctx, view, meta, warn, repo, onRepo, deps, selecting, onSelecting, refreshing, onRefresh, onKeys }: {
  ctx: RowCtx; view: "list" | "stats"; meta: string; warn: boolean; repo: string | null; onRepo: (r: string | null) => void; deps: PrsDeps;
  selecting: boolean; onSelecting: () => void; refreshing: boolean; onRefresh: () => void;
  /** The keys sheet's way in for the mouse (S from the keyboard), as on Home. */ onKeys?: () => void;
}) {
  const { theme, compact, inbox } = ctx; const c = theme.colors; const t = text(c, compact);
  const noun = inbox.noun.Many;
  const repos = inbox.repos;
  // The picker steps through All and each repository (a menu comes with custom sections' editor).
  const nextRepo = () => { const i = repo ? repos.indexOf(repo) : -1; onRepo(i + 1 < repos.length ? repos[i + 1]! : null); };
  const picker = repos.length > 1 && <Pressable accessibilityRole="button" accessibilityLabel={`Repository: ${repo ?? "All repositories"}`} onPress={nextRepo}
    style={state => ({ ...focusRing(focused(state), c), flexDirection: "row", alignItems: "center", gap: 6, minHeight: compact ? 44 : 30, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
    <Icon name="Folder" size={13} color={c.foregroundMuted} />
    <Text style={t.body}>{repo ?? "All repositories"}</Text>
    <Icon name="ChevronDown" size={12} color={c.foregroundMuted} />
  </Pressable>;
  const metaText = <Text numberOfLines={1} style={[t.meta, { flexShrink: 1 }, warn ? { color: warnInk(c) } : null]}>{meta}</Text>;
  const sw = <ViewSwitch theme={theme} compact={compact} noun={noun} view={view} onView={deps.onView} />;
  if (compact) return <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6, gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{sw}</View>
      {view === "list" && inbox.rows.size > 0 && <Button theme={theme} compact kind="ghost" title={selecting ? "Done" : "Select"} onPress={onSelecting} />}
      <IconButton theme={theme} compact icon="Settings" label={`${noun} settings`} onPress={() => deps.openSettings?.()} />
    </View>
    {view === "list" && (picker ? <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>{picker}{metaText}</View> : metaText)}
  </View>;
  return <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10, gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text accessibilityRole="header" numberOfLines={1} style={[t.headline, { flex: 1, minWidth: 0 }]}>{view === "stats" ? `${noun} · Stats` : noun}</Text>
      {view === "list" && onKeys && <IconButton theme={theme} icon="Keyboard" label="Keys (S)" tooltip onPress={onKeys} />}
      {view === "list" && <IconButton theme={theme} icon="RefreshCw" label={`Read ${inbox.noun.site} now`} tooltip spinning={refreshing} disabled={refreshing} onPress={onRefresh} />}
      <IconButton theme={theme} icon="Settings" label={`${noun} settings`} tooltip onPress={() => deps.openSettings?.()} />
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 12, rowGap: 6 }}>
      {sw}
      {view === "list" && picker}
      {view === "list" && metaText}
    </View>
  </View>;
}

/**
 * The sections column: each section's short name (`SECTION_NAV`, never cut: it wraps to a second line) and count.
 * A press shows only that section; a hidden section reads muted and a press brings it back.
 */
function SectionsColumn({ ctx, focus, onFocus }: { ctx: RowCtx; focus: string | null; onFocus: (id: string | null) => void }) {
  const { theme, inbox } = ctx; const c = theme.colors;
  const item = (s: Section) => {
    const active = focus === s.id;
    const muted = (!s.count && !s.filterError) || s.hidden;
    const press = () => s.hidden ? ctx.savePref(s.id, { hidden: false }) : onFocus(active ? null : s.id);
    return <Pressable key={s.id} accessibilityRole="button" aria-selected={active} accessibilityLabel={`${s.name}, ${s.filterError ? SECTION_WORDS.refused : s.count}${s.hidden ? ", hidden. Show it" : ""}`} onPress={press}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6, backgroundColor: active ? c.surface2 : hovered(state) ? c.surface1 : "transparent" })}>
      <Text numberOfLines={2} style={{ flex: 1, minWidth: 0, color: muted ? c.foregroundMuted : c.foreground, fontSize: 13, lineHeight: 18, fontWeight: active ? "600" : "400" }}>{s.nav}</Text>
      {s.hidden ? <Icon name="EyeOff" size={12} color={c.foregroundMuted} />
        // A refused filter never reads as "0 match" (invariant 375); one not searched yet shows no count.
        : s.filterError ? <Icon name="CircleAlert" size={12} color={c.statusDanger} />
        : s.reading ? null : <Text style={{ color: c.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{s.count}</Text>}
    </Pressable>;
  };
  return <View accessibilityLabel="Sections" style={{ width: COLUMN_W, borderRightWidth: 1, borderRightColor: c.border, paddingHorizontal: 8, paddingTop: 20, gap: 1 }}>
    {inbox.sections.filter(builtIn).map(item)}
    <View style={{ height: 1, backgroundColor: c.border, marginVertical: 8, marginHorizontal: 10 }} />
    {inbox.sections.filter(s => !builtIn(s)).map(item)}
    {ctx.addSection && <Pressable accessibilityRole="button" accessibilityLabel="Add section" onPress={ctx.addSection}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 6, minHeight: 30, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
      <Icon name="Plus" size={13} color={c.foregroundMuted} /><Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 18 }}>Add section</Text>
    </Pressable>}
  </View>;
}

function FocusLine({ theme, compact, name, onClear }: { theme: Theme; compact: boolean; name: string; onClear: () => void }) {
  const c = theme.colors;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: compact ? 16 : 20, paddingBottom: 8 }}>
    <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`Showing ${name}`}</Text>
    <Button theme={theme} compact={compact} kind="ghost" title="Show all sections" onPress={onClear} />
  </View>;
}

function ListColumn({ ctx, header, bar, empty, counts, sections, focusLine, add }: { ctx: RowCtx; header: ReactNode; bar: ReactNode; empty: boolean; counts: boolean; sections: Section[]; focusLine: ReactNode;
  /** Add section ends the cards (the sections column, which has it, isn't drawn: a PR is open). */ add: boolean }) {
  const { theme, inbox } = ctx; const c = theme.colors;
  const [w, setW] = useState(0);
  const wide = w >= WIDE_LIST;
  const grid = pageGrid(sections, ctx);
  return <View style={{ flex: 1, minWidth: 0 }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
    {header}
    {counts && !empty && <View accessibilityLabel="Sections" style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4, rowGap: 2, paddingHorizontal: 20, paddingBottom: 8 }}>
      {countLine(inbox.sections).map((x, i, all) => <Text key={x.id} accessibilityLabel={`${x.name}, ${x.text.split(" ").pop()}`} style={{ color: i === 0 ? c.foreground : c.foregroundMuted, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] }}>{x.text}{i < all.length - 1 ? " ·" : ""}</Text>)}
    </View>}
    {focusLine}
    {bar && <View style={{ paddingHorizontal: 20, paddingBottom: 10 }}>{bar}</View>}
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 48, gap: 12 }}>
      {empty ? <EmptyPage theme={theme} compact={false} repos={inbox.repos} noun={inbox.noun} /> : sections.map(s => <SectionCard key={s.id} ctx={ctx} section={s} wide={wide} grid={grid} />)}
      {!empty && add && <AddSectionButton ctx={ctx} />}
    </ScrollView>
  </View>;
}

function EmptyPage({ theme, compact, repos, noun }: { theme: Theme; compact: boolean; repos: string[]; noun: PageNoun }) {
  const c = theme.colors; const t = text(c, compact);
  return <View style={{ alignItems: compact ? "stretch" : "center", paddingTop: compact ? 32 : 96, paddingHorizontal: compact ? 16 : 0, gap: 10 }}>
    <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(c.statusSuccess, 0.14), alignSelf: compact ? "flex-start" : "center" }}>
      <Icon name="CheckCheck" size={20} color={c.statusSuccess} />
    </View>
    <Text style={[t.title, { textAlign: compact ? "left" : "center" }]}>{`No open ${noun.many} need you`}</Text>
    <Text style={[t.body, { color: c.foregroundMuted, maxWidth: 440, textAlign: compact ? "left" : "center" }]}>{`Nothing to review, merge or answer. ${noun.shorts} you open, review or are asked to review show here, sorted by what each one needs from you.`}</Text>
    {repos.length > 0 && <Text style={[t.meta, { textAlign: compact ? "left" : "center" }]}>{`Checked ${repos.slice(0, 2).join(" and ")}${repos.length > 2 ? ` and ${repos.length - 2} more` : ""}`}</Text>}
  </View>;
}

/** A direct route on a host with nothing the page lists (pageOffered): plain, naming only where it lists from. */
function NothingToList({ theme, compact, noun }: { theme: Theme; compact: boolean; noun: PageNoun }) {
  const c = theme.colors; const t = text(c, compact);
  return <View style={{ padding: compact ? 16 : 20, gap: 10, alignItems: "flex-start" }}>
    <Text style={t.title}>{`No ${noun.many} to show`}</Text>
    <Text style={[t.body, { color: c.foregroundMuted, maxWidth: 440 }]}>{`This page lists the ${noun.many} you're on from ${noun.site}. Sign in to ${noun.site} on this host (gh auth login) and they show here.`}</Text>
  </View>;
}

function OffPage({ theme, compact, noun, onSettings }: { theme: Theme; compact: boolean; noun: PageNoun; onSettings?: () => void }) {
  const c = theme.colors; const t = text(c, compact);
  return <View style={{ padding: compact ? 16 : 20, gap: 10, alignItems: "flex-start" }}>
    <Text style={t.title}>{`${noun.Many} is off`}</Text>
    <Text style={[t.body, { color: c.foregroundMuted, maxWidth: 440 }]}>{`Turn it on in Settings → Following to see every open ${noun.short} you're on here. While it's off Follow-up reads nothing for it.`}</Text>
    {onSettings && <Button theme={theme} compact={compact} kind="secondary" icon="Settings" title="Open settings" onPress={onSettings} />}
  </View>;
}

// ---------- a section's card ----------

/** The page's one column template (every section card draws it, so each column sits at the same x down the page). */
type Grid = { cols: Column[]; widths: Partial<Record<Column, number>>; hoverAction: boolean };
function pageGrid(sections: readonly Section[], ctx: RowCtx): Grid {
  const rows = sections.filter(s => !s.hidden && !s.folded).flatMap(s => s.rows);
  // The action column is drawn only while some visible row shows its action at rest; otherwise the hover action floats
  // over the row's right end, and the title and its meta line take that width (never cut beside an empty column).
  const restAction = rows.some(r => !!ctx.outcomes[r.key] || r.restful && !!r.primary);
  return {
    cols: pageColumns(sections).filter(k => k !== "action" || restAction),
    widths: { ...COL, action: actionWidth(rows, ctx) },
    hoverAction: !restAction,
  };
}

function SectionCard({ ctx, section, wide, grid }: { ctx: RowCtx; section: Section; wide: boolean; grid: Grid }) {
  const { theme } = ctx; const c = theme.colors;
  const [all, setAll] = useState(false);
  const folded = section.folded;
  const { cols, widths, hoverAction } = grid;
  const muted = section.id === "merging";
  return <View accessibilityLabel={section.name} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface0, overflow: "hidden" }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 12, paddingRight: 6, minHeight: 38, backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.04 : 0.06), borderBottomWidth: folded ? 0 : 1, borderBottomColor: c.border }}>
      <Pressable accessibilityRole="button" aria-expanded={!folded} accessibilityLabel={`${section.name}, ${section.count}`} onPress={() => ctx.savePref(section.id, { folded: !folded })} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 }}>
        <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={13} color={c.foregroundMuted} />
        <Text accessibilityRole="header" style={{ color: muted ? c.foregroundMuted : c.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>{section.name}</Text>
        {!section.filterError && !section.reading && <Text style={{ color: c.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{section.count}</Text>}
        {section.custom && <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12, fontFamily: MONO, marginLeft: 4 }}>{section.custom.filter}</Text>}
      </Pressable>
      {!folded && section.sort !== "updated" && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{SORTS[section.sort]}</Text>}
      <GearButton ctx={ctx} section={section} />
    </View>
    {!folded && section.custom && !section.count && <CustomState ctx={ctx} section={section} />}
    {!folded && section.count > 0 && <>
      {wide && <ColumnHeads theme={theme} cols={cols} widths={widths} />}
      <PagedRows items={section.rows} open={all} onToggle={() => setAll(!all)} preview={PREVIEW} resetKey={section.id} theme={theme} compact={false} icon="GitPullRequest" noun={ctx.inbox.noun.many}
        row={(r, i) => wide ? <WideRow key={r.key} ctx={ctx} row={r} first={i === 0} cols={cols} widths={widths} hoverAction={hoverAction} section={section.id} /> : <NarrowRow key={r.key} ctx={ctx} row={r} first={i === 0} section={section.id} />} />
    </>}
  </View>;
}

// Wide columns (px). The title takes the free width; a column no visible section fills is left out (pageColumns).
const COL: Partial<Record<Column, number>> = { reviewers: 72, status: 60, changes: 72, updated: 56, action: 136 };
/** The gap between the wide row's cells (and its column heads, which must match). */
const CELL_GAP = 8;
const LEAD_W = 46;
/**
 * The action column as wide as its widest button (a label's glyphs at 12px semibold, its icon and padding), so a short
 * "Merge" leaves the rest to the title instead of a fixed 136 px.
 */
function actionWidth(rows: readonly Row[], ctx: RowCtx): number {
  const labels = rows.map(r => { const o = ctx.outcomes[r.key]; return o ? (o.phase === "failed" ? "Retry" : outcomeWord(o).text) : r.primary?.label ?? ""; });
  const longest = Math.max(0, ...labels.map(l => l.length));
  return Math.min(COL.action!, Math.max(64, 4 + 20 + 18 + Math.ceil(longest * 6.8)));
}
const HEADS: Partial<Record<Column, { label: string; align: "left" | "right" | "center" }>> = {
  reviewers: { label: "Reviewers", align: "left" },
  status: { label: "Status", align: "center" }, changes: { label: "Changes", align: "right" }, updated: { label: "Updated", align: "right" }, action: { label: "", align: "right" },
};

function ColumnHeads({ theme, cols, widths }: { theme: Theme; cols: Column[]; widths: Partial<Record<Column, number>> }) {
  const c = theme.colors;
  const style = { color: c.foregroundMuted, fontSize: 10, lineHeight: 14, fontWeight: "600" as const, letterSpacing: 0.5, textTransform: "uppercase" as const };
  return <View style={{ flexDirection: "row", alignItems: "center", gap: CELL_GAP, paddingLeft: 12, paddingRight: 6, height: 26, borderBottomWidth: 1, borderBottomColor: c.border }}>
    <View style={{ width: LEAD_W }} />
    <Text style={[style, { flex: 1 }]}>Title</Text>
    {cols.filter(k => widths[k]).map(k => <Text key={k} style={[style, { width: widths[k], textAlign: HEADS[k]!.align }]}>{HEADS[k]!.label}</Text>)}
    <View style={{ width: DOTS_W }} />
  </View>;
}

function Lead({ ctx, row, size }: { ctx: RowCtx; row: Row; size: number }) {
  const { theme, selected, selecting, toggle } = ctx; const c = theme.colors;
  const on = selected.includes(row.key);
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
    {selecting || on
      ? <Pressable accessibilityRole="checkbox" aria-checked={on} accessibilityState={{ checked: on }} accessibilityLabel={`Select ${refOf(row.pr.repo, row.pr.number)}`} onPress={e => shiftPress(e) && ctx.extendTo ? ctx.extendTo(row.key) : toggle(row.key)} hitSlop={8}
        style={{ width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: on ? c.accent : withAlpha(c.foregroundMuted, 0.7), backgroundColor: on ? c.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
        {on && <Icon name="Check" size={11} color={c.accentForeground} />}
      </Pressable>
      : <View style={{ width: 16, alignItems: "center" }}>{row.unread && <View accessibilityLabel="Unread" style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.foreground }} />}</View>}
    <Disc theme={theme} name={row.pr.author.name} size={size} />
  </View>;
}

function Disc({ theme, name, size, mark, team }: { theme: Theme; name: string; size: number; mark?: Reviewer["state"]; team?: boolean }) {
  const c = theme.colors;
  const markColor = mark === "approved" ? c.statusSuccess : mark === "changes" ? c.statusWarning : mark === "commented" ? c.foregroundMuted : null;
  return <View style={{ width: size, height: size }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.14 : 0.22) }}>
      {team ? <Icon name="Users" size={Math.round(size * 0.55)} color={c.foregroundMuted} /> : <Text style={{ color: c.foreground, fontSize: Math.max(8, Math.round(size * 0.42)), fontWeight: "600", letterSpacing: -0.2 }}>{initials(name)}</Text>}
    </View>
    {mark && <View style={{ position: "absolute", right: -2, bottom: -2, width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: c.surface0, backgroundColor: markColor ?? c.surface0, ...(markColor ? {} : { borderColor: c.foregroundMuted, borderWidth: 1.5 }) }} />}
  </View>;
}

const GLYPH_ICON: Record<string, string> = { approved: "CircleCheck", changes: "CircleAlert", required: "CircleDashed", none: "Minus", merged: "GitMerge", passed: "Check", failed: "X", running: "LoaderCircle", clean: "GitMerge", conflicts: "TriangleAlert", behind: "ArrowDown", blocked: "Lock" };

/** One status glyph: its words are its hover tip (web `title`) and its accessibility label, the same words as the pane's. */
function GlyphIcon({ theme, g, size = 14 }: { theme: Theme; g: Glyph; size?: number }) {
  const c = theme.colors;
  // A slot the forge didn't fill holds its place in the column and draws nothing, like any unknown on the page.
  if (g.unknown) return <View style={{ width: 20 }} />;
  return <View accessible accessibilityLabel={g.words} {...(Platform.OS === "web" ? { title: g.words } as object : {})} style={{ width: 20, alignItems: "center" }}>
    <Icon name={GLYPH_ICON[g.kind] ?? "Minus"} size={size} color={g.kind === "none" ? withAlpha(c.foregroundMuted, 0.5) : toneInk(c, g.tone)} />
  </View>;
}

const PRIMARY_ICON: Partial<Record<Action, string>> = { merge: "GitMerge", approve: "Check", add_reviewers: "UserPlus", open: "ExternalLink" };

/** Runs a row's primary: Open opens the PR on its forge, every other one goes through follow.pr-batch. */
function runPrimary(ctx: RowCtx, row: Row, action: Action) {
  if (action === "open") { ctx.openLink(row.pr.url); return; }
  if (action === "auto_merge" && row.pr.autoMerge) { ctx.act("auto_merge_off", [row.key]); return; }
  ctx.act(action, [row.key]);
}

/** The row's action cell: the section's primary, or what the click is doing or did. */
function ActionCell({ ctx, row, show }: { ctx: RowCtx; row: Row; show: boolean }) {
  const { theme, compact, outcomes } = ctx; const c = theme.colors;
  const o = outcomes[row.key];
  if (o) {
    const w = outcomeWord(o);
    if (w.running) return <SmallButton theme={theme} compact={compact} title={w.text} spinning disabled onPress={() => undefined} />;
    if (o.phase === "failed") return <SmallButton theme={theme} compact={compact} title="Retry" icon="RotateCcw" onPress={() => ctx.retry(row, o.action)} />;
    return <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 44 : 28 }}>
      <Icon name={o.action === "merge" ? "GitMerge" : "Check"} size={13} color={toneInk(c, w.tone)} />
      <Text style={{ color: toneInk(c, w.tone), fontSize: 12, fontWeight: "600" }}>{w.text}</Text>
    </View>;
  }
  if (!row.primary || !show) return null;
  const primary = row.primary;
  if (primary.action !== "open" && primary.action !== "approve" && !row.pr.canMerge && primary.action !== "ready") return null;
  return <SmallButton theme={theme} compact={compact} title={primary.label} kind="secondary"
    icon={compact ? undefined : PRIMARY_ICON[primary.action]} onPress={() => runPrimary(ctx, row, primary.action)} />;
}

function SmallButton({ theme, compact, title, onPress, kind = "secondary", icon, spinning, disabled }: { theme: Theme; compact: boolean; title: string; onPress: () => void; kind?: "primary" | "secondary"; icon?: string; spinning?: boolean; disabled?: boolean }) {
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

function subLine(row: Row, oneRepo: boolean) {
  const p = row.pr;
  return `${p.author.name} · ${oneRepo ? "" : `${p.repo} `}${refOf(p.repo, p.number)}`;
}

/** The row's word: its outcome while an action runs or after it, else the section's word. */
function rowWord(ctx: RowCtx, row: Row): { text: string; tone: Tone } {
  const o = ctx.outcomes[row.key];
  return o && o.phase !== "failed" ? outcomeWord(o) : row.word;
}

/** A failed action's reason, on a full line of its own under the row's line 2 (never clipped at the line's end). */
function FailLine({ ctx, row }: { ctx: RowCtx; row: Row }) {
  const c = ctx.theme.colors; const o = ctx.outcomes[row.key]!;
  const verb = ({ merge: "Merge", approve: "Approve", auto_merge: "Auto-merge", add_reviewers: "Add reviewers", ready: "Ready for review", open: "Open" } as Record<Action, string>)[o.action];
  return <View accessibilityRole="alert" style={{ flexDirection: "row", alignItems: "flex-start", gap: 5 }}>
    <View style={{ marginTop: 2 }}><Icon name="CircleX" size={12} color={c.statusDanger} /></View>
    <Text numberOfLines={2} style={{ flex: 1, color: c.statusDanger, fontSize: ctx.compact ? 13 : 12, lineHeight: ctx.compact ? 18 : 16 }}>{`${verb} failed: ${outcomeWord(o).text}`}</Text>
  </View>;
}

/**
 * The wide meta line's separator. Its room is margin, never spaces: a space at either end of a flex item's text
 * collapses on the web ("Approved· Kai Doe").
 */
function MetaDot({ theme }: { theme: Theme }) {
  return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16, marginHorizontal: 4 }}>·</Text>;
}

/** One part of the wide row's meta line, after a " · " when something comes before it; it never shrinks. */
function MetaPart({ theme, lead, label, children }: { theme: Theme; lead: boolean; label?: string; children: ReactNode }) {
  const c = theme.colors;
  return <View accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
    {lead && <MetaDot theme={theme} />}{children}
  </View>;
}

/**
 * A row's menu (invariant 371): right-click, the menu key or Shift+F10 on the row, a long-press on touch, and the ⋯
 * beside its action, drawn while the pointer or focus is on the row (or its menu is open), like the hover action.
 */
function usePrRowMenu(ctx: RowCtx, row: Row) {
  const open = useMemo(() => (_s: Workstream, anchor: MenuAnchor, node: DomNode | null, keyboard?: boolean) => ctx.openMenu(row.key, anchor, node, keyboard), [ctx.openMenu, row.key]); // eslint-disable-line react-hooks/exhaustive-deps
  return useRowMenuTrigger({ key: row.key, title: row.pr.title } as unknown as Workstream, open, ctx.compact);
}
/** The menu width the ⋯ slot holds on a desktop row, shown or not, so nothing moves when it appears. */
const DOTS_W = 28;
function MoreButton({ ctx, row, shown }: { ctx: RowCtx; row: Row; shown: boolean }) {
  const ref = useRef<View>(null);
  const on = shown || ctx.menuKey === row.key;
  if (ctx.compact) return null;
  const at = (): MenuAnchor => { const b = (ref.current as unknown as DomNode | null)?.getBoundingClientRect?.() as { right?: number; left: number; bottom: number } | undefined; return b ? { x: (b.right ?? b.left) - 220, y: b.bottom + 4 } : null; };
  return <View ref={ref} collapsable={false} style={{ width: DOTS_W, alignItems: "center", opacity: on ? 1 : 0 }} pointerEvents={on ? "auto" : "none"}>
    <IconButton theme={ctx.theme} icon="Ellipsis" label={`More for ${refOf(row.pr.repo, row.pr.number)}`} tooltip onPress={() => ctx.openMenu(row.key, at(), ref.current as unknown as DomNode | null)} />
  </View>;
}

function WideRow({ ctx, row, first, cols, widths, hoverAction, section }: { ctx: RowCtx; row: Row; first: boolean; cols: Column[]; widths: Partial<Record<Column, number>>; hoverAction: boolean; section: string }) {
  // Invariant 287: the checkbox and the hover-only action are drawn while the pointer is anywhere in the row, its own
  // controls included (a nested Pressable would end the row's own hover).
  const hw = useHoverWithin();
  const { theme, now, inbox, selected, open } = ctx; const c = theme.colors;
  const p = row.pr; const on = selected.includes(row.key);
  const word = rowWord(ctx, row);
  const o = ctx.outcomes[row.key];
  const failed = o?.phase === "failed";
  const merged = p.state === "MERGED" || o?.action === "merge" && o.phase === "done";
  const revs = p.reviewers.slice(0, 3);
  // The hover action floats over the row's end: the cells under it (Changes, Updated) step aside while it shows, so
  // nothing reads half covered. Their words stay in the row's label and the pane.
  const floating = hoverAction && hw.shown && !!row.primary;
  const trigger = usePrRowMenu(ctx, row);
  const cell = (k: Column, state: unknown): ReactNode => {
    switch (k) {
      case "reviewers": return <View key={k} style={{ width: COL.reviewers, flexDirection: "row", alignItems: "center", gap: 3 }}>
        {revs.map(r => <Disc key={r.login} theme={theme} name={r.name ?? r.login} size={20} mark={r.state} team={r.team} />)}
        {p.reviewers.length > 3 && <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{`+${p.reviewers.length - 3}`}</Text>}
      </View>;
      case "status": return <View key={k} style={{ width: COL.status, flexDirection: "row", justifyContent: "center", gap: 3 }}>
        {statusGlyphs(p).map(g => <GlyphIcon key={g.what} theme={theme} g={g} />)}
      </View>;
      case "changes": return <Text key={k} style={{ width: COL.changes, textAlign: "right", fontSize: 12, fontVariant: ["tabular-nums"], opacity: floating ? 0 : 1 }}>
        {p.additions + p.deletions > 0 && <><Text style={{ color: c.statusSuccess }}>{`+${p.additions}`}</Text><Text style={{ color: c.foregroundMuted }}>{" "}</Text><Text style={{ color: c.statusDanger }}>{`−${p.deletions}`}</Text></>}
      </Text>;
      case "updated": return <Text key={k} style={{ width: COL.updated, textAlign: "right", color: c.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"], opacity: floating ? 0 : 1 }}>{age(p, now)}</Text>;
      case "action": return <View key={k} style={{ width: widths.action, paddingLeft: 4, alignItems: "flex-end" }}><ActionCell ctx={ctx} row={row} show={row.restful || hw.shown} /></View>;
      default: return null;
    }
  };
  return <View ref={trigger.ref} collapsable={false} {...hw.props}><Pressable {...rowKeys(row, section)} accessibilityRole="button" accessibilityLabel={rowLabel(row, now)} aria-selected={open === row.key} onPress={e => shiftPress(e) && ctx.extendTo ? ctx.extendTo(row.key) : ctx.openRow(row.key)}
    onLongPress={trigger.onLongPress} delayLongPress={trigger.onLongPress ? 450 : undefined}
    style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: CELL_GAP, paddingLeft: 12, paddingRight: 6, minHeight: 48, paddingVertical: 6,
      borderTopWidth: first ? 0 : 1, borderTopColor: withAlpha(c.border, 0.7), backgroundColor: on ? withAlpha(c.accent, isLight(c) ? 0.07 : 0.12) : open === row.key ? c.surface2 : hw.shown ? c.surface1 : "transparent" })}>
    {state => <>
      <CursorMark ctx={ctx} row={row} />
      <View style={{ width: LEAD_W }}><Lead ctx={{ ...ctx, selecting: ctx.selecting || hw.shown }} row={row} size={22} /></View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ color: merged ? c.foregroundMuted : c.foreground, fontSize: 13, lineHeight: 18, fontWeight: row.unread ? "600" : "500" }}>{p.title}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", minWidth: 0, height: 16 }}>
          {!!word.text && <Text numberOfLines={1} style={{ flexShrink: 0, color: toneInk(c, word.tone), fontSize: 12, lineHeight: 16, fontWeight: o && !failed ? "600" : "400" }}>{word.text}</Text>}
          {row.stack && <MetaPart theme={theme} lead={!!word.text}><Icon name="Layers" size={12} color={c.foregroundMuted} /><Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] }}>{`${row.stack.at}/${row.stack.of}`}</Text></MetaPart>}
          {p.threads.total > 0 && <MetaPart theme={theme} lead={!!word.text || !!row.stack} label={threadsWords(p)}><Icon name="MessageSquare" size={12} color={toneInk(c, threadsTone(p))} /><Text style={{ color: toneInk(c, threadsTone(p)), fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] }}>{`${p.threads.resolved}/${p.threads.total}`}</Text></MetaPart>}
          {(!!word.text || !!row.stack || p.threads.total > 0) && <MetaDot theme={theme} />}
          <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{subLine(row, inbox.oneRepo)}</Text>
        </View>
        {failed && <FailLine ctx={ctx} row={row} />}
      </View>
      {cols.map(k => cell(k, state))}
      <MoreButton ctx={ctx} row={row} shown={hw.shown} />
      {floating && <View style={{ position: "absolute", right: DOTS_W + 6 + CELL_GAP, top: 0, bottom: 0, justifyContent: "center", paddingLeft: 16, paddingRight: 4,
        backgroundColor: on ? c.surface1 : open === row.key ? c.surface2 : c.surface1 }}><ActionCell ctx={ctx} row={row} show /></View>}
    </>}
  </Pressable></View>;
}

/**
 * The narrow row's meta line: #N and the word, then the columns folded in, glyphs in their tones, changes last. Each
 * part is whole: one that doesn't fit wraps onto a second line the box clips, so the line drops parts from the end
 * (changes first) and never draws half a number.
 */
function MetaLine({ ctx, row }: { ctx: RowCtx; row: Row }) {
  const { theme, now, compact } = ctx; const c = theme.colors;
  const p = row.pr; const fs = compact ? 13 : 12; const lh = compact ? 18 : 17; const ic = 12;
  const word = rowWord(ctx, row);
  const o = ctx.outcomes[row.key];
  const num = { fontSize: fs, lineHeight: lh, fontVariant: ["tabular-nums"] as ("tabular-nums")[] };
  const parts: ReactNode[] = [
    <Text style={[num, { color: c.foregroundMuted }]}>{`${refOf(p.repo, p.number)}`}</Text>,
    !!word.text && (word.tone !== "muted" || o) && <Text numberOfLines={1} style={{ maxWidth: compact ? 150 : 180, color: toneInk(c, word.tone), fontSize: fs, lineHeight: lh, fontWeight: o ? "600" : "400" }}>{word.text}</Text>,
    row.stack && <><Icon name="Layers" size={ic} color={c.foregroundMuted} /><Text style={[num, { color: c.foregroundMuted }]}>{`${row.stack.at}/${row.stack.of}`}</Text></>,
    p.threads.total > 0 && <><Icon name="MessageSquare" size={ic} color={toneInk(c, threadsTone(p))} /><Text style={[num, { color: toneInk(c, threadsTone(p)) }]}>{`${p.threads.resolved}/${p.threads.total}`}</Text></>,
    <View style={{ flexDirection: "row", marginHorizontal: -4 }}>{statusGlyphs(p).filter(g => !g.unknown).map(g => <GlyphIcon key={g.what} theme={theme} g={g} size={ic} />)}</View>,
    <Text style={[num, { color: c.foregroundMuted }]}>{age(p, now)}</Text>,
    p.additions + p.deletions > 0 && <Text style={num}><Text style={{ color: c.statusSuccess }}>{`+${p.additions}`}</Text> <Text style={{ color: c.statusDanger }}>{`−${p.deletions}`}</Text></Text>,
  ].filter(Boolean);
  return <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", height: lh, overflow: "hidden" }}>
    {parts.map((x, i) => <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0, height: lh }}>
      {i > 0 && <Text style={{ color: c.foregroundMuted, fontSize: fs, lineHeight: lh, marginHorizontal: 5 }}>·</Text>}{x}
    </View>)}
  </View>;
}

function NarrowRow({ ctx, row, first, section }: { ctx: RowCtx; row: Row; first: boolean; section: string }) {
  const { theme, compact, open, selected } = ctx; const c = theme.colors;
  const hw = useHoverWithin(!compact);
  const p = row.pr; const on = selected.includes(row.key);
  const merged = p.state === "MERGED";
  const trigger = usePrRowMenu(ctx, row);
  return <View ref={trigger.ref} collapsable={false} {...hw.props}><Pressable {...rowKeys(row, section)} accessibilityRole="button" accessibilityLabel={rowLabel(row, ctx.now)} aria-selected={open === row.key} onPress={e => shiftPress(e) && ctx.extendTo ? ctx.extendTo(row.key) : ctx.openRow(row.key)}
    onLongPress={trigger.onLongPress} delayLongPress={trigger.onLongPress ? 450 : undefined}
    style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: compact ? 12 : 10, paddingRight: compact ? 8 : 4, minHeight: compact ? 60 : 50, paddingVertical: compact ? 8 : 6,
      borderTopWidth: first ? 0 : 1, borderTopColor: withAlpha(c.border, 0.7), backgroundColor: on ? withAlpha(c.accent, isLight(c) ? 0.07 : 0.12) : open === row.key ? c.surface2 : hw.shown ? c.surface1 : "transparent" })}>
    {state => <>
      <CursorMark ctx={ctx} row={row} />
      <Lead ctx={{ ...ctx, selecting: ctx.selecting || (!compact && hw.shown) }} row={row} size={compact ? 24 : 22} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ color: merged ? c.foregroundMuted : c.foreground, fontSize: compact ? 15 : 13, lineHeight: compact ? 20 : 18, fontWeight: row.unread ? "600" : "500" }}>{p.title}</Text>
        <MetaLine ctx={ctx} row={row} />
        {ctx.outcomes[row.key]?.phase === "failed" && <FailLine ctx={ctx} row={row} />}
      </View>
      <ActionCell ctx={ctx} row={row} show={row.restful || hw.shown || compact} />
      <MoreButton ctx={ctx} row={row} shown={hw.shown} />
    </>}
  </Pressable></View>;
}

function PhoneSection({ ctx, section }: { ctx: RowCtx; section: Section }) {
  const { theme } = ctx; const c = theme.colors;
  const [all, setAll] = useState(false);
  const folded = section.folded;
  return <View style={{ marginTop: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 4 }}>
      <Pressable accessibilityRole="button" aria-expanded={!folded} accessibilityLabel={`${section.name}, ${section.count}`} onPress={() => ctx.savePref(section.id, { folded: !folded })} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}>
        <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={14} color={c.foregroundMuted} />
        <Text accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1, color: section.id === "merging" ? c.foregroundMuted : c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "600" }}>{section.name}</Text>
        {!section.filterError && !section.reading && <Text style={{ color: c.foregroundMuted, fontSize: 13, fontVariant: ["tabular-nums"] }}>{section.count}</Text>}
      </Pressable>
      <GearButton ctx={ctx} section={section} />
    </View>
    {!folded && section.custom && !section.count && <CustomState ctx={ctx} section={section} />}
    {!folded && section.count > 0 && <View style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border }}>
      <PagedRows items={section.rows} open={all} onToggle={() => setAll(!all)} preview={PREVIEW} resetKey={section.id} theme={theme} compact icon="GitPullRequest" noun={ctx.inbox.noun.many}
        row={(r, i) => <NarrowRow key={r.key} ctx={ctx} row={r} first={i === 0} section={section.id} />} />
    </View>}
  </View>;
}

// ---------- custom sections (invariant 375) ----------

/** Add section is offered below the cap, and only where custom sections can search: GitHub (they're GitHub search words). */
function canAddSection(inbox: Inbox, sections: PrSections | undefined): boolean {
  if (!sections || sections.custom.length >= CUSTOM_MAX) return false;
  return inbox.repos.length === 0 || inbox.repos.some(r => forgeOf(r) === "github");
}

/** A section card's gear: Sort, Start folded, Hide, and a custom one's own (`sectionMenu`), drawn by Home's RowMenu. */
function GearButton({ ctx, section }: { ctx: RowCtx; section: Section }) {
  const ref = useRef<View>(null);
  const at = (): MenuAnchor => { const b = (ref.current as unknown as DomNode | null)?.getBoundingClientRect?.() as { right?: number; left: number; bottom: number } | undefined; return b ? { x: (b.right ?? b.left) - 220, y: b.bottom + 4 } : null; };
  return <View ref={ref} collapsable={false}>
    <IconButton theme={ctx.theme} compact={ctx.compact} icon="Settings2" label={`${section.name} settings`} tooltip onPress={() => ctx.openGear(section.id, at(), ref.current as unknown as DomNode | null)} />
  </View>;
}

/** An empty custom card says which: not searched yet, GitHub refused the filter (with its words), or nothing matches. */
function CustomState({ ctx, section }: { ctx: RowCtx; section: Section }) {
  const { theme, compact } = ctx; const c = theme.colors; const t = text(c, compact);
  const filter = section.custom!.filter;
  const pad = { paddingHorizontal: compact ? 16 : 14, paddingVertical: compact ? 12 : 12 };
  if (section.filterError) return <View accessibilityRole="alert" style={{ ...pad, gap: 8, alignItems: "flex-start", backgroundColor: withAlpha(c.statusDanger, isLight(c) ? 0.06 : 0.1) }}>
    <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
      <Icon name="CircleAlert" size={14} color={c.statusDanger} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={[t.body, { fontWeight: "600" }]}>{SECTION_WORDS.refused}</Text>
        <Text style={[t.meta, { color: c.foreground }]}>{section.filterError}</Text>
      </View>
    </View>
    <Button theme={theme} compact={compact} kind="secondary" icon="Filter" title="Edit filter" onPress={() => ctx.editFilter(section.custom!.id)} />
  </View>;
  if (section.reading) return <Text style={[t.meta, pad]}>{SECTION_WORDS.reading(filter)}</Text>;
  return <Text style={[t.meta, pad]}>{SECTION_WORDS.none(filter)}</Text>;
}

function AddSectionButton({ ctx }: { ctx: RowCtx }) {
  if (!ctx.addSection) return null;
  return <View style={{ alignItems: "flex-start", paddingHorizontal: ctx.compact ? 16 : 0, paddingTop: ctx.compact ? 12 : 0 }}>
    <Button theme={ctx.theme} compact={ctx.compact} kind="ghost" icon="Plus" title="Add section" onPress={ctx.addSection} />
  </View>;
}

/**
 * Add section, Rename… and Edit filter…: one form, a name and a filter in GitHub's search words. It checks what the
 * server checks (`checkSection`) as you type, so Save is never offered for a value the server refuses.
 */
function SectionForm({ theme, compact, sections, id, field, mixed, onClose, onSave }: {
  theme: Theme; compact: boolean; sections: PrSections; id?: string; field: "name" | "filter";
  /** The page lists GitLab merge requests too: say plainly that the filter searches GitHub only. */ mixed: boolean;
  onClose: () => void; onSave: (op: SectionOp) => void;
}) {
  const c = theme.colors; const t = text(c, compact);
  const was = id ? sections.custom.find(x => x.id === id) : undefined;
  const [name, setName] = useState(was?.name ?? "");
  const [filter, setFilter] = useState(was?.filter ?? "");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const check = checkSection(sections, { name, filter }, id);
  const save = () => { if (check.ok) onSave(id ? { op: "edit", id, name: check.name, filter: check.filter } : { op: "add", name: check.name, filter: check.filter }); };
  const title = !was ? "Add section" : field === "name" ? `Rename ${was.name}` : `Edit ${was.name}'s filter`;
  const box = (bad: boolean) => ({ minHeight: compact ? 44 : 34, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, color: c.foreground, backgroundColor: c.surface1,
    fontSize: compact ? 16 : 14, borderColor: bad ? c.statusDanger : c.border });
  const wrong = (f: "name" | "filter") => !check.ok && check.field === f && touched[f];
  return <Modal title={title} icon={<Icon name={was ? "Pencil" : "Plus"} size={18} color={c.foregroundMuted} />} open onOpenChange={o => { if (!o) onClose(); }}>
    <DialogFrame compact={compact} edge={c.border} scope={inner => <SubmitScope enabled={check.ok} onSubmit={save}>{inner}</SubmitScope>}
      contentContainerStyle={{ padding: compact ? 16 : 20, gap: compact ? 16 : 14, maxWidth: 520 }}
      footer={<View style={{ flexDirection: "row", gap: 8, paddingHorizontal: compact ? 16 : 20, paddingBottom: compact ? 16 : 20 }}>
        <Button shortcut={check.ok} theme={theme} compact={compact} kind="primary" icon="Check" title={was ? "Save" : "Add section"} disabled={!check.ok} onPress={save} />
        <Button theme={theme} compact={compact} kind="ghost" title="Cancel" onPress={onClose} />
      </View>}>
      <View style={{ gap: 6 }}>
        <Text style={t.label}>Name</Text>
        <Field value={name} onChangeText={setName} onBlur={() => setTouched(x => ({ ...x, name: true }))} autoFocus={field === "name"} maxLength={40}
          placeholder="Billing" accessibilityLabel="Section name" style={box(wrong("name"))} />
        {wrong("name") && !check.ok && <Text style={[t.small, { color: c.statusDanger }]}>{check.why}</Text>}
      </View>
      <View style={{ gap: 6 }}>
        <Text style={t.label}>Filter</Text>
        <Field value={filter} onChangeText={setFilter} onBlur={() => setTouched(x => ({ ...x, filter: true }))} autoFocus={field === "filter"} maxLength={200} autoCapitalize="none" autoCorrect={false}
          placeholder={SECTION_WORDS.example} accessibilityLabel={SECTION_WORDS.filterLabel} style={[box(wrong("filter")), { fontFamily: MONO }]} />
        {wrong("filter") && !check.ok
          ? <Text style={[t.small, { color: c.statusDanger }]}>{check.why}</Text>
          : <Text style={t.small}>{SECTION_WORDS.filterHelp}</Text>}
        {mixed && <Text style={t.small}>{SECTION_WORDS.githubOnly}</Text>}
      </View>
    </DialogFrame>
  </Modal>;
}

// ---------- the batch bar ----------

function BatchBar({ ctx, onClear }: { ctx: RowCtx; onClear: () => void }) {
  const { theme, compact, inbox, selected } = ctx; const c = theme.colors;
  const actions = batchOf(selected, inbox);
  const notes = actions.map(refusedLine).filter((x): x is string => !!x);
  const merge = actions.find(a => a.action === "merge");
  const first = merge?.first.length ? `Merges ${merge.first.map(k => `${prRef(k)}`).join(", ")} first` : null;
  return <View accessibilityLabel="Selection" style={{ gap: 6, ...(compact ? {} : { borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: withAlpha(c.accent, isLight(c) ? 0.05 : 0.09) }) }}>
    {/* A phone keeps the count and Clear on one line and the actions on the next, so Clear never wraps alone. */}
    {(() => {
      const count = <Text style={{ color: c.foreground, fontSize: compact ? 14 : 13, fontWeight: "600", fontVariant: ["tabular-nums"], marginRight: 4 }}>{`${selected.length} selected`}</Text>;
      const buttons = actions.map((a, i) => <SmallButton key={a.action} theme={theme} compact={compact} title={a.label} kind={i === 0 ? "primary" : "secondary"} icon={a.action === "merge" ? "GitMerge" : a.action === "approve" ? "Check" : "Clock"}
        disabled={!a.keys.length} onPress={() => { ctx.act(a.action, a.keys); onClear(); }} />);
      const clear = <Button theme={theme} compact={compact} kind="ghost" title="Clear" onPress={onClear} />;
      if (compact) return <>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{count}<View style={{ flex: 1 }} />{clear}</View>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>{buttons}</View>
      </>;
      return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>{count}{buttons}<View style={{ flex: 1 }} />{clear}</View>;
    })()}
    {(first || notes.length > 0) && <Text numberOfLines={compact ? 2 : 3} style={{ color: c.foregroundMuted, fontSize: compact ? 12 : 11, lineHeight: 16 }}>{[first, ...notes].filter(Boolean).join(" · ")}</Text>}
  </View>;
}

// ---------- the pane ----------

/**
 * The PR's description with its images: GitHub signs an attachment's address only in its rendered HTML
 * (server/pr-inbox.ts `signedImages`), so each image the body names loads through follow.pr-image as a data URL and
 * the body draws it in place. An image that doesn't load stays a link chip (invariant 185).
 */
function useDescription(row: Row): { body: string | null; loading: boolean; error: unknown; detail: PrDetail | undefined; queryKey: readonly unknown[] } {
  const read = useRpc(prDetailRpc); const image = useRpc(prImageRpc);
  const queryKey = ["follow-up", "pr-detail", row.key, row.pr.headSha, row.pr.updatedAt] as const;
  const detail = useQuery({ queryKey, queryFn: () => read({ key: row.key }), staleTime: 5 * 60_000 });
  const images = useQuery({
    queryKey: ["follow-up", "pr-images", row.key, detail.data ? Object.values(detail.data.images).join("|") : ""],
    enabled: !!detail.data && Object.keys(detail.data.images).length > 0, staleTime: 30 * 60_000,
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
  return { body, loading: detail.isPending, error: detail.error, detail: detail.data, queryKey };
}

function PrPane({ ctx, row, width, phone = false, onSwitch, onClose }: { ctx: RowCtx; row: Row; width: number; phone?: boolean; onSwitch: (key: string) => void; onClose?: () => void }) {
  const { theme, now, inbox } = ctx; const c = theme.colors;
  const compact = phone;
  const t = text(c, compact);
  const [w, setW] = useState(width);
  const wide = !phone && w >= WIDE_PANE;
  const p = row.pr;
  const state = mergeState(row);
  const stack = inbox.stacks.get(row.key);
  const description = useDescription(row);
  // The anchor line's jumps: each section's place in the window against the scroller's, plus how far it has scrolled.
  const scroll = useRef<Measured & { scrollTo(o: { y: number; animated?: boolean }): void }>(null);
  const scrollY = useRef(0);
  const anchors = { description: useRef<View>(null), conversation: useRef<View>(null), files: useRef<View>(null) };
  const jump = (to: Anchor) => {
    const target = anchors[to].current, root = scroll.current;
    if (!target || !root) return;
    root.measureInWindow((_x, top) => target.measureInWindow((_tx, y) => root.scrollTo({ y: Math.max(0, scrollY.current + y - top - ANCHOR_H), animated: true })));
  };
  // Esc closes the pane through the page's keys (invariant 370), so it closes the pane first, then the selection.
  const head = <View style={{ gap: 8, paddingHorizontal: compact ? 16 : 20, paddingTop: compact ? 12 : 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: c.border }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name="GitPullRequest" size={13} color={c.foregroundMuted} />
      <Text style={[t.meta, { flex: 1 }]}>{`${p.repo} ${refOf(p.repo, p.number)}`}</Text>
      <IconButton theme={theme} compact={compact} icon="ExternalLink" label={`Open on ${changeNoun([p.repo]).site}`} tooltip onPress={() => ctx.openLink(p.url)} />
      {onClose && <IconButton theme={theme} icon="X" label="Close the pane (Esc)" tooltip onPress={onClose} />}
    </View>
    <Text accessibilityRole="header" style={compact ? t.title : t.headline}>{p.title}</Text>
    <Text numberOfLines={2} style={t.meta}>{`${p.author.name} · ${p.headRef} → ${p.baseRef} · `}{p.files + p.additions + p.deletions > 0 && <>{`${p.files} files · `}<Text style={{ color: c.statusSuccess }}>{`+${p.additions}`}</Text>{" "}<Text style={{ color: c.statusDanger }}>{`−${p.deletions}`}</Text>{" · "}</>}{age(p, now)}</Text>
    {!phone && <ActionsRow ctx={ctx} row={row} state={state} />}
  </View>;
  const rail = stack && stack.prs.length > 1 ? <StackRail ctx={ctx} row={row} prs={stack.prs} compact={compact} onSwitch={onSwitch} /> : null;
  const facts = <Facts ctx={ctx} row={row} state={state} compact={compact} folded={!wide} detail={description.detail} />;
  const edit = editLink(row);
  const reading = <View style={{ flex: 1, minWidth: 0, maxWidth: 760, gap: 18 }}>
    <View ref={anchors.description} collapsable={false}><Block theme={theme} label="Description" action={edit ? <SmallButton theme={theme} compact={compact} title={edit.label} icon="Pencil" kind="secondary" onPress={() => ctx.openLink(edit.url)} /> : undefined}>
      {description.body ? <RichText markdown={c} style={t.body}>{bodyMarkdown(description.body)}</RichText>
        : description.loading ? <Text style={[t.body, { color: c.foregroundMuted }]}>Reading the description…</Text>
        : description.error ? <Text style={[t.body, { color: c.statusDanger }]}>{`Couldn't read the description: ${errorText(description.error)}`}</Text>
        : <Text style={[t.body, { color: c.foregroundMuted }]}>No description.</Text>}
    </Block></View>
    {/* Threads and files are GitHub's only for now: a merge request's pane has its description (absent, not empty). */}
    {description.detail && forgeOf(row.pr.repo) === "github" && <View ref={anchors.conversation} collapsable={false}><Conversation ctx={ctx} row={row} detail={description.detail} queryKey={description.queryKey} /></View>}
    {description.detail && forgeOf(row.pr.repo) === "github" && <View ref={anchors.files} collapsable={false}><Files ctx={ctx} row={row} detail={description.detail} queryKey={description.queryKey} /></View>}
  </View>;
  const anchorLine = description.detail && (description.detail.threads.length > 0 || description.detail.files.length > 0)
    ? <AnchorLine ctx={ctx} detail={description.detail} onJump={jump} /> : null;
  const body = <ScrollView ref={scroll as never} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: phone ? 24 : 48 }} stickyHeaderIndices={anchorLine ? [1] : undefined}
    scrollEventThrottle={32} onScroll={(e: { nativeEvent: { contentOffset: { y: number } } }) => { scrollY.current = e.nativeEvent.contentOffset.y; }}>
    {head}
    {anchorLine}
    <View style={{ paddingHorizontal: compact ? 16 : 20, paddingTop: 14, gap: 16 }}>
      {!wide && facts}
      {rail}
      {wide ? <View style={{ flexDirection: "row", gap: 24, alignItems: "flex-start" }}>{reading}<View style={{ width: FACTS_W }}>{facts}</View></View> : reading}
    </View>
  </ScrollView>;
  if (!phone) return <View testID="follow-up-pr-pane" style={{ flex: 1, minWidth: 0, backgroundColor: c.surface0 }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>{body}</View>;
  // Phone: the actions sit in the dock, under the content.
  return <View style={{ flex: 1 }}>
    {body}
    <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingHorizontal: 16, paddingTop: 10, backgroundColor: c.surface0, ...bottomInset(true) }}>
      <ActionsRow ctx={{ ...ctx, compact: true }} row={row} state={state} dock />
    </View>
  </View>;
}

// ---------- the pane's conversation (invariants 329, 330) ----------

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

/**
 * The PR's review threads, from the pane's one read (invariant 329): open ones first, oldest first, each with Reply and
 * Resolve; resolved ones fold. A write updates the read in place (no read again), and the list reads again for its
 * threads column. Resolve and Unresolve move the thread at once and move it back with a toast if GitHub refuses.
 */
function Conversation({ ctx, row, detail, queryKey }: { ctx: RowCtx; row: Row; detail: PrDetail; queryKey: readonly unknown[] }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const queryClient = useQueryClient(); const toast = useToast();
  const write = useRpc(prThreadRpc); const read = useRpc(prDetailRpc);
  const [showResolved, setShowResolved] = useKept(`prs:${row.key}:resolved-open`, false);
  const [paging, setPaging] = useState(false);
  const { open, resolved } = conversation(detail.threads);
  const put = (thread: ReviewThread) => queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, threads: d.threads.map(x => x.id === thread.id ? thread : x) } : d);
  const act = async (t: ReviewThread, action: ThreadAction, body?: string): Promise<boolean> => {
    // Resolve and Unresolve read as done at once; a refusal puts the thread back.
    if (action !== "reply") put({ ...t, resolved: action === "resolve" });
    try {
      const out = await write({ key: row.key, thread: t.id, action, ...(body !== undefined ? { body } : {}) });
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
      const page = await read({ key: row.key, after: detail.threadsCursor });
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
    {open.map(t => <ThreadCard key={t.id} ctx={ctx} row={row} thread={t} onAct={act} />)}
    {resolved.length > 0 && <Pressable accessibilityRole="button" aria-expanded={showResolved} accessibilityLabel={`${resolved.length} resolved ${resolved.length === 1 ? "thread" : "threads"}, ${showResolved ? "shown" : "folded"}`} onPress={() => setShowResolved(v => !v)}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: compact ? 44 : 28, paddingHorizontal: 4, borderRadius: 6, backgroundColor: hovered(state) ? c.surface1 : "transparent" })}>
      <Icon name={showResolved ? "ChevronDown" : "ChevronRight"} size={13} color={c.foregroundMuted} />
      <Icon name="CircleCheck" size={13} color={c.foregroundMuted} />
      <Text style={{ color: c.foregroundMuted, fontSize: 13 }}>{`${resolved.length} resolved`}</Text>
    </Pressable>}
    {showResolved && resolved.map(t => <ThreadCard key={t.id} ctx={ctx} row={row} thread={t} onAct={act} />)}
    {detail.threadsCursor && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} compact={compact} kind="ghost" icon="ChevronsDown" title={paging ? "Reading…" : `Show more · ${detail.threadsTotal - detail.threads.length}`} disabled={paging} onPress={() => void more()} />
    </View>}
  </View>;
}

// ---------- the pane's anchor line and files (invariant 331) ----------

type Measured = { measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void };
type Anchor = "description" | "conversation" | "files";
const ANCHOR_H = 40;

/** Description · Conversation 4 · Files 7, held at the pane's top while it scrolls; each jumps to its section. */
function AnchorLine({ ctx, detail, onJump }: { ctx: RowCtx; detail: PrDetail; onJump: (to: Anchor) => void }) {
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
function Files({ ctx, row, detail, queryKey }: { ctx: RowCtx; row: Row; detail: PrDetail; queryKey: readonly unknown[] }) {
  const { theme, compact, inbox } = ctx; const c = theme.colors;
  const queryClient = useQueryClient(); const toast = useToast();
  const read = useRpc(prDetailRpc);
  const [paging, setPaging] = useState(false);
  const more = async () => {
    if (!detail.filesCursor) return;
    setPaging(true);
    try {
      const page = await read({ key: row.key, filesAfter: detail.filesCursor });
      queryClient.setQueryData<PrDetail>(queryKey, d => d ? { ...d, files: [...d.files.filter(x => !page.files.some(n => n.path === x.path)), ...page.files], filesCursor: page.filesCursor } : d);
    } catch (error) { toast.error(`Couldn't read more files: ${errorText(error)}`); }
    finally { setPaging(false); }
  };
  if (!detail.files.length) return null;
  const total = detail.filesTotal || detail.files.length;
  return <View accessibilityLabel="Files" testID="follow-up-pr-files" style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
      <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>Files</Text>
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`${total} · `}<Text style={{ color: c.statusSuccess }}>{`+${row.pr.additions}`}</Text>{" "}<Text style={{ color: c.statusDanger }}>{`−${row.pr.deletions}`}</Text></Text>
    </View>
    <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, overflow: "hidden" }}>
      {detail.files.map((f, i) => <FileRow key={f.path} ctx={ctx} row={row} file={f} first={i === 0} />)}
    </View>
    {detail.filesCursor && <View style={{ alignSelf: "flex-start" }}>
      <Button theme={theme} compact={compact} kind="ghost" icon="ChevronsDown" title={paging ? "Reading…" : `Show more files · ${total - detail.files.length}`} disabled={paging} onPress={() => void more()} />
    </View>}
    {!compact && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{`Line comments are on ${changeNoun([row.pr.repo]).site} for now.`}</Text>}
  </View>;
}

function FileRow({ ctx, row, file: f, first }: { ctx: RowCtx; row: Row; file: PrFile; first: boolean }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const [open, setOpen] = useKept(`prs:${row.key}:file:${f.path}`, false);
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
    {open && <Patch ctx={ctx} row={row} file={f} />}
  </View>;
}

/** One file's patch, read when it opens (follow.pr-patch) and kept for the PR's head. Lines wrap: nothing scrolls sideways (invariant 155). */
function Patch({ ctx, row, file: f }: { ctx: RowCtx; row: Row; file: PrFile }) {
  const { theme, compact, inbox } = ctx; const c = theme.colors;
  const read = useRpc(prPatchRpc);
  const q = useQuery({ queryKey: ["follow-up", "pr-patch", row.key, row.pr.headSha, f.path], queryFn: () => read({ key: row.key, path: f.path }), staleTime: 30 * 60_000 });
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
    {all > PATCH_LINES && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(`${row.pr.url}/files`)} style={state => ({ ...focusRing(focused(state), c, true), ...pad, minHeight: compact ? 44 : undefined })}>
      <Text style={{ color: c.foregroundMuted, fontSize: 12.5 }}>{`${all - PATCH_LINES} more lines · `}<Text style={{ color: c.accent }}>{`Open on ${changeNoun([row.pr.repo]).site}`}</Text></Text>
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

function ThreadCard({ ctx, row, thread: t, onAct }: { ctx: RowCtx; row: Row; thread: ReviewThread; onAct: (t: ReviewThread, action: ThreadAction, body?: string) => Promise<boolean> }) {
  const { theme, compact, now } = ctx; const c = theme.colors; const tx = text(c, compact);
  // The reply field and its words survive a view rebuild (invariant 184).
  const [replying, setReplying] = useKept(`prs:${row.key}:${t.id}:replying`, false);
  const [words, setWords] = useKept(`prs:${row.key}:${t.id}:reply`, "");
  const [sending, setSending] = useState(false);
  const site = changeNoun([row.pr.repo]).site;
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
          {i === 0 && t.more > 0 && <Pressable accessibilityRole="link" onPress={() => ctx.openLink(first!.url || row.pr.url)} style={{ alignSelf: "flex-start", minHeight: compact ? 44 : 24, justifyContent: "center" }}>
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

type PaneButton = { title: string; icon?: string; primary?: boolean; run: () => void };

/** The pane's actions for the row's section, each the same follow.pr-batch path as the row's own button. */
function paneButtons(ctx: RowCtx, row: Row): PaneButton[] {
  const p = row.pr;
  // An action the forge can't take here is left out (FORGE_ACTIONS): never a button that fails.
  const b: PaneButton[] = [];
  const add = (action: BatchKind, x: PaneButton) => { if (forgeActs(p.repo, action)) b.push(x); };
  if (p.state !== "OPEN") return b;
  if (row.section === "review") add("approve", { title: "Approve", icon: "Check", primary: true, run: () => ctx.act("approve", [row.key]) });
  // Auto-merge is the Status block's "Merge when ready" switch, never a second button here.
  if (row.section === "ready" && row.primary?.action === "merge") add("merge", { title: row.primary.label, icon: "GitMerge", primary: true, run: () => ctx.act("merge", [row.key]) });
  if (row.section === "noreviewers") add("add_reviewers", { title: "Add reviewers", icon: "UserPlus", primary: true, run: () => ctx.act("add_reviewers", [row.key]) });
  if (row.section === "drafts") add("ready", { title: "Ready for review", primary: true, run: () => ctx.act("ready", [row.key]) });
  return b;
}

function ActionsRow({ ctx, row, state, dock = false }: { ctx: RowCtx; row: Row; state: { text: string; tone: Tone }; dock?: boolean }) {
  const { theme, compact } = ctx; const c = theme.colors;
  const p = row.pr;
  const buttons = paneButtons(ctx, row);
  const busy = ctx.outcomes[row.key]?.phase === "running";
  // Open workspace when a tracked workspace owns the PR, else Send to an agent: Dispatch's form with the PR and the
  // page's words, which starts nothing until the developer picks an action there (invariant 371).
  const workspace = p.workspace && ctx.openWorkspace ? { title: "Open workspace", icon: "PanelRightOpen", run: () => ctx.openWorkspace!(p.workspace!) }
    : ctx.dispatchOn ? { title: "Send to an agent", icon: "Bot", run: () => openNew({ source: p.url, note: sendWords(row) }) } : null;
  const stateWord = <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: toneInk(c, state.tone) }} />
    <Text style={{ color: toneInk(c, state.tone), fontSize: compact ? 13 : 12, fontWeight: "600" }}>{state.text}</Text>
  </View>;
  if (dock) return <View style={{ gap: 8 }}>
    {stateWord}
    {(buttons.length > 0 || workspace) && <View style={{ flexDirection: "row", gap: 8 }}>
      {buttons.slice(0, 2).map(b => <View key={b.title} style={{ flex: 1 }}><Button theme={theme} compact kind={b.primary ? "primary" : "secondary"} icon={b.icon} title={b.title} grow disabled={busy} onPress={b.run} /></View>)}
      {workspace && <View style={{ flex: buttons.length ? undefined : 1 }}><Button theme={theme} compact kind="secondary" icon={workspace.icon} title={buttons.length ? (p.workspace ? "Workspace" : "Agent") : workspace.title} accessibilityLabel={workspace.title} grow={!buttons.length} onPress={workspace.run} /></View>}
    </View>}
  </View>;
  return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
    {buttons.map(b => <Button key={b.title} theme={theme} kind={b.primary ? "primary" : "secondary"} icon={b.icon} title={b.title} disabled={busy} onPress={b.run} />)}
    {stateWord}
    <View style={{ flex: 1 }} />
    {workspace && <Button theme={theme} kind="ghost" icon={workspace.icon} title={workspace.title} onPress={workspace.run} />}
  </View>;
}

function Block({ theme, label, children, action }: { theme: Theme; label: string; children: ReactNode; action?: ReactNode }) {
  const c = theme.colors;
  const head = <Text accessibilityRole="header" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600", letterSpacing: 0.5, textTransform: "uppercase" }}>{label}</Text>;
  return <View style={{ gap: 8 }}>
    {action ? <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 }}><View style={{ flex: 1 }}>{head}</View>{action}</View> : head}
    {children}
  </View>;
}

function StackRail({ ctx, row, prs, compact, onSwitch }: { ctx: RowCtx; row: Row; prs: InboxPr[]; compact: boolean; onSwitch: (key: string) => void }) {
  const { theme, now, inbox } = ctx; const c = theme.colors;
  const top = [...prs].reverse(); // head at the top, base at the bottom by the trunk
  const open = prs.filter(p => p.state === "OPEN");
  const merged = prs.filter(p => p.state === "MERGED").length;
  // Merging the highest PR whose row offers Merge merges the ones under it first (batchPlan); its Merge N is the run
  // from the base that is ready on its own terms (mergeCount), so the rail never offers to merge past a PR that isn't.
  const highestRow = open.map(p => inbox.rows.get(prKey(p))).filter(r => r?.primary?.action === "merge").pop();
  const highest = highestRow?.key;
  const count = highestRow ? open.findIndex(p => prKey(p) === highestRow.key) + 1 : 0;
  return <View accessibilityLabel="Stack" style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, paddingVertical: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingBottom: 4 }}>
      <Icon name="Layers" size={13} color={c.foregroundMuted} />
      <Text style={{ flex: 1, color: c.foreground, fontSize: 13, fontWeight: "600" }}>{`Stack · ${open.length} open${merged ? `, ${merged} merged` : ""}`}</Text>
      {highest && <SmallButton theme={theme} compact={compact} title={count === open.length ? `Merge stack · ${count}` : `Merge ${count} of ${open.length}`} icon="GitMerge" kind="secondary" onPress={() => ctx.act("merge", [highest])} />}
      <IconButton theme={theme} compact={compact} icon="Copy" label="Copy stack" tooltip onPress={() => void runAction({ label: "Copy stack", run: () => copyText(stackLines(prs)), success: "Stack copied", failure: "Couldn't copy the stack" })} />
    </View>
    {top.map((p, i) => {
      const key = prKey(p); const cur = key === row.key;
      const idx = prs.indexOf(p); const parent = idx > 0 ? prs[idx - 1]! : null;
      const pill = railPill(p, parent);
      const ink = toneInk(c, pill.tone);
      const m = p.state === "MERGED";
      const inList = inbox.rows.has(key);
      return <Pressable key={key} accessibilityRole="button" aria-selected={cur} disabled={!inList} accessibilityLabel={`${refOf(p.repo, p.number)} ${p.title}, ${pill.text}`} onPress={() => onSwitch(key)}
        style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "stretch", gap: 8, marginHorizontal: 6, paddingHorizontal: 6, minHeight: compact ? 44 : 30, borderRadius: 6, backgroundColor: cur ? c.surface2 : hovered(state) && inList ? c.surface1 : "transparent" })}>
        <View style={{ width: 14, alignItems: "center" }}>
          <View style={{ width: 2, flex: 1, backgroundColor: i === 0 ? "transparent" : c.border }} />
          <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: ink, backgroundColor: m ? ink : c.surface0 }} />
          <View style={{ width: 2, flex: 1, backgroundColor: c.border }} />
        </View>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: m ? c.foregroundMuted : c.foreground, fontSize: compact ? 14 : 13, fontWeight: cur ? "600" : "400" }}>
            <Text style={{ color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>{`${refOf(p.repo, p.number)} `}</Text>{p.title}
          </Text>
          {p.threads.total > 0 && !compact && <Text accessibilityLabel={threadsWords(p)} style={{ color: toneInk(c, threadsTone(p)), fontSize: 12, fontVariant: ["tabular-nums"] }}>{`${p.threads.resolved}/${p.threads.total}`}</Text>}
          <View style={{ paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, backgroundColor: withAlpha(pill.tone === "muted" ? c.foregroundMuted : ink, isLight(c) ? 0.12 : 0.18) }}>
            <Text numberOfLines={1} style={{ color: ink, fontSize: 11, lineHeight: 16, fontWeight: "600" }}>{pill.text}</Text>
          </View>
          {!compact && <Text style={{ width: 28, textAlign: "right", color: c.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{age(p, now)}</Text>}
        </View>
      </Pressable>;
    })}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 6, paddingHorizontal: 6, minHeight: 22 }}>
      <View style={{ width: 14, alignItems: "center" }}><View style={{ width: 10, height: 2, backgroundColor: c.foregroundMuted }} /></View>
      <Text style={{ color: c.foregroundMuted, fontSize: 12, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>{prs[0]!.baseRef}</Text>
    </View>
  </View>;
}

/** The pane's facts. Status reads the row's three glyphs in the same words as their hover tips (paneFacts). */
function Facts({ ctx, row, state, compact, folded, detail }: { ctx: RowCtx; row: Row; state: { text: string; tone: Tone }; compact: boolean; folded: boolean; detail: PrDetail | undefined }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr; const ck = p.checks;
  const glyphs = paneFacts(row);
  // Narrow pane and phone: the column folds into lines (invariant 376), each opening its block in place. Pick
  // reviewers… from the row menu opens Reviewers, where the picker is.
  const [opened, setOpened] = useKept<string | null>(`prs:${row.key}:fact`, null);
  const showing = (id: string) => opened === id || (id === "reviewers" && ctx.picking === row.key);
  const canAuto = p.state === "OPEN" && !p.draft && p.canMerge;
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
    assignees: detail?.assignees.length ? <People theme={theme} people={detail.assignees} t={t} /> : null,
  };
  if (folded) return <View style={{ gap: 6 }}>
    {statusLines}
    <View style={{ borderTopWidth: 1, borderTopColor: c.border }}>
      {foldedFacts(p, detail).map(f => {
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
    <Block theme={theme} label="Reviewers" action={<IconButton theme={theme} icon="RefreshCw" label={`Read ${changeNoun([p.repo]).site} again`} tooltip spinning={ctx.refreshing} disabled={ctx.refreshing} onPress={ctx.refresh} />}>{blocks.reviewers}</Block>
    {!!detail?.linked.length && <Block theme={theme} label="Linked">{blocks.linked}</Block>}
    {blocks.assignees && <Block theme={theme} label="Assignees">{blocks.assignees}</Block>}
    {!!p.labels?.length && <Block theme={theme} label="Labels">
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{p.labels.map(l => <View key={l} style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1, borderColor: c.border }}><Text style={{ color: c.foreground, fontSize: 12 }}>{l}</Text></View>)}</View>
    </Block>}
  </View>;
}

function People({ theme, people, t }: { theme: Theme; people: { login: string; name?: string }[]; t: ReturnType<typeof text> }) {
  return <View style={{ gap: 6 }}>{people.map(a => <View key={a.login} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
    <Disc theme={theme} name={a.name ?? a.login} size={20} />
    <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>{a.name ?? a.login}</Text>
  </View>)}</View>;
}

/** Checks: the bar, the failed ones by name, and View all (every check in place from the pane's read, else the forge's tab). */
function ChecksFacts({ ctx, row, detail, compact }: { ctx: RowCtx; row: Row; detail: PrDetail | undefined; compact: boolean }) {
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
function ReviewersFacts({ ctx, row, detail, compact, folded }: { ctx: RowCtx; row: Row; detail: PrDetail | undefined; compact: boolean; folded: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const p = row.pr;
  const picking = ctx.picking === row.key;
  return <View style={{ gap: 6 }}>
    {p.reviewers.length ? p.reviewers.map(r => <View key={r.login} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Disc theme={theme} name={r.name ?? r.login} size={20} mark={r.state} team={r.team} />
      <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>{r.name ?? r.login}{r.bot ? <Text style={{ color: c.foregroundMuted }}> · bot</Text> : null}</Text>
      <Text style={{ color: r.state === "approved" ? c.statusSuccess : r.state === "changes" ? warnInk(c) : c.foregroundMuted, fontSize: 12 }}>{r.state === "approved" ? "Approved" : r.state === "changes" ? "Changes" : r.state === "commented" ? "Commented" : "Requested"}</Text>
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
function LinkedFacts({ ctx, detail, compact }: { ctx: RowCtx; detail: PrDetail | undefined; compact: boolean }) {
  const { theme } = ctx; const c = theme.colors; const t = text(c, compact);
  const items = detail?.linked ?? [];
  if (!items.length) return <Text style={t.meta}>Nothing linked</Text>;
  const tone = (x: PrIssue["tone"]) => x === "done" ? mergedColor(c) : x === "active" ? c.accent : x === "cancelled" ? c.foregroundMuted : c.foregroundMuted;
  return <View style={{ gap: 4 }}>{items.map(issue => <Pressable key={issue.key} accessibilityRole={issue.url ? "link" : undefined} disabled={!issue.url} onPress={() => issue.url && ctx.openLink(issue.url)}
    accessibilityLabel={[issue.key, issue.title, issue.status].filter(Boolean).join(", ")}
    style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 44 : 26, borderRadius: 4, backgroundColor: hovered(state) && issue.url ? c.surface1 : "transparent" })}>
    <Icon name={issue.kind === "issue" ? "CircleDot" : "SquareKanban"} size={13} color={tone(issue.tone)} />
    <Text numberOfLines={1} style={[t.body, { flex: 1 }]}>
      <Text style={{ color: c.foregroundMuted, fontVariant: ["tabular-nums"] }}>{issueRef(issue)}</Text>
      {issue.title ? <RichText plain>{` ${issue.title}`}</RichText> : null}
    </Text>
    {issue.status && <Text style={{ color: tone(issue.tone), fontSize: 12 }}>{issue.status}</Text>}
  </Pressable>)}</View>;
}
