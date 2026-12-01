import { useSyncExternalStore } from "react";
import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { RichText } from "./rich-text";
import { TimelineCard } from "./timeline-card";
import { goToCard } from "./card-data";
import { useCardsOn, subscribeDisplay, displayValues } from "./display";
import { useContextStore } from "./more-context";
import { useLive, type LiveStore } from "./live";
import { timelineSupported } from "./created";
import { MOMENT_KIND, MOMENT_VERSION, momentCardSchema, momentLabel, momentView, type MomentCard, type MomentLive } from "../shared/moments";

export type MomentDeps = {
  store: LiveStore;
  /** Home with the question open to answer (timeline items get no navigation, so it goes through Home's params). */
  openQuestion(workspaceId: string, questionId: string): void;
  /** The workspace's Follow-up view, where Your questions lives. */
  openQuestions(workspaceId: string): void;
};

/** Questions you ask in chat, live: off only once a Display read said so (unknown is on, invariant 7). */
const useChatQuestionsOn = () => useSyncExternalStore(subscribeDisplay, () => displayValues()?.enable_chat_questions !== false, () => true);

const GLYPH: Record<MomentCard["kind"], string> = { card: "LayoutList", question: "MessageCircleQuestion", "chat-question": "MessageSquareReply" };
const HINT = { card: "Opens the card in Follow-up", question: "Opens the question to answer it", questions: "Opens Your questions in Follow-up" } as const;

/**
 * Follow-up's moments in an agent's chat (shared/moments.ts): a card shown, a question asked, a question the developer
 * asked in chat. Live from the stores the client already keeps (the live list, Your questions), so a card makes no
 * request of its own. A Display switch turned off after the call draws nothing (#457).
 */
function MomentCardView({ item, theme, layout, deps }: PluginTimelineItemProps<MomentCard> & { deps: MomentDeps }) {
  const c = theme.colors;
  const card = item.data;
  const cardsOn = useCardsOn();
  const chatOn = useChatQuestionsOn();
  const { requests } = useContextStore();
  const workspaceId = card.kind === "chat-question" ? null : card.workspaceId;
  const workspace = useLive(deps.store, () => workspaceId ? deps.store.get(workspaceId) ?? null : null);
  if ((card.kind === "card" && !cardsOn) || (card.kind === "chat-question" && !chatOn)) return null;
  const request = card.kind === "chat-question" ? requests.find(r => r.id === card.requestId) ?? null : null;
  const live: MomentLive = card.kind === "chat-question" ? { request } : { workspace: workspace as MomentLive["workspace"] };
  const view = momentView(card, live);
  const tone = view.tone === "warning" ? c.statusWarning : view.tone === "success" ? c.statusSuccess : c.foregroundMuted;
  const open = view.opens === "card" && card.kind === "card" && card.workspaceId ? () => goToCard(card.workspaceId!, card.id, layout.compact)
    : view.opens === "question" && card.kind === "question" && card.workspaceId ? () => deps.openQuestion(card.workspaceId!, card.id)
    : view.opens === "questions" && request?.workspaceId ? () => deps.openQuestions(request.workspaceId!)
    : null;
  return <TimelineCard theme={theme} compact={layout.compact} glyph={<Icon name={GLYPH[card.kind]} size={15} color={view.tone === "warning" ? c.statusWarning : c.foregroundMuted} />}
    title={view.title} titleRich strong={!!open} word={view.word} wordColor={tone} meta={view.meta} onPress={open} label={momentLabel(view)} hint={view.opens ? HINT[view.opens] : undefined}>
    {!!view.answer && <RichText plain numberOfLines={2} style={{ color: c.foreground, fontSize: 12, lineHeight: 17, marginTop: 4 }}>{view.answer}</RichText>}
  </TimelineCard>;
}

/** The renderer; the transform is client/chat.tsx's one tool_call transformer (`followChatItem`). */
export function contributeMoments(client: PluginClientContext, deps: MomentDeps): () => void {
  if (!timelineSupported(client)) return () => {};
  const remove = client.addTimelineRenderer({ kind: MOMENT_KIND, version: MOMENT_VERSION, schema: momentCardSchema, Component: props => <MomentCardView {...props} deps={deps} /> });
  return () => { void remove(); };
}
