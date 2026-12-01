// The daily brief's own parts of Home's brief pane (docs/morning-brief.md#the-daily-brief): the day line and the
// "Needs you today" list. The model is shared/daily-brief.ts (invariant 197): the pane draws dailyBrief() over Home's
// live model, and `daily_brief` answers from the same function on the worker.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { dailyBriefRpc } from "../shared/contracts";
import { clock, type BriefMeetingInput, type DailyBrief, type DayLine, type TodayItem } from "../shared/daily-brief";
import { text, type Theme } from "./kit";
import { Pressable, Text } from "./text";
import { RichText } from "./rich-text";
import { openNew } from "./new";

/**
 * Today's meetings as the morning read kept them, read when the pane mounts and again when the worker's queue or
 * ranking moves (`revision`): never on a timer, never a calendar read (the-brief-has-one-timer).
 */
export function useDailyMeetings(revision: string): { meetings: BriefMeetingInput[] | null; timeZone: string | null } {
  const read = useRpc(dailyBriefRpc);
  const [got, setGot] = useState<{ meetings: BriefMeetingInput[] | null; timeZone: string | null }>({ meetings: null, timeZone: null });
  const load = useCallback(async () => {
    try { const r = await read({}); setGot({ meetings: r.meetings, timeZone: r.timeZone }); } catch { /* keep what was shown: no day line beats a wrong one */ }
  }, [read]);
  useEffect(() => { void load(); }, [load, revision]);
  return got;
}

const pct = (m: number, d: DayLine) => `${((m - d.from) / (d.to - d.from)) * 100}%` as `${number}%`;

/**
 * Today on one line (DESIGN.md: colour carries meaning, so no status colour here): the track, meetings as solid marks,
 * the longest open stretch still ahead as a quiet fill, now as a thin rule in ink.
 */
export function DayLineView({ day, theme, compact }: { day: DayLine; theme: Theme; compact: boolean }) {
  const c = theme.colors; const t = text(c, compact);
  const ticks = [day.from, ...[12 * 60, 16 * 60].filter(m => m > day.from && m < day.to), day.to];
  const label = day.meetings.length
    ? `Today's meetings: ${day.meetings.map(m => `${m.title} at ${m.time}`).join(", ")}.${day.now !== null ? ` Now ${clock(day.now)}.` : ""}${day.longest ? ` Longest open stretch ahead: ${clock(day.longest.from)} to ${clock(day.longest.to)}.` : ""}`
    : "No meetings today.";
  const span = (from: number, to: number) => ({ left: pct(from, day), width: pct(to - from + day.from, day) });
  return <View accessible accessibilityLabel={label} style={{ height: 36 }}>
    <View style={{ position: "absolute", left: 0, right: 0, top: 11, height: 2, borderRadius: 1, backgroundColor: c.border }} />
    {day.longest && <View style={{ position: "absolute", ...span(day.longest.from, day.longest.to), top: 7, height: 10, borderRadius: 5, backgroundColor: c.surface2, borderWidth: 1, borderColor: c.border }} />}
    {day.meetings.map((m, i) => <View key={`m${i}`} style={{ position: "absolute", ...span(m.from, m.from + Math.max(m.to - m.from, 12)), top: 5, height: 14, borderRadius: 3, backgroundColor: c.foregroundMuted }} />)}
    {day.now !== null && <View style={{ position: "absolute", left: pct(day.now, day), top: 1, width: 2, height: 22, marginLeft: -1, borderRadius: 1, backgroundColor: c.foreground }} />}
    {ticks.map((m, i) => <Text key={`t${m}`} importantForAccessibility="no" style={[t.small, { position: "absolute", top: 22, ...(i === 0 ? { left: 0 } : i === ticks.length - 1 ? { right: 0 } : { left: pct(m, day), marginLeft: -12, width: 24, textAlign: "center" as const }) }]}>{clock(m).slice(0, 2)}</Text>)}
  </View>;
}

/** One numbered line: a title in plain words, why it's here, and where a click goes. */
function TodayRow({ item, n, theme, compact, onSelect }: { item: TodayItem; n: number; theme: Theme; compact: boolean; onSelect: (key: string) => void }) {
  const c = theme.colors; const t = text(c, compact);
  const go = () => item.open.kind === "row" ? onSelect(item.open.key) : openNew({ source: item.open.key });
  return <Pressable accessibilityRole="button" accessibilityLabel={`${n}. ${item.title}. ${item.why}. ${item.open.kind === "issue" ? "Start" : "Open"}.`} onPress={go}
    style={state => ({ flexDirection: "row", alignItems: "flex-start", gap: 10, minHeight: compact ? 48 : undefined, paddingVertical: compact ? 8 : 6, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 8,
      backgroundColor: state.pressed ? c.surface2 : (state as { hovered?: boolean }).hovered ? c.surface1 : "transparent" })}>
    <Text style={[t.meta, { width: 14, textAlign: "right", paddingTop: 1 }]}>{n}</Text>
    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
      <RichText plain numberOfLines={compact ? 2 : 1} style={t.label}>{item.title}</RichText>
      {!!item.why && <RichText plain numberOfLines={compact ? 2 : 1} style={t.meta}>{item.why}</RichText>}
    </View>
    {!compact && <Text numberOfLines={1} style={[t.small, { paddingTop: 2, maxWidth: 140, flexShrink: 0 }, item.open.kind === "issue" && { color: c.foreground }]}>{item.where}</Text>}
    <View style={{ paddingTop: 2 }}><Icon name="ChevronRight" size={14} color={c.foregroundMuted} /></View>
  </Pressable>;
}

/** Desktop: how many of the list's lines the pane draws beside Home's own Needs you. */
export const DESKTOP_LINES = 3;

/** "Needs you today": one list, issues nobody's on first, then Home's Needs you, capped (shared/daily-brief.ts). */
export function TodayList({ brief, theme, compact, onSelect, onMore }: { brief: DailyBrief; theme: Theme; compact: boolean; onSelect: (key: string) => void; onMore?: () => void }) {
  const c = theme.colors; const t = text(c, compact);
  const total = brief.today.length + brief.more;
  // Desktop draws Home's Needs you right beside the pane, so the brief shows where to start, not the list again.
  const shown = compact ? brief.today : brief.today.slice(0, DESKTOP_LINES);
  const rest = total - shown.length;
  if (!total) return <Text style={[t.body, { color: c.foregroundMuted }]}>Nothing needs you today.</Text>;
  return <View style={{ gap: 0 }}>
    <Text accessibilityRole="header" style={[t.section, { marginBottom: 2 }]}>{compact ? `Needs you today · ${total}` : "Start here"}</Text>
    {shown.map((item, i) => <TodayRow key={item.id} item={item} n={i + 1} theme={theme} compact={compact} onSelect={onSelect} />)}
    {rest > 0 && (onMore
      ? <Pressable accessibilityRole="link" onPress={onMore} hitSlop={8} style={{ paddingVertical: 6, minHeight: compact ? 44 : undefined, justifyContent: "center" }}><Text style={[t.meta, { color: c.foreground }]}>+{rest} more in Needs you</Text></Pressable>
      : <Text style={[t.meta, { paddingVertical: 6 }]}>+{rest} more in Needs you{compact ? "" : ", in the list"}</Text>)}
  </View>;
}
