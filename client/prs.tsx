import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { markPrsShown, notePrsNoun, PRS_KEY } from "./prs-entry";
import { useFeatureOn } from "./features";
import { Pressable, Text } from "./text";
import { Button, errorText, IconButton, SubmitScope, bottomInset, text, focusRing, rowDomId, useNow, type Theme } from "./kit";
import { focusRow, useListKeys } from "./list-keys";
import { KeysSheet } from "./catch-up";
import { extendSelection, keyBatch, keyTargets, nextSectionKey, prsKey, prsKeysSheet } from "../shared/prs-keys";
import { isLight, withAlpha } from "./theme";
import { ResizableSplit } from "./split";
import { useOpenLink } from "./open-link";
import { PagedRows } from "./paged-list";
import { useHoverWithin } from "./hover-within";
import { changeNoun, forgeOf, parsePrKey, refOf, prRef } from "../shared/forge";
import { prBatchRpc, prInboxRpc, prSeenRpc, setPrSectionsRpc } from "../shared/contracts";
import { Field } from "./field";
import { QueryField } from "./home-chrome";
import { copyText } from "@getpaseo/plugin/client/ui";
import { RowMenu, useRowMenuTrigger, type DomNode, type MenuAnchor, type RowMenuOpen } from "./row-menu";
import { runPrAction, runSectionAction } from "./row-actions";
import { applySectionOp, checkSection, filtersChanged, SECTION_WORDS, sectionMenu, sectionTally, type SectionOp } from "../shared/pr-sections";
import { Modal } from "@getpaseo/plugin/client/ui";
import { DialogFrame } from "./dialog-frame";
import { dismissToast, pushToast, runAction, updateToast } from "./toast-store";
import { ToastHost } from "./toasts";
import { UNDO_MS, UNDO_WAIT_MS, undoFlow } from "../shared/pr-undo";
import { openNew } from "./new";
import { reviewerSettingsKey } from "./reviewers";
import { setReviewerConfig } from "../shared/reviewers";
import { prRowMenu, retryReviewers, sendWords, stackLines } from "../shared/pr-menu";
import { saveReviewersRpc } from "../shared/contracts";
import type { RowMenuItem } from "../shared/row-menu";
import type { Workstream } from "../shared/home";
import { useKept } from "./kept";
import { ANCHOR_GAP, ANCHOR_H, AnchorLine, Disc, Facts, GLYPH_ICON, MONO, PrDetailBody, SmallButton, toneInk, warnInk, useDescription, type Anchor, type DetailAnchors, type Measured } from "./pr-detail";
import { subjectOfInbox } from "../shared/pr-subject";
import { ReviewButton, useQuoting } from "./pr-review";
import { startEvent, type ReviewEvent } from "../shared/pr-review";
/** Kept here too for tests that import it from the page (tests/pr-copy-line.test.ts). */
export { CodeText } from "./pr-detail";
import {
  ago, age, batchOf, forgeActs, buildInbox, inboxInputOf, drawnSections, searchInbox, sectionAsks, countLine, mergeState, narrowWord, outcomeButton, outcomeWord, pageColumns, pageOffered, prKey, PREVIEW, railPill, refusedLine,
  editLink,
  rowLabel, CUSTOM_MAX, SORTS, statusGlyphs, threadsTone, threadsWords, type Action, type BatchKind, type Column, type Glyph, type Inbox, type InboxPr,
  type Outcome, type PageNoun, type PrInboxView, type PrSections, type Row, type Section, type SectionPref, type Tone,
  refuseWhy,
  compactRef, rowSubLine, threadsShort,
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
const POLL_MS = 60_000;
/** How soon the page reads again while the worker's search runs. */
const READING_MS = 1_500;

const hovered = (s: unknown) => !!(s as { hovered?: boolean }).hovered;
const focused = (s: unknown) => (s as { focused?: boolean }).focused;

/** The page's outcome words take the actions a row shows; Undo's two (draft, auto_merge_off) read as their opposite's. */
const OUTCOME_ACTION: Record<string, Action | undefined> = { approve: "approve", merge: "merge", add_reviewers: "add_reviewers", auto_merge: "auto_merge", ready: "ready", send_fix: "send_fix" };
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
  // "/" searches the page (invariant 379): every section keeps its matches, in place, and its count follows.
  const [search, setSearch] = useState(""); const [searching, setSearching] = useState(false);
  const searchRef = useRef<import("react-native").TextInput | null>(null);
  const openSearch = () => { setSearching(true); searchRef.current?.focus(); };
  // The worker's read carries whom Add reviewers asks (invariant 395), so the row names who the click asks.
  const read = useMemo(() => buildInbox(v ? { ...inboxInputOf(v, now), repo } : { prs: [], logins: [], now, repo }), [v, now, repo]);
  const inbox = useMemo(() => searchInbox(read, search), [read, search]);
  /** The review box open on a PR, with its first verdict (invariant 384; the row's Submit review · N opens it too). */
  const [reviewing, setReviewing] = useState<{ key: string; event: ReviewEvent } | null>(null);
  const quoting = useQuoting();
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
    // Undo (invariant 372): one toast for the whole batch, whose Undo runs the inverse through follow.pr-batch. It
    // shows at once (undoFlow), and the forge's answer narrows it to what changed. An Undo's own run offers no Undo.
    const undoAction = (onUndo: () => void) => [{ label: "Undo", onPress: onUndo }];
    const undo = undoing ? null : undoFlow(action, keys, {
      push: (message, onUndo, waiting) => pushToast("success", message, undoAction(onUndo), { durationMs: waiting ? UNDO_WAIT_MS : UNDO_MS, keep: true }),
      update: (id, message, onUndo) => { updateToast(id, "success", message, undoAction(onUndo), { durationMs: UNDO_MS, keep: true }); },
      dismiss: dismissToast,
      run: (a, k, who) => act(a, k, who, true),
    });
    batch({ action, keys, ...(reviewers?.length ? { reviewers } : {}) }).then(async r => {
      if (r.refused.length) toast.show(r.refused.length === 1 ? r.refused[0]!.why : `${r.refused.length} weren't changed: ${r.refused[0]!.why}`, { variant: "warning" });
      undo?.settle(r.results);
      // The server's outcome (follow.pr-inbox `outcomes`) takes over from the local "running" once it's read.
      await cache.invalidateQueries({ queryKey: PRS_KEY });
      clear();
    }, e => {
      undo?.settle([]);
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
    // A new or changed filter is searched on the next read, so read now: its section shows its count in seconds.
    saveSections(next).then(saved => { const now = cache.getQueryData<PrInboxView>(PRS_KEY); if (now) setView({ ...now, sections: saved }); if (filtersChanged(v.sections, saved)) void cache.invalidateQueries({ queryKey: PRS_KEY }); },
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
    reviewing, openReview: (key, event) => { setReviewing(event ? { key, event } : null); if (event && open !== key) openRow(key); },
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
        case "search": openSearch(); return true;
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
    merge: keyMerge, approve: keyApprove, cursor, quote: quoting,
  })} /> : null;

  // The phone's PR screen (params.item): the host's ← returns to the list.
  useEffect(() => { if (compact && params.item) markSeen(params.item); }, [compact, params.item, v === undefined]);

  const toasts = <ToastHost theme={theme} compact={compact} />;
  const header = <PageHeader ctx={ctx} view={view} meta={metaLine(v, now, inbox.noun)} warn={!!v?.error || !!v?.waitUntil} repo={repo} onRepo={setRepo} deps={deps}
    selecting={selecting} onSelecting={() => { setSelecting(s => !s); clearSelection(); }} refreshing={refreshing || !!v?.reading} onRefresh={refresh} onSearch={openSearch} onKeys={listOn && Platform.OS === "web" ? () => setKeysOpen(o => !o) : undefined} />;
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
  const typed = search.trim();
  const hits = new Set(inbox.sections.flatMap(s => s.rows.map(r => r.key))).size;
  const searchLine = !empty && (searching || search) ? <View style={{ flexDirection: "row", paddingHorizontal: compact ? 16 : 20, paddingBottom: compact ? 8 : 10 }}>
    <QueryField theme={theme} inputRef={searchRef} slashHint="/" value={search} onChange={setSearch} icon="Search" dense={compact} autoFocus
      placeholder={["Search titles, numbers, authors, repositories and workspaces", "Search"]}
      count={typed ? `${hits} found` : undefined} onEscape={() => { setSearch(""); setSearching(false); }} />
  </View> : null;
  const noMatch = typed && !hits ? <Text style={[text(c, compact).meta, { paddingHorizontal: compact ? 16 : 0, paddingVertical: 12 }]}>{`No ${inbox.noun.one} matches “${typed}”.`}</Text> : null;
  const paneRow = open && !compact ? inbox.rows.get(open) ?? null : null;
  // Custom sections follow the built-in ones as cards of their own, even empty (their card says why), unless hidden.
  const shownSections = drawnSections(inbox, focus, typed);
  const bar = selected.length > 0 ? <BatchBar ctx={ctx} onClear={() => { clearSelection(); if (compact) setSelecting(false); }} /> : null;
  const focusLine = focus ? <FocusLine theme={theme} compact={compact} name={inbox.sections.find(s => s.id === focus)?.name ?? ""} onClear={() => setFocus(null)} /> : null;

  if (compact) return <View style={{ flex: 1, backgroundColor: c.surface0 }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: bar ? 168 : 48 }}>
      {header}
      {searchLine}
      {noMatch}
      {empty ? <EmptyPage theme={theme} compact repos={inbox.repos} noun={inbox.noun} /> : shownSections.map(s => <PhoneSection key={s.id} ctx={ctx} section={s} />)}
      {!empty && !focus && !typed && <AddSectionButton ctx={ctx} />}
    </ScrollView>
    {bar && <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface0, paddingHorizontal: 16, paddingTop: 10, ...bottomInset(true) }}>{bar}</View>}
    {rowMenu}
    {formDialog}
    {toasts}
  </View>;

  const list = (narrowCounts: boolean) => <ListColumn ctx={ctx} header={header} bar={bar} empty={empty} counts={narrowCounts} sections={shownSections} focusLine={focusLine}
    add={narrowCounts && !focus && !typed} search={searchLine} noMatch={noMatch} />;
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
  /** The review box (invariant 384): which PR's is open and its first verdict; null closes it. */
  reviewing: { key: string; event: ReviewEvent } | null; openReview: (key: string, event: ReviewEvent | null) => void;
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

/** The page's two-way switch: List or Stats (the host bar and the heading already name the page; say it once). */
function ViewSwitch({ theme, compact, view, onView }: { theme: Theme; compact: boolean; view: "list" | "stats"; onView?: (v: "list" | "stats") => void }) {
  const c = theme.colors;
  const seg = (v: "list" | "stats", label: string) => <Pressable key={v} accessibilityRole="tab" aria-selected={view === v} accessibilityState={{ selected: view === v }} onPress={() => onView?.(v)}
    style={state => ({ ...focusRing(focused(state), c), minHeight: compact ? 40 : 28, paddingHorizontal: compact ? 14 : 12, justifyContent: "center", borderRadius: 5,
      backgroundColor: view === v ? c.surface0 : hovered(state) ? withAlpha(c.foregroundMuted, 0.08) : "transparent", ...(view === v ? { boxShadow: isLight(c) ? "0px 1px 2px rgba(0,0,0,0.12), 0px 0px 0px 1px rgba(0,0,0,0.06)" : "0px 0px 0px 1px rgba(255,255,255,0.10)" } : {}) } as object)}>
    <Text style={{ color: view === v ? c.foreground : c.foregroundMuted, fontSize: compact ? 14 : 13, fontWeight: view === v ? "600" : "500" }}>{label}</Text>
  </Pressable>;
  return <View accessibilityRole="tablist" style={{ flexDirection: "row", padding: 2, gap: 2, borderRadius: 7, backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.1 : 0.16), alignSelf: "flex-start" }}>
    {seg("list", "List")}{seg("stats", "Stats")}
  </View>;
}

function PageHeader({ ctx, view, meta, warn, repo, onRepo, deps, selecting, onSelecting, refreshing, onRefresh, onKeys, onSearch }: {
  /** Opens the page's search ("/" from the keyboard). */ onSearch: () => void;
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
  const sw = <ViewSwitch theme={theme} compact={compact} view={view} onView={deps.onView} />;
  if (compact) return <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6, gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{sw}</View>
      {view === "list" && inbox.rows.size > 0 && <Button theme={theme} compact kind="ghost" title={selecting ? "Done" : "Select"} onPress={onSelecting} />}
      {view === "list" && inbox.rows.size > 0 && <IconButton theme={theme} compact icon="Search" label="Search" onPress={onSearch} />}
      <IconButton theme={theme} compact icon="Settings" label={`${noun} settings`} onPress={() => deps.openSettings?.()} />
    </View>
    {view === "list" && (picker ? <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>{picker}{metaText}</View> : metaText)}
  </View>;
  return <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10, gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text accessibilityRole="header" numberOfLines={1} style={[t.headline, { flex: 1, minWidth: 0 }]}>{view === "stats" ? `${noun} · Stats` : noun}</Text>
      {view === "list" && inbox.rows.size > 0 && <IconButton theme={theme} icon="Search" label="Search (/)" tooltip onPress={onSearch} />}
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
    const tally = sectionTally(s);
    const muted = tally === 0 || s.hidden;
    const press = () => s.hidden ? ctx.savePref(s.id, { hidden: false }) : onFocus(active ? null : s.id);
    return <Pressable key={s.id} accessibilityRole="button" aria-selected={active} accessibilityLabel={`${s.name}, ${tally === "refused" ? SECTION_WORDS.refused : tally === "reading" ? SECTION_WORDS.reading(s.custom?.filter ?? "") : tally}${s.hidden ? ", hidden. Show it" : ""}`} onPress={press}
      style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 6, backgroundColor: active ? c.surface2 : hovered(state) ? c.surface1 : "transparent" })}>
      <Text numberOfLines={2} style={{ flex: 1, minWidth: 0, color: muted ? c.foregroundMuted : c.foreground, fontSize: 13, lineHeight: 18, fontWeight: active ? "600" : "400" }}>{s.nav}</Text>
      {s.hidden ? <Icon name="EyeOff" size={12} color={c.foregroundMuted} />
        // A refused filter never reads as "0 match" (invariant 375); one not searched yet spins, never an empty count.
        : tally === "refused" ? <Icon name="CircleAlert" size={12} color={c.statusDanger} />
        : <Tally theme={theme} tally={tally} size={12} />}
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

function ListColumn({ ctx, header, bar, empty, counts, sections, focusLine, add, search, noMatch }: { ctx: RowCtx; header: ReactNode; bar: ReactNode; empty: boolean; counts: boolean; sections: Section[]; focusLine: ReactNode;
  /** The search field under the header, and its "No PR matches" line (invariant 379). */ search: ReactNode; noMatch: ReactNode;
  /** Add section ends the cards (the sections column, which has it, isn't drawn: a PR is open). */ add: boolean }) {
  const { theme, inbox } = ctx; const c = theme.colors;
  const [w, setW] = useState(0);
  const wide = w >= WIDE_LIST;
  const grid = pageGrid(sections, ctx);
  return <View style={{ flex: 1, minWidth: 0 }} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}>
    {header}
    {search}
    {counts && !empty && <View accessibilityLabel="Sections" style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4, rowGap: 2, paddingHorizontal: 20, paddingBottom: 8 }}>
      {countLine(inbox.sections).map((x, i, all) => <Text key={x.id} accessibilityLabel={`${x.name}, ${x.text.split(" ").pop()}`} style={{ color: i === 0 ? c.foreground : c.foregroundMuted, fontSize: 12, lineHeight: 18, fontVariant: ["tabular-nums"] }}>{x.text}{i < all.length - 1 ? " ·" : ""}</Text>)}
    </View>}
    {focusLine}
    {bar && <View style={{ paddingHorizontal: 20, paddingBottom: 10 }}>{bar}</View>}
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 48, gap: 12 }}>
      {noMatch}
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

/** A section's count beside its name: the number, or a spinner while its search hasn't run yet (never an empty count). */
function Tally({ theme, tally, size }: { theme: Theme; tally: ReturnType<typeof sectionTally>; size: number }) {
  const c = theme.colors;
  if (tally === "refused") return null;
  if (tally === "reading") return <Icon name="LoaderCircle" size={size} color={c.foregroundMuted} />;
  return <Text style={{ color: c.foregroundMuted, fontSize: size, fontVariant: ["tabular-nums"] }}>{tally}</Text>;
}
const tallyWords = (s: Section) => { const t = sectionTally(s); return t === "refused" ? SECTION_WORDS.refused : t === "reading" ? SECTION_WORDS.reading(s.custom?.filter ?? "") : String(t); };

function SectionCard({ ctx, section, wide, grid }: { ctx: RowCtx; section: Section; wide: boolean; grid: Grid }) {
  const { theme } = ctx; const c = theme.colors;
  const [all, setAll] = useState(false);
  const folded = section.folded;
  const { cols, widths, hoverAction } = grid;
  const muted = section.id === "merging";
  return <View accessibilityLabel={section.name} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8, backgroundColor: c.surface0, overflow: "hidden" }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 12, paddingRight: 6, minHeight: 38, backgroundColor: withAlpha(c.foregroundMuted, isLight(c) ? 0.04 : 0.06), borderBottomWidth: folded ? 0 : 1, borderBottomColor: c.border }}>
      <Pressable accessibilityRole="button" aria-expanded={!folded} accessibilityLabel={`${section.name}, ${tallyWords(section)}`} onPress={() => ctx.savePref(section.id, { folded: !folded })} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 }}>
        <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={13} color={c.foregroundMuted} />
        <Text accessibilityRole="header" style={{ color: muted ? c.foregroundMuted : c.foreground, fontSize: 13, lineHeight: 18, fontWeight: "600" }}>{section.name}</Text>
        <Tally theme={theme} tally={sectionTally(section)} size={12} />
        {section.custom && <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12, fontFamily: MONO, marginLeft: 4 }}>{section.custom.filter}</Text>}
      </Pressable>
      {!folded && section.sort !== "updated" && <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>{SORTS[section.sort]}</Text>}
      {section.id === "noreviewers" && <AskAll ctx={ctx} section={section} />}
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

/**
 * No reviewers yet's own button (invariant 395): asks every row on the card that names someone, each its own people,
 * in one click through follow.pr-batch (one Undo toast for all). Shown from two such rows; one row has its own button.
 */
function AskAll({ ctx, section }: { ctx: RowCtx; section: Section }) {
  const keys = sectionAsks(section).filter(k => ctx.outcomes[k]?.phase !== "running" && !ctx.outcomes[k]);
  if (keys.length < 2) return null;
  return <SmallButton theme={ctx.theme} compact={ctx.compact} title={ctx.compact ? `Add all ${keys.length}` : `Add reviewers to all ${keys.length}`} icon={ctx.compact ? undefined : "UserPlus"} onPress={() => ctx.act("add_reviewers", keys)} />;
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
  const labels = rows.map(r => { const o = ctx.outcomes[r.key]; return o ? outcomeButton(o).label : r.primary?.label ?? ""; });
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
    <Disc theme={theme} name={row.pr.author.name} login={row.pr.author.login} repo={row.pr.repo} size={size} />
  </View>;
}


/** One status glyph: its words are its hover tip (web `title`) and its accessibility label, the same words as the pane's. */
function GlyphIcon({ theme, g, size = 14 }: { theme: Theme; g: Glyph; size?: number }) {
  const c = theme.colors;
  // A slot the forge didn't fill holds its place in the column and draws nothing, like any unknown on the page.
  if (g.unknown) return <View style={{ width: 20 }} />;
  return <View accessible accessibilityLabel={g.words} {...(Platform.OS === "web" ? { title: g.words } as object : {})} style={{ width: 20, alignItems: "center" }}>
    <Icon name={GLYPH_ICON[g.kind] ?? "Minus"} size={size} color={g.kind === "none" ? withAlpha(c.foregroundMuted, 0.5) : toneInk(c, g.tone)} />
  </View>;
}

const PRIMARY_ICON: Partial<Record<Action, string>> = { merge: "GitMerge", approve: "Check", add_reviewers: "UserPlus", open: "ExternalLink", send_fix: "Send" };

/** Runs a row's primary: Open opens the PR on its forge, every other one goes through follow.pr-batch. */
function runPrimary(ctx: RowCtx, row: Row, action: Action) {
  if (action === "open") { ctx.openLink(row.pr.url); return; }
  // Written comments are sent with the review, never dropped by a plain Approve (invariant 385).
  if (action === "approve" && row.reviewing) { ctx.openReview(row.key, startEvent({ mine: row.mine, review: row.section === "review" })); return; }
  // Nobody to suggest (invariant 395): the button reads Pick reviewers… and opens the picker in this PR's pane.
  if (action === "add_reviewers" && !row.preset) { ctx.setPicking(row.key); ctx.openRow(row.key); return; }
  if (action === "auto_merge" && row.pr.autoMerge) { ctx.act("auto_merge_off", [row.key]); return; }
  ctx.act(action, [row.key]);
}

/** The row's action cell: the section's primary, or what the click is doing or did. */
function ActionCell({ ctx, row, show }: { ctx: RowCtx; row: Row; show: boolean }) {
  const { theme, compact, outcomes } = ctx; const c = theme.colors;
  const o = outcomes[row.key];
  if (o) {
    // The row's word says what it's doing or did (outcomeWord); the cell never says it again (outcomeButton).
    const w = outcomeWord(o); const b = outcomeButton(o);
    if (b.spinning) return <SmallButton theme={theme} compact={compact} title={b.label} spinning disabled onPress={() => undefined} />;
    if (o.phase === "failed") return <SmallButton theme={theme} compact={compact} title="Retry" icon="RotateCcw" onPress={() => ctx.retry(row, o.action)} />;
    return <View accessibilityLabel={w.text} style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", minHeight: compact ? 44 : 28 }}>
      <Icon name={o.action === "merge" ? "GitMerge" : "Check"} size={14} color={toneInk(c, w.tone)} />
    </View>;
  }
  if (!row.primary || !show) return null;
  const primary = row.primary;
  // Send fix messages the developer's own agent (invariant 397) and Add reviewers follows who may request reviews
  // (Triage and up, invariant 395): neither needs merge rights.
  if (primary.action !== "open" && primary.action !== "approve" && primary.action !== "send_fix" && primary.action !== "add_reviewers" && !row.pr.canMerge && primary.action !== "ready") return null;
  return <SmallButton theme={theme} compact={compact} title={primary.label} kind="secondary"
    icon={compact ? undefined : row.reviewing && primary.action === "approve" ? "Send" : PRIMARY_ICON[primary.action]} onPress={() => runPrimary(ctx, row, primary.action)} />;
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
        {revs.map(r => <Disc key={r.login} theme={theme} name={r.name ?? r.login} login={r.login} repo={p.repo} size={20} mark={r.state} team={r.team} />)}
        {p.reviewers.length > 3 && <Text style={{ color: c.foregroundMuted, fontSize: 11 }}>{`+${p.reviewers.length - 3}`}</Text>}
      </View>;
      case "status": return <View key={k} style={{ width: COL.status, flexDirection: "row", justifyContent: "center", gap: 3 }}>
        {statusGlyphs(p, row.me).map(g => <GlyphIcon key={g.what} theme={theme} g={g} />)}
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
          {p.threads.total > 0 && <MetaPart theme={theme} lead={!!word.text || !!row.stack} label={threadsWords(p)}><Icon name="MessageSquare" size={12} color={toneInk(c, threadsTone(p))} /><Text style={{ color: toneInk(c, threadsTone(p)), fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] }}>{threadsShort(p)}</Text></MetaPart>}
          {(!!word.text || !!row.stack || p.threads.total > 0) && <MetaDot theme={theme} />}
          <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, color: c.foregroundMuted, fontSize: 12, lineHeight: 16 }}>{rowSubLine(row, inbox.oneRepo, inbox.matchedBy?.get(row.key))}</Text>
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
    <Text style={[num, { color: c.foregroundMuted }]}>{compactRef(p, ctx.inbox.oneRepo)}</Text>,
    !!ctx.inbox.matchedBy?.get(row.key) && <Text numberOfLines={1} style={{ maxWidth: compact ? 190 : 180, color: c.foregroundMuted, fontSize: fs, lineHeight: lh }}>{ctx.inbox.matchedBy.get(row.key)}</Text>,
    !!word.text && (o || narrowWord(row, false)) && <Text numberOfLines={1} style={{ maxWidth: compact ? 240 : 180, color: toneInk(c, word.tone), fontSize: fs, lineHeight: lh, fontWeight: o ? "600" : "400" }}>{word.text}</Text>,
    row.stack && <><Icon name="Layers" size={ic} color={c.foregroundMuted} /><Text style={[num, { color: c.foregroundMuted }]}>{`${row.stack.at}/${row.stack.of}`}</Text></>,
    p.threads.total > 0 && <><Icon name="MessageSquare" size={ic} color={toneInk(c, threadsTone(p))} /><Text style={[num, { color: toneInk(c, threadsTone(p)) }]}>{threadsShort(p)}</Text></>,
    <View style={{ flexDirection: "row", marginHorizontal: -4 }}>{statusGlyphs(p, row.me).filter(g => !g.unknown).map(g => <GlyphIcon key={g.what} theme={theme} g={g} size={ic} />)}</View>,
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
    style={state => ({ ...focusRing(focused(state), c, true), flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: compact ? 12 : 10, paddingRight: compact ? 16 : 4, minHeight: compact ? 60 : 50, paddingVertical: compact ? 8 : 6,
      borderTopWidth: first ? 0 : 1, borderTopColor: withAlpha(c.border, 0.7), backgroundColor: on ? withAlpha(c.accent, isLight(c) ? 0.07 : 0.12) : open === row.key ? c.surface2 : hw.shown ? c.surface1 : "transparent" })}>
    {state => <>
      <CursorMark ctx={ctx} row={row} />
      <Lead ctx={{ ...ctx, selecting: ctx.selecting || (!compact && hw.shown) }} row={row} size={compact ? 24 : 22} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={compact ? 2 : 1} style={{ color: merged ? c.foregroundMuted : c.foreground, fontSize: compact ? 15 : 13, lineHeight: compact ? 20 : 18, fontWeight: row.unread ? "600" : "500" }}>{p.title}</Text>
        <MetaLine ctx={ctx} row={row} />
        {ctx.outcomes[row.key]?.phase === "failed" && <FailLine ctx={ctx} row={row} />}
      </View>
      {/* The same primary at rest on every size (docs/prs.md › Actions): a phone has no hover, so a hover-only one is
          in the row's pane and menu there. */}
      <ActionCell ctx={ctx} row={row} show={row.restful || hw.shown} />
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
      <Pressable accessibilityRole="button" aria-expanded={!folded} accessibilityLabel={`${section.name}, ${tallyWords(section)}`} onPress={() => ctx.savePref(section.id, { folded: !folded })} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 }}>
        <Icon name={folded ? "ChevronRight" : "ChevronDown"} size={14} color={c.foregroundMuted} />
        <Text accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1, color: section.id === "merging" ? c.foregroundMuted : c.foreground, fontSize: 14, lineHeight: 20, fontWeight: "600" }}>{section.name}</Text>
        <Tally theme={theme} tally={sectionTally(section)} size={13} />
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
      const buttons = actions.map((a, i) => <SmallButton key={a.action} theme={theme} compact={compact} title={a.label} kind={i === 0 ? "primary" : "secondary"} icon={a.action === "merge" ? "GitMerge" : a.action === "approve" ? "Check" : a.action === "add_reviewers" ? "UserPlus" : a.action === "send_fix" ? "Send" : "Clock"}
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

function PrPane({ ctx, row, width, phone = false, onSwitch, onClose }: { ctx: RowCtx; row: Row; width: number; phone?: boolean; onSwitch: (key: string) => void; onClose?: () => void }) {
  const { theme, now, inbox } = ctx; const c = theme.colors;
  const compact = phone;
  const t = text(c, compact);
  const p = row.pr;
  const state = mergeState(row);
  const stack = inbox.stacks.get(row.key);
  const subject = subjectOfInbox(p, row.me);
  const description = useDescription(subject);
  // The anchor line's jumps: each section's place in the window against the scroller's, plus how far it has scrolled.
  const scroll = useRef<Measured & { scrollTo(o: { y: number; animated?: boolean }): void }>(null);
  const scrollY = useRef(0);
  const anchors: DetailAnchors = { description: useRef<View>(null), conversation: useRef<View>(null), files: useRef<View>(null) };
  // The held line's drawn height (taller on a phone, where its links are 44 px, or when it wraps), so a jump lands
  // with the section's heading below it, never under it.
  const anchorH = useRef(ANCHOR_H);
  const jump = (to: Anchor) => {
    const target = anchors[to].current, root = scroll.current;
    if (!target || !root) return;
    root.measureInWindow((_x, top) => target.measureInWindow((_tx, y) => root.scrollTo({ y: Math.max(0, scrollY.current + y - top - anchorH.current - ANCHOR_GAP), animated: true })));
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
  const anchorLine = description.detail && (description.detail.threads.length > 0 || description.detail.files.length > 0)
    ? <AnchorLine ctx={ctx} detail={description.detail} onJump={jump} onHeight={h => { anchorH.current = h; }} /> : null;
  const body = <ScrollView ref={scroll as never} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: phone ? 24 : 48 }} stickyHeaderIndices={anchorLine ? [1] : undefined}
    scrollEventThrottle={32} onScroll={(e: { nativeEvent: { contentOffset: { y: number } } }) => { scrollY.current = e.nativeEvent.contentOffset.y; }}>
    {head}
    {anchorLine}
    <View style={{ paddingHorizontal: compact ? 16 : 20, paddingTop: 14 }}>
      <PrDetailBody ctx={ctx} s={subject} description={description} anchors={anchors} rail={rail} initialWidth={width - (compact ? 32 : 40)}
        edit={editLink(row)} facts={wide => <Facts ctx={ctx} row={row} state={state} compact={compact} folded={!wide} detail={description.detail} />} />
    </View>
  </ScrollView>;
  if (!phone) return <View testID="follow-up-pr-pane" style={{ flex: 1, minWidth: 0, backgroundColor: c.surface0 }}>{body}</View>;
  // Phone: the actions sit in the dock, under the content.
  return <View style={{ flex: 1 }}>
    {body}
    <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingHorizontal: 16, paddingTop: 10, backgroundColor: c.surface0, ...bottomInset(true) }}>
      <ActionsRow ctx={{ ...ctx, compact: true }} row={row} state={state} dock />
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
  // Approve is the review button's (ReviewButton) on GitHub, split with its other verdicts (invariant 384).
  if (row.section === "review" && forgeOf(p.repo) !== "github") add("approve", { title: "Approve", icon: "Check", primary: true, run: () => ctx.act("approve", [row.key]) });
  // Auto-merge is the Status block's "Merge when ready" switch, never a second button here.
  if (row.section === "ready" && row.primary?.action === "merge") add("merge", { title: row.primary.label, icon: "GitMerge", primary: true, run: () => ctx.act("merge", [row.key]) });
  if (row.section === "noreviewers" && row.primary?.action === "add_reviewers") {
    add("add_reviewers", { title: row.primary.label, icon: "UserPlus", primary: true, run: () => runPrimary(ctx, row, "add_reviewers") });
    // Someone else than whom the row names: the picker, one click away beside it.
    if (row.preset) add("add_reviewers", { title: "Pick others…", run: () => ctx.setPicking(row.key) });
  }
  if (row.section === "drafts") add("ready", { title: "Ready for review", primary: true, run: () => ctx.act("ready", [row.key]) });
  // Its workspace has the fix queued (invariant 397): send it to the main agent from here, beside Open workspace.
  if (refuseWhy("send_fix", row) === null) add("send_fix", { title: "Send fix to its agent", icon: "Send", primary: !b.some(x => x.primary), run: () => ctx.act("send_fix", [row.key]) });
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
  // The review button (invariant 384): Approve split with Request changes… and Comment…, Submit review · N once written.
  const reviewTarget = { key: row.key, repo: p.repo, headSha: p.headSha, url: p.url, mine: row.mine, review: row.section === "review", open: p.state === "OPEN" };
  const reviewOn = forgeOf(p.repo) === "github" && p.state === "OPEN" && (row.section === "review" || !!row.reviewing);
  const review = reviewOn ? <ReviewButton ctx={{ theme, compact: dock || compact, openLink: ctx.openLink }} pr={reviewTarget} dock={dock} busy={busy}
    approve={row.section === "review" && !row.mine ? () => ctx.act("approve", [row.key]) : null}
    open={ctx.reviewing?.key === row.key ? ctx.reviewing.event : null} setOpen={e => ctx.openReview(row.key, e)} /> : null;
  if (dock) return <View style={{ gap: 8 }}>
    {stateWord}
    {(buttons.length > 0 || workspace || review) && <View style={{ flexDirection: "row", gap: 8 }}>
      {review}
      {buttons.slice(0, 2).map(b => <View key={b.title} style={{ flex: 1 }}><Button theme={theme} compact kind={b.primary ? "primary" : "secondary"} icon={b.icon} title={b.title} grow disabled={busy} onPress={b.run} /></View>)}
      {workspace && <View style={{ flex: buttons.length || review ? undefined : 1 }}><Button theme={theme} compact kind="secondary" icon={workspace.icon} title={buttons.length || review ? (p.workspace ? "Workspace" : "Send to agent") : workspace.title} accessibilityLabel={workspace.title} grow={!buttons.length && !review} onPress={workspace.run} /></View>}
    </View>}
  </View>;
  return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
    {review}
    {buttons.map(b => <Button key={b.title} theme={theme} kind={b.primary ? "primary" : "secondary"} icon={b.icon} title={b.title} disabled={busy} onPress={b.run} />)}
    {stateWord}
    <View style={{ flex: 1 }} />
    {workspace && <Button theme={theme} kind="ghost" icon={workspace.icon} title={workspace.title} onPress={workspace.run} />}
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
          {p.threads.total > 0 && !compact && <Text accessibilityLabel={threadsWords(p)} style={{ color: toneInk(c, threadsTone(p)), fontSize: 12, fontVariant: ["tabular-nums"] }}>{threadsShort(p)}</Text>}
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
