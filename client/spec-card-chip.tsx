// The workspace header's spec link when the agent keeps its spec as the card `spec` (invariant 357).
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "./text";
import type { Theme } from "./kit";
import type { Workspace } from "../shared/model";
import { goToCard } from "./card-data";
import { useCardsOn } from "./display-store";

/** The header's spec link when the agent keeps its spec as the card `spec`: it goes to that card. */
export function SpecCardChip({ workspace: w, theme, compact }: { workspace: Pick<Workspace, "id" | "shownCards">; theme: Theme; compact: boolean }) {
  const c = theme.colors;
  const spec = useCardsOn() ? w.shownCards?.find(s => s.id === "spec") : undefined;
  if (!spec) return null;
  return <Pressable accessibilityRole="link" accessibilityLabel={`The spec: ${spec.title}`} onPress={() => goToCard(w.id, "spec", compact)} hitSlop={compact ? 0 : 6}
    style={s => ({ flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 32 : 20, paddingHorizontal: 6, borderRadius: 999, maxWidth: 260, backgroundColor: s.pressed ? c.surface2 : c.surface1 })}>
    <Icon name="FileText" size={11} color={c.foregroundMuted} />
    <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 11, lineHeight: 16, flexShrink: 1 }}>Spec · {spec.title}</Text>
  </Pressable>;
}
