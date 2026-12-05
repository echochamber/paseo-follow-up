import { Children, isValidElement, useSyncExternalStore, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, copyable } from "./text";
import { RichText } from "./rich-text";
import { focusRing } from "./kit";
import { withAlpha, type Colors } from "./theme";
import { optionMetrics } from "../shared/option-rows";

/**
 * The answer options, on every surface that shows them (shared/option-rows.ts): one grouped list with hairline
 * dividers. OptionList holds the rows; OptionRow is one option (a letter, the label, Recommended, the consequence).
 */

type MQ = { matches: boolean; addEventListener?(t: "change", f: () => void): void; removeEventListener?(t: "change", f: () => void): void };
const fineQuery = (): MQ | null => { const w = globalThis as { matchMedia?(q: string): MQ }; return Platform.OS === "web" && typeof w.matchMedia === "function" ? w.matchMedia("(pointer: fine)") : null; };
/** A fine pointer (a mouse or trackpad, so a keyboard to pick by letter); never on native or a touch screen. */
export function useFinePointer(): boolean {
  return useSyncExternalStore(
    on => { const m = fineQuery(); m?.addEventListener?.("change", on); return () => m?.removeEventListener?.("change", on); },
    () => fineQuery()?.matches ?? false,
    () => false,
  );
}

export function OptionList({ c, children, radio, label }: { c: Colors; children: ReactNode;
  /** A radiogroup (pick, then send) with this accessible name; omitted, the rows act on their own. */ radio?: boolean; label?: string }) {
  const rows = Children.toArray(children).filter(isValidElement);
  if (!rows.length) return null;
  return <View accessibilityRole={radio ? "radiogroup" : undefined} accessibilityLabel={label} style={{ borderRadius: 8, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
    {rows.map((row, i) => <View key={row.key ?? i} style={i ? { borderTopWidth: 1, borderTopColor: c.border } : null}>{row}</View>)}
  </View>;
}

export function OptionRow({ c, letter, own = false, label, consequence, consequenceLines, recommended = false, selected, disabled, onPress, compact, dense = false,
  role = "radio", a11yLabel, a11yHint, a11yState, still = false, muted = false, tag, check = false, below, aside, trailing, dim = false, children }: {
  c: Colors; letter?: string;
  /** Something else: a pen in place of the letter. */ own?: boolean;
  label: string; consequence?: string | null;
  /** Lines of the consequence; undefined reads it whole. */ consequenceLines?: number;
  recommended?: boolean; selected: boolean; disabled: boolean; onPress: () => void; compact: boolean; dense?: boolean;
  role?: "radio" | "button" | "text"; a11yLabel?: string; a11yHint?: string; a11yState?: object;
  /** A past answer: not a target, so no 44 px floor. */ still?: boolean;
  /** Not the one picked on a past card: muted through colour, still readable. */ muted?: boolean;
  /** A short word after the label: Sending…, Your answer. */ tag?: string;
  /** Picked: a check in place of the letter. */ check?: boolean;
  below?: ReactNode; aside?: ReactNode; trailing?: ReactNode; dim?: boolean;
  /** Opens inside the row while it is picked: the note on a letter, the answer on Something else. */ children?: ReactNode;
}) {
  const fine = useFinePointer();
  const m = optionMetrics({ compact, dense, fine, still });
  const name = a11yLabel ?? `${letter ? `${letter}. ` : ""}${label}${recommended ? ". Recommended" : ""}${consequence ? `. ${consequence}` : ""}`;
  const mark = selected && check && !own ? <Icon name="Check" size={m.boxed ? 12 : 14} color={m.boxed ? c.accentForeground : c.accent} />
    : own ? <Icon name="PenLine" size={m.boxed ? 11 : 13} color={selected ? (m.boxed ? c.accentForeground : c.accent) : c.foregroundMuted} />
    : <Text style={{ color: selected ? (m.boxed ? c.accentForeground : c.accent) : muted ? c.foregroundMuted : m.boxed ? c.foreground : c.foregroundMuted, fontSize: m.boxed ? 11 : 13, lineHeight: m.boxed ? 14 : m.labelLine, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{letter}</Text>;
  return <View style={{ backgroundColor: selected && !still ? withAlpha(c.accent, 0.08) : "transparent", opacity: dim ? 0.45 : 1 }}>
    {/* Picked: an accent edge, so the pick reads at a glance in a list without per-row borders. */}
    {selected && <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, backgroundColor: c.accent, zIndex: 1 }} />}
    <View style={{ flexDirection: "row", alignItems: "stretch" }}>
    <Pressable accessibilityRole={role} aria-checked={role === "radio" ? selected : undefined} accessibilityState={a11yState ?? (role === "radio" ? { checked: selected, disabled } : { disabled })}
      accessibilityLabel={name} accessibilityHint={a11yHint} disabled={disabled || still} onPress={onPress}
      style={(state: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({ ...focusRing(state.focused, c, true), flex: 1, flexDirection: "row", alignItems: consequence || below ? "flex-start" : "center", gap: m.boxed ? 10 : 8,
        paddingHorizontal: m.padH, paddingVertical: m.padV, minHeight: m.minHeight, justifyContent: "flex-start",
        backgroundColor: still || selected ? "transparent" : state.pressed ? c.surface2 : state.hovered && !disabled ? c.surface1 : "transparent" })}>
      {(letter || own) && (m.boxed
        ? <View style={{ width: 20, height: 20, marginTop: 0, borderRadius: 5, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: selected ? c.accent : c.border, backgroundColor: selected ? c.accent : c.surface1 }}>{mark}</View>
        : <View style={{ width: 14, height: m.labelLine, alignItems: "center", justifyContent: "center" }}>{mark}</View>)}
      <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}>
          <RichText linkColor={c.foreground} style={{ color: muted ? c.foregroundMuted : c.foreground, fontSize: compact ? 14 : 13, lineHeight: m.labelLine, fontWeight: muted ? "400" : "600" }}>{label}</RichText>
          {recommended && <Text style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600" }}>Recommended</Text>}
          {!!tag && <Text accessibilityLiveRegion="polite" style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15, fontWeight: "600" }}>{tag}</Text>}
        </View>
        {!!consequence && <RichText selectable={copyable} linkColor={c.foreground} numberOfLines={consequenceLines} style={{ color: c.foregroundMuted, fontSize: m.consequenceSize, lineHeight: m.consequenceLine }}>{consequence}</RichText>}
        {below}
      </View>
      {aside}
    </Pressable>
    {trailing}
    </View>
    {selected && children ? <View style={{ paddingHorizontal: m.padH, paddingBottom: m.padV + 4 }}>{children}</View> : null}
  </View>;
}
