import { useSyncExternalStore } from "react";
import { useRpc, useSettings, type PluginClientContext, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch, SidebarRow, useToast } from "@getpaseo/plugin/client/ui";
import { displayPreferences } from "../shared/display";
import { errorText } from "./kit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text } from "./text";
import { subscribeDisplay } from "./display";
import { FeatureBody, FeatureSwitch, featureOnNow, useFeatureOn } from "./features";
import { sidebarVisibility } from "./sidebar-visibility";
import { prInboxBadgeRpc } from "../shared/contracts";
import { buildInbox, pageNoun, pageOffered, reviewCount, type PageNoun, type PrInboxView } from "../shared/pr-inbox";
import { useEffect } from "react";

/** The Pull requests page's Paseo screen (`addScreen`), beside Home's. */
export const PRS_SCREEN = "prs";
/** The page's read (follow.pr-inbox); the sidebar's count prefers it while it is fresher than the badge's. */
export const PRS_KEY = ["follow-up", "prs"];
const BADGE_KEY = ["follow-up", "prs-badge"];
/** The badge reads the worker's copy at most this often (the worker reads GitHub for it only after the page was opened). */
const BADGE_MS = 10 * 60_000;
/** The page's name before any read, and in Settings (the feature's own name; the settings index reads static labels). */
export const PRS_NAME = "Pull requests";

// The page's noun from its newest read (pageNoun): the screen's title and ⌘K's item follow it, so a GitLab-only
// setup reads "Merge requests" there too. Before any read it is GitHub's.
let noun: PageNoun = pageNoun([]);
const nounListeners = new Set<() => void>();
export const prsNoun = () => noun;
export function subscribePrsNoun(f: () => void): () => void { nounListeners.add(f); return () => nounListeners.delete(f); }
export function notePrsNoun(next: PageNoun) { if (next.Many === noun.Many) return; noun = next; nounListeners.forEach(f => f()); }

// Whether the page is offered at all (pageOffered): a host with nothing the page lists (no GitHub sign-in; GitLab isn't
// listed yet) gets no sidebar row and no ⌘K item. Unknown until the worker first answers, and the row and the item
// wait for that answer, so a GitLab-only host never sees an empty page offered; a failed answer offers it (invariant 7).
let offered: boolean | undefined;
const offeredListeners = new Set<() => void>();
export const prsOffered = () => offered;
export function subscribePrsOffered(f: () => void): () => void { offeredListeners.add(f); return () => offeredListeners.delete(f); }
export function notePrsOffered(next: boolean) { if (next === offered) return; offered = next; offeredListeners.forEach(f => f()); }
/** ⌘K's item and the sidebar row show only while the feature is on and the host was found to have something to list. */
export const prsEntryShown = (featureOn: boolean) => featureOn && offered === true;

// Whether the page is on screen: its sidebar row wears the active state while it is (one rule with Follow-up's and
// Dispatch's rows).
let shown = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(f => f());
export function markPrsShown(): () => void { shown++; emit(); return () => { shown--; emit(); }; }
const usePrsShown = () => useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => shown > 0, () => shown > 0);

/** Needs your review's count and the page's name, from the newest of the page's read and the badge's. */
export function usePrsSummary(): { name: string; review: number; overDay: boolean } {
  const on = useFeatureOn("prs");
  const read = useRpc(prInboxBadgeRpc);
  const cache = useQueryClient();
  const badge = useQuery({ queryKey: BADGE_KEY, queryFn: () => read({}), enabled: on, refetchInterval: BADGE_MS, refetchIntervalInBackground: false, staleTime: BADGE_MS });
  const page = cache.getQueryData<PrInboxView>(PRS_KEY);
  const v = [page, badge.data].filter((x): x is PrInboxView => !!x?.at).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  const now = Date.now();
  const inbox = on && v ? buildInbox({ prs: v.prs, logins: v.logins, now, seen: v.seen, sections: v.sections, customKeys: v.customKeys }) : null;
  useEffect(() => { if (inbox) notePrsNoun(inbox.noun); }, [inbox?.noun.Many]);
  const isOffered = v ? pageOffered(v) : badge.data ? pageOffered(badge.data) : undefined;
  useEffect(() => { if (isOffered !== undefined) notePrsOffered(isOffered); }, [isOffered]);
  if (!inbox) return { name: prsNoun().Many, review: 0, overDay: false };
  const r = reviewCount(inbox, now);
  return { name: inbox.noun.Many, review: r.count, overDay: r.overDay };
}

/**
 * The sidebar's Pull requests row (`addSidebarHeaderItem`, id "prs"), under Follow-up and Dispatch: the
 * GitPullRequest glyph, the page's name, and Needs your review's count in muted ink (amber once one waits over a day).
 */
export function PrsSidebarRow(enter: (openScreen: PluginSidebarItemProps["openScreen"]) => void) {
  return function FollowPrsRow({ openScreen, theme }: PluginSidebarItemProps) {
    const active = usePrsShown();
    const s = usePrsSummary();
    return <SidebarRow icon="GitPullRequest" label={s.name} active={active} onPress={() => enter(openScreen)}
      trailing={s.review ? <Text accessibilityLabel={`${s.review} need your review`} style={{ color: s.overDay ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 12, fontVariant: ["tabular-nums"] }}>{String(s.review)}</Text> : undefined} />;
  };
}

/**
 * Optional like Dispatch's row: it shows while the Display switch `enable_prs_sidebar_row` (default on) and the page's
 * feature switch (`prs`, invariant 242) are both on, live on every device.
 */
export function contributePrsRow(client: Pick<PluginClientContext, "addSidebarHeaderItem" | "rpc">, enter: (openScreen: PluginSidebarItemProps["openScreen"]) => void) {
  const row = sidebarVisibility(() => client.addSidebarHeaderItem({ id: "prs", title: PRS_NAME, Component: PrsSidebarRow(enter) }));
  let rowOn = true;
  const sync = () => row.set(rowOn && prsEntryShown(featureOnNow("prs")));
  // Whether the host has anything to list comes from the badge's read (no GitHub read: the worker answers from its
  // sign-in check). While the page isn't offered nothing else asks, so it asks again every BADGE_MS while visible.
  const ask = () => client.rpc(prInboxBadgeRpc, {}).then(v => notePrsOffered(pageOffered(v)), () => { if (offered === undefined) notePrsOffered(true); });
  if (offered === undefined) void ask();
  const hidden = () => (globalThis as { document?: { hidden?: boolean } }).document?.hidden === true;
  const timer = setInterval(() => { if (offered === false && !hidden()) void ask(); }, BADGE_MS);
  const offOffered = subscribePrsOffered(sync);
  sync();
  const off = subscribeDisplay(values => { rowOn = (values as { enable_prs_sidebar_row?: boolean }).enable_prs_sidebar_row !== false; sync(); });
  return () => { off(); offOffered(); clearInterval(timer); row.dispose(); };
}

/**
 * Settings → Following → Pull requests: the page's one switch (invariant 242), then its sidebar row's. Both are Display
 * fields, so agents set them with `set_feature` and `set_display`.
 */
export function PrsSettings() {
  const display = useSettings(displayPreferences); const toast = useToast();
  const ready = display.status === "ready";
  const row = ready ? (display.values as { enable_prs_sidebar_row?: boolean }).enable_prs_sidebar_row !== false : true;
  const setRow = (enable_prs_sidebar_row: boolean) => {
    if (display.status !== "ready") return;
    void display.save({ ...display.values, enable_prs_sidebar_row }, display.revision).catch(e => toast.error(errorText(e)));
  };
  return <SettingsSection title="Pull requests">
    <FeatureSwitch id="prs" />
    <FeatureBody id="prs">
      <SettingsCard>
        <SettingsSwitch label="Pull requests in the sidebar" hint="A row under Follow-up that opens the page, with how many wait for your review." value={row} disabled={!ready || display.saving} onValueChange={setRow} />
      </SettingsCard>
    </FeatureBody>
  </SettingsSection>;
}
