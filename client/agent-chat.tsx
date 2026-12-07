import * as uiApi from "@getpaseo/plugin/client/ui";
import type { ComponentType } from "react";

/**
 * Paseo 0.20's `<AgentChat>` (the agent's conversation as its tab shows it), or null in an older app, where the export
 * is undefined. The SDK this plugin builds against predates it, so it is read off the module and typed here.
 * Follow-up mounts it only for a loaded agent and never with its composer (the-chat-is-paseo-s-own-while-awake,
 * AGENTS.md invariant 172): the composer lists the agent's slash commands at mount, which loads an unloaded agent, and
 * edits a draft of its own instead of the agent composer's (invariant 173).
 */
export type AgentChatProps = { agentId: string; hostId?: string; composer?: false | { controls?: "all" | "none"; placeholder?: string }; testID?: string };
export function hostAgentChat(): ComponentType<AgentChatProps> | null {
  const c = (uiApi as unknown as { AgentChat?: ComponentType<AgentChatProps> }).AgentChat;
  return typeof c === "function" || (typeof c === "object" && c !== null) ? c : null;
}
