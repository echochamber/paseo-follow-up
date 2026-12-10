import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { setAgentSettingRpc, setCompassRpc, setFeatureRpc, setFollowSettingsRpc, usageStatsRpc } from "../shared/contracts";
import { FEATURE_INFO, PERIOD_LABEL, PERIODS, SMALL_SHARE, costWords, headline, heldLines, lineTokens, offWords, recordedWords, shareHover, unknownWords, pctWords, tokenWords, type Bucket, type FeatureLine, type TipAction, type UsagePeriod, type UsageStats } from "../shared/usage-stats";
import { resetLabel } from "../shared/usage";
import { Button, Switch, errorText, IconButton, space, text, useNow, type Theme } from "./kit";
import { Hover, Segmented } from "./pr-stats";
import { PagedRows } from "./paged-list";
import { Pressable, Text } from "./text";
import { withAlpha } from "./theme";

/**
 * Follow-up's own model use (docs/usage.md), Home's view `usage`. One number first (its part
 * of the 5-hour limit, else its tokens), where it went by feature, with the cheaper setting and the feature's own
 * switch under a heavy line, and a short timeline. Bars are neutral ink: this is history; amber appears only when
 * Follow-up's part of the 5-hour limit is 10% or more.
 */
export type UsageDeps = { onHome: () => void; openAgents: () => void };
const keyOf = (p: UsagePeriod) => ["follow-up", "usage-stats", p];

export function UsagePage({ theme, compact, period: initial, deps }: { theme: Theme; compact: boolean; period?: string; deps: UsageDeps }) {
  const c = theme.colors; const t = text(c, compact); const sp = space(compact);
  const read = useRpc(usageStatsRpc);
  const [period, setPeriod] = useState<UsagePeriod>(PERIODS.includes(initial as UsagePeriod) ? initial as UsagePeriod : "window");
  const query = useQuery({ queryKey: keyOf(period), queryFn: () => read({ period }), placeholderData: prev => prev, staleTime: 30_000, refetchInterval: 60_000 });
  const s = query.data;
  const since = s && s.period === period ? recordedWords(s) : null;
  const header = <View style={{ gap: 6 }}>
    {!compact && <View style={{ alignSelf: "flex-start", marginLeft: -12 }}><Button theme={theme} kind="ghost" icon="House" title="Home" onPress={deps.onHome} /></View>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text accessibilityRole="header" numberOfLines={1} style={[t.headline, { flex: 1, minWidth: 0 }]}>Follow-up's usage</Text>
      <IconButton theme={theme} compact={compact} icon="Settings" label="Settings → Agents" tooltip onPress={deps.openAgents} />
    </View>
    <Segmented theme={theme} compact={compact} label="Period" value={period} options={PERIODS.map(p => ({ value: p, text: PERIOD_LABEL[p] }))} onChange={setPeriod} />
    {since && <Text style={t.meta}>{since}</Text>}
  </View>;
  const body = query.isPending ? <ActivityIndicator accessibilityLabel="Loading usage" color={c.foregroundMuted} style={{ alignSelf: "flex-start", marginTop: 12 }} />
    : query.error && !s ? <View style={{ gap: 10 }}>
      <Text accessibilityRole="alert" style={[t.body, { color: c.statusDanger }]}>{`Couldn't read Follow-up's usage: ${errorText(query.error)}`}</Text>
      <Button theme={theme} compact={compact} title="Try again" onPress={() => void query.refetch()} />
    </View>
    : s ? <Body theme={theme} compact={compact} s={s} deps={deps} /> : null;
  return <View style={{ flex: 1, backgroundColor: c.surface0 }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: compact ? sp.gutter : 28, paddingBottom: 48, gap: compact ? 20 : 22, maxWidth: 860, width: "100%", alignSelf: "center" }}>
      {header}
      {body}
    </ScrollView>
  </View>;
}

function Body({ theme, compact, s, deps }: { theme: Theme; compact: boolean; s: UsageStats; deps: UsageDeps }) {
  const c = theme.colors; const t = text(c, compact);
  const now = useNow(30_000);
  const h = headline(s);
  const share = s.limit && s.period === "window" && s.tokens > 0;
  return <>
    <View style={{ gap: 8 }}>
      <Hover text={share ? shareHover(s.limit!) : undefined}><Text accessibilityRole="header" accessibilityHint={share ? shareHover(s.limit!) : undefined} style={{ color: h.tone === "warning" ? amber(theme) : c.foreground, fontSize: compact ? 28 : 32, lineHeight: compact ? 34 : 38, fontWeight: "600", letterSpacing: -0.5, fontVariant: ["tabular-nums"] }}>{h.big}</Text></Hover>
      <Text style={[t.body, { color: c.foregroundMuted, maxWidth: 620 }]}>{h.line}</Text>
      {share ? <LimitBar theme={theme} compact={compact} s={s} now={now} /> : s.period === "window" && s.meter && <PlainMeter theme={theme} compact={compact} s={s} now={now} />}
      {heldLines(s).map(line => <View key={line} style={{ flexDirection: "row", gap: 6, alignItems: "flex-start", marginTop: 2 }}>
        <Icon name="CirclePause" size={13} color={c.foregroundMuted} />
        <Text style={[t.meta, { flex: 1 }]}>{line}</Text>
      </View>)}
    </View>
    {s.calls === 0 ? <Idle theme={theme} compact={compact} s={s} deps={deps} /> : <>
      <View style={{ gap: 4 }}>
        <Text accessibilityRole="header" style={t.section}>Where it went</Text>
        <Lines theme={theme} compact={compact} s={s} />
      </View>
      <Timeline theme={theme} compact={compact} s={s} />
    </>}
    <Text style={[t.small, { maxWidth: 620 }]}>Counts every model call Follow-up causes: its own jobs, and the turns it starts in your agents (Auto-send repairs, the Assistant, recovery). Work you ask your agents for yourself isn't here. Agents read the same numbers with usage_stats.</Text>
  </>;
}

function Lines({ theme, compact, s }: { theme: Theme; compact: boolean; s: UsageStats }) {
  const c = theme.colors; const t = text(c, compact);
  const [open, setOpen] = useState(false);
  const big = s.features.filter((f, i) => i === 0 || f.share >= SMALL_SHARE || f.tip || f.offSince);
  const small = s.features.filter(f => !big.includes(f));
  const fold = small.length >= 2;
  const shown = fold && !open ? big : s.features;
  const tokens = small.reduce((a, f) => a + f.tokens, 0);
  return <View>
    {shown.map((f, i) => <FeatureRow key={f.feature} theme={theme} compact={compact} f={f} first={i === 0} s={s} />)}
    {fold && <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={open ? "Fold the smaller lines" : `${small.length} smaller lines, ${pctWords(tokens / Math.max(1, s.tokens) * 100)} together`} onPress={() => setOpen(v => !v)}
      style={(st: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: compact ? 48 : 40, borderTopWidth: 1, borderTopColor: c.border, opacity: st.hovered ? 0.8 : 1 })}>
      <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={c.foregroundMuted} />
      <Text style={[t.meta, { flex: 1 }]}>{open ? "Show fewer" : `${small.length} smaller: ${small.map(f => f.title).join(", ")} · ${tokenWords(tokens)}, ${pctWords(tokens / Math.max(1, s.tokens) * 100)} together`}</Text>
    </Pressable>}
  </View>;
}

const amber = (theme: Theme) => theme.colors.surface0.toLowerCase() === "#ffffff" || /^#f/i.test(theme.colors.surface0) ? "#b45309" : theme.colors.statusWarning;

function LimitBar({ theme, compact, s, now }: { theme: Theme; compact: boolean; s: UsageStats; now: number }) {
  const c = theme.colors; const t = text(c, compact); const l = s.limit!;
  const reset = resetLabel(l.resetsAt, now);
  const ours = Math.max(l.ourPct, 0.6);
  return <View accessibilityLabel={`5-hour limit: ${l.windowPct}% used, Follow-up ${pctWords(l.ourPct)}${reset ? `, resets ${reset}` : ""}`} style={{ gap: 6, marginTop: 4 }}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 8, borderRadius: 4, backgroundColor: withAlpha(c.foreground, 0.08), flexDirection: "row", overflow: "hidden" }}>
      <View style={{ width: `${ours}%`, backgroundColor: l.ourPct >= 10 ? amber(theme) : c.foreground }} />
      <View style={{ width: 2, backgroundColor: c.surface0 }} />
      <View style={{ width: `${Math.max(0, l.windowPct - ours)}%`, backgroundColor: withAlpha(c.foreground, 0.28) }} />
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 2 }}>
      <Legend theme={theme} color={l.ourPct >= 10 ? amber(theme) : c.foreground} label={`Follow-up ${pctWords(l.ourPct)}`} />
      <Legend theme={theme} color={withAlpha(c.foreground, 0.28)} label={`Your agents ${pctWords(l.windowPct - l.ourPct)}`} />
      <Text style={t.meta}>{`${100 - l.windowPct}% left${reset ? ` · resets ${reset}` : ""}`}</Text>
    </View>
  </View>;
}
/** No share to show (Smart Session doesn't report the machine's window cost): the meter beside the tokens, unsplit. */
function PlainMeter({ theme, compact, s, now }: { theme: Theme; compact: boolean; s: UsageStats; now: number }) {
  const c = theme.colors; const t = text(c, compact); const m = s.meter!;
  const reset = resetLabel(m.resetsAt, now);
  return <View accessibilityLabel={`${m.account} 5-hour meter: ${m.pct}% used${reset ? `, resets ${reset}` : ""}`} style={{ gap: 6, marginTop: 4 }}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 8, borderRadius: 4, backgroundColor: withAlpha(c.foreground, 0.08), overflow: "hidden" }}>
      <View style={{ width: `${Math.min(100, m.pct)}%`, height: 8, backgroundColor: withAlpha(c.foreground, 0.28) }} />
    </View>
    <Text style={t.meta}>{`${m.account} 5-hour meter ${m.pct}%, all your agents together · ${100 - m.pct}% left${reset ? ` · resets ${reset}` : ""}`}</Text>
  </View>;
}
function Legend({ theme, color, label }: { theme: Theme; color: string; label: string }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
    <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color }} />
    <Text style={text(theme.colors).meta}>{label}</Text>
  </View>;
}

function FeatureRow({ theme, compact, f, first, s }: { theme: Theme; compact: boolean; f: FeatureLine; first: boolean; s: UsageStats }) {
  const c = theme.colors; const t = text(c, compact);
  const share = pctWords(f.share * 100);
  const asked = f.calls - f.byItself;
  const meta = [f.does, f.models.join(", "), `${f.calls} ${f.calls === 1 ? "call" : "calls"}${asked && f.byItself ? `, ${asked} you asked for` : !f.byItself ? ", all you asked for" : ""}`,
    ...(unknownWords(f) ? [unknownWords(f)!] : [])].filter(Boolean).join(" · ");
  const off = offWords(f, s.now);
  const bar = <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 6, borderRadius: 3, backgroundColor: withAlpha(c.foreground, 0.07), overflow: "hidden", ...(compact ? {} : { width: 120 }) }}>
    <View style={{ width: `${Math.max(2, Math.round(f.share * 100))}%`, height: 6, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: withAlpha(c.foreground, f.heavy && !off ? 0.8 : 0.45) }} />
  </View>;
  const cost = costWords(f.costUsd);
  return <View accessibilityLabel={`${f.title}: ${f.unknown === f.calls ? "no token count" : `${tokenWords(f.tokens)} tokens`}, ${share} of Follow-up's use, ${f.calls} calls${f.models.length ? ` on ${f.models.join(" and ")}` : ""}${off ? `. ${off}` : ""}`}
    style={{ paddingVertical: compact ? 14 : 12, gap: 10, borderTopWidth: first ? 0 : 1, borderTopColor: c.border }}>
    {compact
      ? <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
          <Text style={[t.label, { flex: 1 }]}>{f.title}</Text>
          <Text style={[t.label, { fontVariant: ["tabular-nums"] }]}>{lineTokens(f)}</Text>
          <Text numberOfLines={1} style={[t.meta, { minWidth: 34, textAlign: "right" }]}>{share}</Text>
        </View>
        {bar}
        <Text style={t.meta}>{meta}</Text>
      </View>
      : <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={t.label}>{f.title}</Text>
          <Text numberOfLines={2} style={t.meta}>{meta}</Text>
        </View>
        <Hover text={cost ? `${cost} at API prices` : undefined}><Text style={[t.label, { fontVariant: ["tabular-nums"], width: 64, textAlign: "right" }]}>{lineTokens(f)}</Text></Hover>
        {bar}
        <Text numberOfLines={1} style={[t.meta, { width: 64, textAlign: "right" }]}>{share}</Text>
      </View>}
    {off && <OffLine theme={theme} compact={compact} f={f} words={off} period={s.period} />}
    {f.tip && <TipBlock theme={theme} compact={compact} f={f} period={s.period} />}
    {f.feature === "autosend" && f.workspaces.length > 0 && f.tip && <AutoSendWorkspaces theme={theme} compact={compact} f={f} period={s.period} />}
  </View>;
}

/** A feature that's off: its history stays, and one quiet line says so, with its own switch to turn it back on. */
function OffLine({ theme, compact, f, words, period }: { theme: Theme; compact: boolean; f: FeatureLine; words: string; period: UsagePeriod }) {
  const c = theme.colors; const t = text(c, compact);
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: compact ? 44 : 32 }}>
    <Icon name="CircleOff" size={13} color={c.foregroundMuted} />
    <Text style={[t.meta, { flex: 1 }]}>{words}</Text>
    <FeatureSwitch theme={theme} compact={compact} f={f} period={period} />
  </View>;
}

/**
 * The feature's own on/off: the feature registry's switch (`follow.set-feature`, the one Settings shows), or Auto-send's
 * default for newly tracked workspaces (Settings → Following → Auto-send).
 */
function FeatureSwitch({ theme, compact, f, period }: { theme: Theme; compact: boolean; f: FeatureLine; period: UsagePeriod }) {
  const setFeature = useRpc(setFeatureRpc); const follow = useRpc(setFollowSettingsRpc); const cache = useQueryClient(); const toast = useToast();
  const [local, setLocal] = useState<boolean | null>(null);
  const sw = f.switch;
  if (!sw) return null;
  const value = local ?? sw.on;
  const write = (v: boolean) => {
    setLocal(v);
    const done = sw.kind === "autosend-default" ? follow({ enable_auto_sends_default: v }) : setFeature({ id: sw.id, on: v });
    void done.then(() => cache.invalidateQueries({ queryKey: keyOf(period) }), e => { setLocal(null); toast.error(errorText(e)); });
  };
  if (sw.kind === "autosend-default") return <Switch theme={theme} compact={compact} label="New workspaces" accessibilityLabel="Auto-send in newly tracked workspaces" value={value} onChange={write} />;
  return <Switch theme={theme} compact={compact} label={value ? "On" : "Off"} accessibilityLabel={FEATURE_INFO[f.feature].title} value={value} onChange={write} />;
}

/**
 * What to do about a heavy line: one sentence, the cheaper setting as one click, and the feature's own switch. The
 * click writes the same setting Settings does (decided: a toast, undo in place, no confirm); Undo writes back what was
 * there. Auto-send's button follows the saved switches instead: after "Turn off in all N" the page re-reads and the tip
 * itself offers "Turn back on in N" for exactly those workspaces, the same as on any later load.
 */
function TipBlock({ theme, compact, f, period }: { theme: Theme; compact: boolean; f: FeatureLine; period: UsagePeriod }) {
  const c = theme.colors; const t = text(c, compact);
  const write = useRpc(setAgentSettingRpc); const follow = useRpc(setFollowSettingsRpc); const compass = useRpc(setCompassRpc); const cache = useQueryClient(); const toast = useToast();
  const [applied, setApplied] = useState<TipAction | null>(null);
  const [busy, setBusy] = useState(false);
  const tip = f.tip!;
  const run = async (a: TipAction, undo: boolean) => {
    setBusy(true);
    try {
      if (a.kind === "role") await write({ role: a.role, entry: undo ? a.undo : a.entry });
      else if (a.kind === "compass") await compass({ cadence: undo ? a.undo : a.cadence });
      else for (const id of a.workspaceIds) await follow({ workspace: { workspaceId: id, enable_auto_sends: a.on } });
      setApplied(undo || a.kind === "autosend" ? null : a);
      if (!undo) toast.show(a.done, { variant: "success" });
      // Auto-send's next button comes from the re-read (its reverse), so wait for it before the button frees up.
      const reread = cache.invalidateQueries({ queryKey: keyOf(period) });
      if (a.kind === "autosend") await reread;
    } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
  };
  const autosend = f.feature === "autosend";
  const grow = compact && !autosend;
  const action = applied ?? tip.action;
  const title = applied ? "Undo" : tip.action?.label;
  return <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: compact ? 10 : 14, padding: compact ? 12 : 10, paddingLeft: 12, borderRadius: 8, backgroundColor: c.surface1, borderLeftWidth: 2, borderLeftColor: withAlpha(c.foreground, 0.3) }}>
    <View style={{ flexDirection: "row", gap: 8, flex: compact ? undefined : 1, minWidth: 0 }}>
      <Icon name="Lightbulb" size={14} color={c.foregroundMuted} />
      <Text style={[t.body, { flex: 1, color: c.foreground }]}>{applied ? `${applied.done}.` : tip.text}</Text>
    </View>
    <View style={{ flexDirection: compact && autosend ? "column" : "row", alignItems: compact && autosend ? "flex-start" : "center", gap: 12, justifyContent: compact ? "space-between" : "flex-end" }}>
      {action && title && <Button theme={theme} compact={compact} title={title} loading={busy} disabled={busy} grow={grow} onPress={() => void run(action, !!applied)} />}
      <FeatureSwitch theme={theme} compact={compact} f={f} period={period} />
    </View>
  </View>;
}

function Timeline({ theme, compact, s }: { theme: Theme; compact: boolean; s: UsageStats }) {
  const c = theme.colors; const t = text(c, compact);
  const max = Math.max(1, ...s.buckets.map(b => b.tokens));
  const now = Date.parse(s.now);
  const label = (iso: string) => {
    const d = new Date(iso);
    return s.period === "week" ? d.toLocaleDateString([], { weekday: "short" }) : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  };
  const busyFrom = s.busiest ? Date.parse(s.busiest.from) : NaN, busyTo = s.busiest ? Date.parse(s.busiest.to) : NaN;
  const n = s.buckets.length;
  const ticks = s.period === "week" ? s.buckets.map((_, i) => i) : compact ? [0, Math.floor(n / 2), n - 1] : s.period === "today" ? [0, 6, 12, 18, 23] : [0, 4, 8, 12, 16, 19];
  // A short week (a quiet install's two days) keeps day-sized bars instead of stretching two across the width.
  const narrow = s.period === "week" && n < 7;
  return <View style={{ gap: 8 }}>
    <Text accessibilityRole="header" style={t.section}>When</Text>
    <View style={narrow ? { width: `${Math.round(n / 7 * 100)}%` as const, minWidth: 120 } : undefined}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: compact ? 64 : 72, flexDirection: "row", alignItems: "flex-end", gap: s.period === "week" ? 8 : 3, borderBottomWidth: 1, borderBottomColor: c.border }}>
        {s.buckets.map((b: Bucket) => {
          const at = Date.parse(b.from); const future = at > now;
          const busy = at >= busyFrom && at < busyTo;
          const hpx = b.tokens ? Math.max(3, Math.round((b.tokens / max) * (compact ? 60 : 68))) : 0;
          return <Hover key={b.from} style={{ flex: 1 }} text={b.tokens ? `${label(b.from)} · ${tokenWords(b.tokens)} tokens${b.top ? ` · mostly ${FEATURE_INFO[b.top].title}` : ""}` : undefined}>
            <View style={{ height: compact ? 64 : 72, justifyContent: "flex-end" }}>
              {future ? <View style={{ height: 1, backgroundColor: withAlpha(c.foreground, 0.08) }} />
                : <View style={{ height: hpx, borderTopLeftRadius: 2, borderTopRightRadius: 2, backgroundColor: withAlpha(c.foreground, busy ? 0.8 : 0.32) }} />}
            </View>
          </Hover>;
        })}
      </View>
      <View style={{ flexDirection: "row", justifyContent: s.period === "week" ? "space-around" : "space-between", marginTop: 8 }}>
        {ticks.map(i => <Text key={i} numberOfLines={1} style={t.small}>{label(s.buckets[i]!.from)}</Text>)}
      </View>
    </View>
    {s.busiest && <Text style={t.meta}>
      <Text style={[t.meta, { color: c.foreground, fontWeight: "600" }]}>{`Busiest ${s.period === "week" ? new Date(s.busiest.from).toLocaleDateString([], { weekday: "long" }) : `${label(s.busiest.from)}–${label(s.busiest.to)}`}`}</Text>
      {`: ${tokenWords(s.busiest.tokens)} tokens, ${Math.round(s.busiest.tokens / s.tokens * 100)}% of the ${s.period === "window" ? "window" : s.period === "today" ? "day" : "week"}. Mostly ${FEATURE_INFO[s.busiest.feature].title}, ${s.busiest.calls} ${s.busiest.calls === 1 ? "call" : "calls"}.`}
    </Text>}
  </View>;
}

/** Nothing used yet: what will use tokens, in Settings → Agents' own words, so the first number isn't a surprise. */
function Idle({ theme, compact, s, deps }: { theme: Theme; compact: boolean; s: UsageStats; deps: UsageDeps }) {
  const c = theme.colors; const t = text(c, compact);
  return <View style={{ gap: 10 }}>
    <Text accessibilityRole="header" style={t.section}>What will use tokens</Text>
    <View>
      {s.idle.map((i, n) => <View key={i.feature} style={{ flexDirection: compact ? "column" : "row", gap: compact ? 2 : 10, alignItems: compact ? "stretch" : "baseline", paddingVertical: compact ? 12 : 9, borderTopWidth: n ? 1 : 0, borderTopColor: c.border }}>
        <Text style={[t.label, compact ? null : { width: 180 }]}>{FEATURE_INFO[i.feature].title}</Text>
        <Text style={[t.body, { flex: compact ? undefined : 1, color: c.foregroundMuted }]}>{i.when}</Text>
      </View>)}
    </View>
    <View style={{ alignSelf: compact ? "stretch" : "flex-start" }}><Button theme={theme} compact={compact} title="Choose models in Settings → Agents" onPress={deps.openAgents} /></View>
  </View>;
}

function AutoSendWorkspaces({ theme, compact, f, period }: { theme: Theme; compact: boolean; f: FeatureLine; period: UsagePeriod }) {
  const c = theme.colors; const t = text(c, compact);
  const follow = useRpc(setFollowSettingsRpc); const cache = useQueryClient(); const toast = useToast();
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const [all, setAll] = useState(false);
  // Every list pages (invariant 63): four first, then Show all N, a page at a time.
  return <View>
    <PagedRows items={f.workspaces} open={all} onToggle={() => setAll(v => !v)} preview={4} theme={theme} compact={compact} icon="Folder" noun="workspaces" row={(w, i) => {
      const on = local[w.id] ?? w.enable_auto_sends;
      const used = `${w.calls} ${w.calls === 1 ? "repair" : "repairs"} · ${w.unknown === w.calls ? "not reported" : `${tokenWords(w.tokens)} tokens`}`;
      return <View key={w.id || i} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: compact ? 48 : 36, borderTopWidth: i ? 1 : 0, borderTopColor: withAlpha(c.foreground, 0.06) }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={t.body}>{w.title}</Text>
          {compact && <Text style={t.meta}>{used}</Text>}
        </View>
        {!compact && <Text style={[t.meta, { width: 170, textAlign: "right" }]}>{used}</Text>}
        {on !== null ? <Switch theme={theme} compact={compact} label={on ? "On" : "Off"} accessibilityLabel={`Auto-send in ${w.title}`} value={on}
          onChange={v => { setLocal(m => ({ ...m, [w.id]: v })); void follow({ workspace: { workspaceId: w.id, enable_auto_sends: v } }).then(() => cache.invalidateQueries({ queryKey: keyOf(period) }), e => { setLocal(m => { const n = { ...m }; delete n[w.id]; return n; }); toast.error(errorText(e)); }); }} />
          : <Text style={[t.meta, { width: 90, textAlign: "right" }]}>not tracked</Text>}
      </View>;
    }} />
  </View>;
}
