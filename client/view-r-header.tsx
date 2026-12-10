import { useRef, useState, useEffect, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text } from "./text";
import type { Workspace } from "../shared/model";
import type { SettingsCategory } from "../shared/settings-nav";
import type { Workstream } from "../shared/home";
import { ago, headline } from "../shared/attention";
import { versionMark } from "../shared/updates";
import { IconButton, Switch, text, type Theme } from "./kit";
import { RowMenu, type DomNode, type RowMenuOpen } from "./row-menu";
import { IMPORTANT_STAR } from "../shared/home";
import { useUpdates, VersionMark } from "./updates";
import { StackBar, STALE_MS } from "./header";
import { queuedFix } from "../shared/overview-waits";
import { useAutoSendHold } from "./send-hold";
import { prTally, prTallyText } from "../shared/view-r";

/**
 * The new workspace view's one header (client/view-r.tsx, invariant 220). The Follow-up bar (Home, version, settings) and the workspace head
 * (title, status, stack bar, Auto-send, Checked, ⋯) become one row from 760 px, two rows below it:
 *
 * - wide: `⌂ Title · 1 of 6 merged · 5 need you [bar] …… Checked 1m ↻ · Auto-send · ⋯`
 * - narrow: `⌂ Title … ⋯` over `status [bar] ↻ Auto-send`
 *
 * Home is an icon button before the title. Settings and the version move into ⋯ (the version as its last, muted line);
 * an update still shows as the version pill beside ⋯. "Checked 1m" is in words only from 1240 px or when stale. The
 * Summary and Spec and linked leave the head for the index (the goal row and Spec and linked).
 */
export const CHECKED_WORDS_MIN = 1240;
/**
 * The wide head shows "N of M PRs merged" whole or not at all (invariant 295): from this width, never cut to "0 of …".
 * A count of nothing landed says nothing the stack bar doesn't (the bar counts only stacks still open), so it is left out.
 */
export const HEAD_COUNT_MIN = 1000;

export function ViewRHeader({ workspace: w, theme, compact, now, wide, width, onHome, titleLead, titleTail, actions, resize, more, onRefresh, refreshing, onAuto, autoPending, notice, moves, onOpenPr, onPart, needs }: {
  workspace: Workspace; theme: Theme; compact: boolean; now: number;
  /** One row (the view is at least 760 px wide). */ wide: boolean;
  /** The view's width: "Checked 1m" in words from CHECKED_WORDS_MIN. */ width: number;
  /** ⌂ before the title (the panel and the tab). Home's own pane passes its Back as `titleLead` instead. */ onHome?: () => void;
  titleLead?: ReactNode; titleTail?: ReactNode; actions?: ReactNode;
  resize?: { icon: "Maximize2" | "Minimize2" | "MessageSquare"; label: string; onPress: () => void } | null;
  /** ⋯: the row menu (Home) or HeadMore (settings and the version). */ more: ReactNode;
  onRefresh: () => void; refreshing: boolean; onAuto: (next: boolean) => void; autoPending: boolean; notice: string | null; moves?: ReactNode; onOpenPr?: (key: string) => void;
  /** "5 need you" and "1 to fix" select the matching row in the index. */
  onPart?: (to: "needs" | "fix") => void;
  /** The view's Needs-you count (shared/view-r.ts needsCount), so "N need you" matches the index (invariant 224). */
  needs?: number;
}) {
  const c = theme.colors; const t = text(c, compact);
  // A queued fix and why it waits (invariant 295): Home's Sending words, the governor's hold included, under the status.
  const hold = useAutoSendHold(!!queuedFix(w, now, null));
  const queued = queuedFix(w, now, hold);
  // The PR count is the view's one tally (prTally, invariant 343): "14 open, 3 merged", the number the index and the
  // Overview say, never the stack bar's "3 of 17".
  const tally = prTally(w);
  const parts = headline(w, now, needs).flatMap(p => p.landed === undefined ? [p] : wide && width < HEAD_COUNT_MIN ? [] : [{ ...p, text: prTallyText(tally), landed: undefined }]);
  const checked = w.prs.map(p => p.snapshot?.observedAt).filter((v): v is string => !!v).sort().at(-1);
  const stale = !!checked && w.prs.some(p => p.snapshot?.state === "OPEN") && now - Date.parse(checked) > STALE_MS;
  const checkedText = w.githubOff ? "Not checking GitHub" : checked ? `Checked ${ago(checked, now)}${stale ? " · may be out of date" : ""}` : "Checks GitHub every 15s";
  const jumpOf = (tone?: string) => !onPart ? null : tone === "warning" ? "needs" as const : tone === "danger" ? "fix" as const : null;
  const press = (tone?: string, text?: string) => { const to = jumpOf(tone); return to ? { onPress: () => onPart!(to), accessibilityRole: "link" as const, accessibilityLabel: `${text}, show in the list` } : {}; };
  const toneOf = (tone?: string) => tone === "warning" ? c.statusWarning : tone === "danger" ? c.statusDanger : tone === "success" ? c.statusSuccess : undefined;
  const status = (shrink: number, lines = 1) => <Text accessibilityLiveRegion="polite" numberOfLines={lines} style={[t.meta, { flexShrink: shrink, minWidth: 0, color: c.foregroundMuted }]}>
    {parts.map((part, i) => <Text key={part.text} {...press(part.tone, part.text)} style={toneOf(part.tone) ? { color: toneOf(part.tone), fontWeight: "600" } : { color: c.foreground }}>{i ? <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{" · "}</Text> : null}{part.text}</Text>)}
  </Text>;
  // Narrow: the status's parts wrap only between "·" parts, never inside one ("1 to fix" stays whole); each "·" stays
  // with the part before it, so a wrapped line never starts with one. The space after it is the row's columnGap: a
  // trailing space inside a wrapped flex item collapses on the web ("merged ·5 need you").
  const statusParts = <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 4, rowGap: 0 }}>
    {parts.map((part, i) => <Text key={part.text} numberOfLines={1} {...press(part.tone, part.text)} style={[t.meta, toneOf(part.tone) ? { color: toneOf(part.tone), fontWeight: "600" } : { color: c.foreground }]}>
      {part.text}{i < parts.length - 1 ? <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{" ·"}</Text> : null}</Text>)}
  </View>;
  const home = onHome ? <IconButton icon="House" label="Home" tooltip onPress={onHome} theme={theme} compact={compact} /> : null;
  // Wide: one line with an ellipsis. Narrow (below 760): up to two lines, since the status has its own row there.
  // Important (invariant 319): the same quiet star Home's row wears, and "Important" in the header's label.
  const star = w.important ? <Text testID="follow-up-important" style={[t.meta, { color: c.foregroundMuted, fontWeight: "400" }]}>{IMPORTANT_STAR}</Text> : null;
  const titleText = (lines: number) => <Text accessibilityRole="header" {...(w.important ? { accessibilityLabel: `${w.title}, Important` } : {})} numberOfLines={lines} style={[t.title, { flexShrink: 1, minWidth: 0 }]}>{w.title}{star}{titleTail}</Text>;
  const title = titleText(1);
  const refresh = <IconButton icon="RefreshCw" label={`${checkedText}. ${w.githubOff ? "Check GitHub again" : "Refresh PR status"}`} tooltip onPress={onRefresh} theme={theme} compact={compact} disabled={refreshing} spinning={refreshing} />;
  const auto = <Switch theme={theme} compact={compact} label="Auto-send" accessibilityLabel="Auto-send repairs" hint="Send repairs to the main agent on its own when the agent is idle. Off means each message waits for your click."
    value={w.enable_auto_sends} disabled={autoPending} onChange={onAuto} />;
  const tools = <>
    {actions}
    {resize && <IconButton icon={resize.icon} label={resize.label} tooltip onPress={resize.onPress} theme={theme} compact={compact} />}
    <UpdatePill theme={theme} compact={compact} />
    {more}
  </>;
  const words = stale || w.githubOff || width >= CHECKED_WORDS_MIN;
  const checkedWords = words ? <Text numberOfLines={1} style={[t.small, { flexShrink: 0 }, stale && !w.githubOff ? { color: c.statusWarning } : null]}>{checkedText}</Text> : null;
  const after = <>
    {notice && <View accessibilityRole="alert" style={{ flexDirection: "row", gap: 6, paddingHorizontal: wide ? 0 : 4 }}>
      <View style={{ paddingTop: 3 }}><Icon name="TriangleAlert" size={12} color={c.statusWarning} /></View>
      <Text style={[t.meta, { flex: 1, color: c.statusWarning }]}>{notice}</Text>
    </View>}
    {queued && <View accessibilityLabel={queued.hold ? `${queued.line}. ${queued.hold}` : queued.line} style={{ flexDirection: "row", gap: 6, paddingHorizontal: wide ? 0 : 4 }}>
      <View style={{ paddingTop: 3 }}><Icon name={queued.hold ? "CirclePause" : "Clock"} size={12} color={queued.hold ? c.statusWarning : c.foregroundMuted} /></View>
      <Text style={[t.meta, { flex: 1 }]}>{queued.line}</Text>
    </View>}
    {moves}
  </>;
  if (wide) return <View testID="follow-up-head-wide" style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4, borderBottomWidth: 1, borderBottomColor: c.border }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 }}>
      {home}
      {titleLead}
      {title}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 0 }}>
        {parts.length > 0 && <Text style={[t.meta, { color: c.border }]}>|</Text>}
        {status(0)}
        <View style={{ width: 120, flexShrink: 0 }}><StackBar workspace={w} theme={theme} onOpen={onOpenPr} /></View>
      </View>
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}>{checkedWords}{refresh}</View>
      <View style={{ width: 1, height: 16, backgroundColor: c.border }} />
      {auto}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0, marginRight: -4 }}>{tools}</View>
    </View>
    {after}
  </View>;
  // Narrow (the side panel, a phone; invariant 225): two short lines, the stack bar as the bottom edge. The status puts
  // what waits first and drops words, never a count ("3 of 20 PRs merged" reads "3/20 merged"); when ↻ and the switch
  // don't fit beside it they wrap to their own line instead of cutting it. The panel labels the switch "Auto" (its
  // spoken label stays "Auto-send repairs"); a phone has room for the word. On a phone the bar has no per-PR presses.
  const short = (x: string) => x.replace(/^(\d+) of (\d+) PRs? merged/, "$1/$2 merged").replace(/^No PRs registered yet$/, "No PRs yet");
  const urgent = [...parts].sort((a, b) => Number(!(a.tone === "warning" || a.tone === "danger")) - Number(!(b.tone === "warning" || b.tone === "danger"))).map(x => ({ ...x, text: short(x.text) }));
  return <View testID="follow-up-head-narrow" style={{ paddingTop: compact ? 0 : 2 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 44 : 32, paddingHorizontal: compact ? 12 : 8 }}>
      {home}
      {titleLead}
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", paddingLeft: home ? 0 : 4 }}>{titleText(1)}</View>
      <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 0, marginRight: compact ? -8 : -2 }}>{tools}</View>
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6, minHeight: compact ? 40 : 28, paddingLeft: compact ? 16 : 12, paddingRight: compact ? 12 : 8 }}>
      <Text accessibilityLiveRegion="polite" style={[t.meta, { flexShrink: 0, maxWidth: "100%", color: c.foregroundMuted }]}>
        {urgent.map((part, i) => <Text key={part.text} {...press(part.tone, part.text)} style={toneOf(part.tone) ? { color: toneOf(part.tone), fontWeight: "600" } : { color: c.foreground }}>{i ? <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{" · "}</Text> : null}{part.text}</Text>)}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, marginLeft: "auto" }}>{refresh}{compact ? auto : <Switch theme={theme} compact={compact} label="Auto" accessibilityLabel="Auto-send repairs" hint="Send repairs to the main agent on its own when the agent is idle. Off means each message waits for your click."
        value={w.enable_auto_sends} disabled={autoPending} onChange={onAuto} />}</View>
    </View>
    {after}
    <View style={{ paddingTop: 4 }}><StackBar workspace={w} theme={theme} height={3} onOpen={compact ? undefined : onOpenPr} /></View>
    <View style={{ height: 1, backgroundColor: c.border }} />
  </View>;
}

/** The version pill beside ⋯, only while an update waits or needs a look (the version itself is ⋯'s last line). */
function UpdatePill({ theme, compact }: { theme: Theme; compact: boolean }) {
  const q = useUpdates();
  const k = q.data?.phase.kind;
  if (!q.data || !k || k === "current" || k === "updated" || k === "checking") return null;
  return <VersionMark theme={theme} touch={compact} openSettings={() => undefined} />;
}

/** The version line ⋯ ends with (muted), opening Settings → General. */
export function useVersionItem(): { key: string; action: "settings"; label: string; icon: string } | null {
  const q = useUpdates();
  if (!q.data) return null;
  return { key: "version", action: "settings", label: `Follow-up ${versionMark(q.data).version}`, icon: "Info" };
}

/**
 * ⋯ where Home's row menu isn't passed (the panel and the tab): Follow-up settings first, the version last. A popover
 * under the button on desktop, the sheet on phones.
 */
export function HeadMore({ theme, compact, openSettings, showMenu }: { theme: Theme; compact: boolean; openSettings: (category?: SettingsCategory) => void; showMenu: (menu: ReactNode) => void }) {
  const [open, setOpen] = useState<RowMenuOpen | null>(null);
  const anchor = useRef<View>(null);
  const version = useVersionItem();
  const show = () => {
    const node = anchor.current as unknown as DomNode | null;
    const r = !compact && Platform.OS === "web" ? node?.getBoundingClientRect?.() as { right?: number; left: number; bottom: number } | undefined : null;
    const s = { key: "head" } as unknown as Workstream;
    setOpen({ s, anchor: r ? { x: r.right ?? r.left, y: r.bottom + 4 } : null, returnTo: node,
      sections: [{ key: "settings", items: [{ key: "settings", action: "settings", label: "Settings", icon: "Settings" }] }, ...(version ? [{ key: "version", items: [version] }] : [])] });
  };
  useEffect(() => { showMenu(open ? <RowMenu menu={open} theme={theme} onClose={() => setOpen(null)} onPick={item => openSettings(item.key === "version" ? "general" : undefined)} /> : null); }, [open, theme]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => showMenu(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <View ref={anchor} collapsable={false}><IconButton icon="Ellipsis" label="More: settings and version" onPress={show} theme={theme} compact={compact} /></View>;
}

