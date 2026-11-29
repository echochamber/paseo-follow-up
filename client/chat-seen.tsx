import { useEffect, useMemo, useSyncExternalStore } from "react";
import * as sdk from "@getpaseo/plugin/client";
import type { ContextRequest } from "../shared/catch-up";
import { askingNow, landedOnScreen, unreadAnswer } from "../shared/your-questions";
import { useContextStore } from "./more-context";
import { appVisible, onVisibilityChange } from "./visibility";

/**
 * A chat question's answer that lands while its agent's chat is on screen counts as read at once (shared/your-questions.ts
 * `landedOnScreen`; 2026-11-28, Tom on #387). The chat on screen is Paseo's focused agent: the `{ focused: true }`
 * composer is the very object `{ agentId }` resolves to for that agent (Paseo's composer source caches one per state),
 * so comparing the two names it without a new host API. The window must be visible too. Hosts without composers
 * (Paseo 0.15) don't say, and D3 holds: unread until the developer writes again in that chat.
 *
 * Mounted by the workspace header's Follow-up icon, which is on screen whenever that workspace's chats are.
 */
type Selector = { agentId: string } | { focused: true };
const host = sdk as unknown as Partial<{ useComposers(selector: Selector): readonly unknown[] }>;
/** Fixed for the app's lifetime, so the hooks below run on every render or on none. */
export const knowsFocusedChat = typeof host.useComposers === "function";

/** Each chat row's state as this client last saw it; one per client (the panel and Home run in one app). */
const lastSeen = new Map<string, ContextRequest["state"]>();
const sent = new Set<string>();

const useWindowVisible = () => useSyncExternalStore(onVisibilityChange, appVisible, appVisible);

export function ChatAnswersSeen({ workspaceId }: { workspaceId: string }) {
  return knowsFocusedChat ? <Watch workspaceId={workspaceId} /> : null;
}

function Watch({ workspaceId }: { workspaceId: string }) {
  const { requests } = useContextStore();
  const focused = host.useComposers!({ focused: true })[0] ?? null;
  const visible = useWindowVisible();
  // Only agents with a chat question asking, or answered and unread: the rest have nothing to land.
  const agents = useMemo(() => [...new Set(requests.filter(r => r.workspaceId === workspaceId && r.via === "chat" && r.askedOf && (askingNow(r) || unreadAnswer(r))).map(r => r.askedOf!))], [requests, workspaceId]);
  return <>{agents.map(a => <AgentSeen key={a} agentId={a} focused={visible ? focused : null} requests={requests} />)}</>;
}

function AgentSeen({ agentId, focused, requests }: { agentId: string; focused: unknown; requests: ContextRequest[] }) {
  const { source } = useContextStore();
  const mine = host.useComposers!({ agentId })[0] ?? null;
  const onScreen = !!mine && mine === focused;
  useEffect(() => {
    for (const r of requests) {
      if (r.via !== "chat" || r.askedOf !== agentId) continue;
      const was = lastSeen.get(r.id);
      lastSeen.set(r.id, r.state);
      if (!landedOnScreen(was, r, onScreen) || sent.has(r.id) || !source?.questionAction) continue;
      sent.add(r.id);
      void source.questionAction({ id: r.id, action: "seen" }).catch(() => { sent.delete(r.id); });
    }
  }, [requests, agentId, onScreen, source]);
  return null;
}
