// A row's reason line: why it ranks where it does, with its source. Home's list, Dispatch and the brief draw it
// (invariant 357).
import { View } from "react-native";
import { Text } from "./text";
import { PRIORITY_SOURCE_LABEL } from "../shared/priorities";
import type { Colors } from "./theme";

/**
 * The reason line: why a row ranks where it does, with its source. A note from the developer's sources is its own
 * words ("Dana: client call Tue"), which already say who; other sources keep their chip.
 */
export function PriorityLine({ reason, source, c, size = 12, lines = 1 }: { reason: string; source: { kind: keyof typeof PRIORITY_SOURCE_LABEL; label: string } | null; c: Colors; size?: number; lines?: number }) {
  // A note from the developer's sources already says who said it ("Dana: client call Tue"): the note alone, no chip.
  if (source?.kind === "compass") return <Text numberOfLines={lines} style={{ minWidth: 0, color: c.foregroundMuted, fontSize: size, fontStyle: "italic" }}>{reason}</Text>;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
    {source && source.kind !== "paseo" && <View style={{ paddingHorizontal: 5, height: 16, justifyContent: "center", borderRadius: 3, backgroundColor: c.surface2 }}>
      <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 10, lineHeight: 13 }}>{PRIORITY_SOURCE_LABEL[source.kind]}</Text>
    </View>}
    <Text numberOfLines={lines} style={{ flex: 1, minWidth: 0, color: c.foregroundMuted, fontSize: size, fontStyle: "italic" }}>{reason}</Text>
  </View>;
}
