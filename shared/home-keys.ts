/**
 * Home's keys (desktop and web), the one list the keys sheet draws (client/home.tsx `HomeKeysSheet`). The handlers are
 * the list walk (`listMove`, shared/list-keys.ts), the search field and Search from anywhere; a letter Catch up also
 * uses does the same thing here (O opens the chat, S shows the keys).
 */
import type { ListKeyEvent } from "./list-keys";

export const HOME_KEYS: readonly { key: string; what: string; when?: "search" | "pane"; combos?: readonly string[];
  /** Listed (and handled) only while this feature is on. */ needs?: "prs" }[] = [
  { key: "↑ ↓ / J K", what: "Move through the list" },
  { key: "Home / End", what: "First or last row" },
  { key: "↵ / O", what: "Open the selected workspace's chat" },
  { key: "Double-click", what: "Open a workspace's chat" },
  { key: "S", what: "Show the keys" },
  { key: "P", what: "Open the Pull requests page", needs: "prs", combos: ["P"] },
  { key: "/", what: "Search", when: "search" },
  { key: "↑ / ↓", what: "Move through the results", when: "search" },
  { key: "↵", what: "Show the result; ↵ again opens its chat", when: "search" },
  { key: "Esc", what: "Clear the search, then leave it", when: "search" },
  { key: "⌘↵", what: "Send the answer you're writing", when: "pane", combos: ["Cmd+Enter", "Ctrl+Enter"] },
];

/**
 * Home's keys past the shared walk (`listMove`): P opens the Pull requests page while its feature is on. Plain only (⌘P
 * is Paseo's), never while typing.
 */
export function homeKey(e: ListKeyEvent, typing: boolean, prsOn: boolean): "prs" | null {
  if (typing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return null;
  return e.key === "p" && prsOn ? "prs" : null;
}
