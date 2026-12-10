// The row under a question that points at a card, and the context a view sets to open cards in place. A question's
// context draws it and the workspace view sets it; its own module so they don't import the shown cards (invariant 357).
import { createContext, useContext } from "react";
import { RichText } from "./rich-text";
import { View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "./text";
import { text, type Theme } from "./kit";
import type { Workspace } from "../shared/model";
import { MiniThumb, firstImage } from "./card-blocks";
import { goToCard, useCards } from "./card-data";
import { useCardsOn } from "./display-store";

/** Set by a view that shows a card in place (the new view's reader, client/view-r.tsx): a link row opens it there. */
export const CardOpenContext = createContext<((cardId: string) => void) | null>(null);

/**
 * The row under a question that points at a card (and Needs you's line): a thumbnail (its first image), the card's
 * title, what it holds and "below". A tap scrolls to the card on desktop, or opens it full screen on a phone.
 */
export function CardLinkRow({ workspace: w, cardId, theme, compact, dense = false }: { workspace: Pick<Workspace, "id" | "shownCards">; cardId: string; theme: Theme; compact: boolean; dense?: boolean }) {
  const c = theme.colors; const t = text(c, compact);
  const on = useCardsOn();
  const data = useCards(w.id, w.shownCards, !dense && on);
  const openHere = useContext(CardOpenContext);
  const listed = w.shownCards?.find(s => s.id === cardId);
  if (!on) return null;
  if (!listed) return <Text style={t.meta}>The card this pointed at was removed.</Text>;
  const card = data.cards.find(x => x.id === cardId);
  const thumb = card ? firstImage(card.blocks) : null;
  const here = !!openHere; const where = compact || here ? "open" : "below";
  const go = () => openHere ? openHere(cardId) : goToCard(w.id, cardId, compact);
  if (dense) return <Pressable accessibilityRole="link" accessibilityLabel={`${listed.title}, ${where}`} onPress={go}>
    <Text numberOfLines={1} style={t.meta}><RichText plain style={{ color: c.foreground, fontWeight: "600" }}>{listed.title}</RichText> {where}</Text>
  </Pressable>;
  return <Pressable accessibilityRole="link" accessibilityLabel={`${listed.title}${card?.contents ? `, ${card.contents}` : ""}, ${compact || here ? "opens it" : "below"}`} onPress={go}
    style={s => ({ flexDirection: "row", alignItems: "center", gap: 10, padding: 6, marginHorizontal: -6, borderRadius: 6, minHeight: compact ? 48 : undefined, backgroundColor: s.pressed ? c.surface2 : (s as { hovered?: boolean }).hovered ? c.surface1 : "transparent" })}>
    {thumb ? <MiniThumb src={thumb} workspaceId={w.id} theme={theme} size={{ width: 48, height: 30 }} />
      : <View style={{ width: 30, height: 30, borderRadius: 6, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}><Icon name="LayoutList" size={14} color={c.foregroundMuted} /></View>}
    <View style={{ flex: 1, minWidth: 0 }}>
      <RichText plain numberOfLines={1} style={[t.body, { fontWeight: "600" }]}>{listed.title}</RichText>
      {!!card?.contents && <Text numberOfLines={1} style={t.small}>{card.contents}</Text>}
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
      <Text style={t.meta}>{where}</Text>
      <Icon name={compact || here ? "ChevronRight" : "ArrowDown"} size={13} color={c.foregroundMuted} />
    </View>
  </Pressable>;
}
