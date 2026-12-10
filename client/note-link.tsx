// The small icon link under a question or a brief's ask. Questions and the brief draw it; its own module so questions
// don't import the brief (invariant 357).
import { Pressable, Text } from "./text";
import { Icon } from "@getpaseo/plugin/client/ui";
import { focusRing } from "./kit";
import { withAlpha, type Colors } from "./theme";

export function NoteLink({ icon, label, a11y, disabled, onPress, c, compact }: { icon: string; label: string; a11y: string; disabled: boolean; onPress: () => void; c: Colors; compact: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={a11y} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} hitSlop={6}
    style={({ hovered, pressed, focused }: { hovered?: boolean; pressed: boolean; focused?: boolean }) => ({ ...focusRing(focused, c), flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: compact ? 44 : 28, paddingHorizontal: 4, marginLeft: -4, borderRadius: 6, opacity: disabled ? 0.5 : pressed ? 0.7 : 1, backgroundColor: hovered && !disabled ? withAlpha(c.foreground, 0.05) : "transparent" })}>
    <Icon name={icon} size={14} color={c.foregroundMuted} />
    <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 18, fontWeight: "500" }}>{label}</Text>
  </Pressable>;
}
