// The Before / After switch on a card's paired images, inline and in the full-screen viewer. A leaf, so the card's
// blocks and its viewer both draw it without importing each other (invariant 357).
import { View } from "react-native";
import { Pressable, Text } from "./text";
import type { Theme } from "./kit";

/** A Before / After switch: one for the whole set, two equal segments. */
export function BeforeAfter({ value, onChange, theme, compact, big = false }: { value: "before" | "after"; onChange: (v: "before" | "after") => void; theme: Theme; compact: boolean; big?: boolean }) {
  const c = theme.colors;
  const seg = (v: "before" | "after", label: string) => <Pressable key={v} accessibilityRole="radio" aria-checked={value === v} accessibilityState={{ selected: value === v, checked: value === v }} onPress={() => onChange(v)}
    style={s => ({ minHeight: big ? 44 : compact ? 36 : 24, minWidth: big ? 96 : 60, paddingHorizontal: big ? 18 : 10, borderRadius: 6, alignItems: "center", justifyContent: "center",
      backgroundColor: value === v ? c.surface0 : s.pressed ? c.surface2 : "transparent", borderWidth: 1, borderColor: value === v ? c.border : "transparent" })}>
    <Text style={{ color: value === v ? c.foreground : c.foregroundMuted, fontSize: big ? 15 : 12, lineHeight: big ? 20 : 16, fontWeight: value === v ? "600" : "400" }}>{label}</Text>
  </Pressable>;
  return <View accessibilityRole="radiogroup" accessibilityLabel="Show the images before or after" style={{ flexDirection: "row", gap: 2, padding: 2, borderRadius: 8, backgroundColor: c.surface2, alignSelf: "flex-start" }}>
    {seg("before", "Before")}{seg("after", "After")}
  </View>;
}
