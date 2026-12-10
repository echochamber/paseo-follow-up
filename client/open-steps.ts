import { rowOpenSteps, type OpenStep } from "../shared/display";
import { displayValues } from "./display-store";

/** What each step of `rowOpenSteps` does on this surface. */
export type StepOpeners = { [K in OpenStep["kind"]]: (id: string) => void };

/** Display enable_dock_beside_chat as this client last read it (undefined until the first read: dock, invariant 7). */
export const dockBesideChat = (): boolean | undefined => displayValues()?.enable_dock_beside_chat;

/** Runs a row's open steps in order (invariant 135): every surface that opens a picked row goes through here. */
export function runOpenSteps(steps: readonly OpenStep[], open: StepOpeners): void {
  for (const step of steps) open[step.kind](step.kind === "agent" ? step.agentId : step.workspaceId);
}

/**
 * Open chat, wherever it's offered (Home's Enter and Open full, a row menu's Open chat, the workspace view's More and its
 * tab's Open chat): the agent's chat with the view docked in the side panel beside it (`rowOpenSteps` with the chat;
 * none on a phone, nor with Display enable_dock_beside_chat off). 2.6.0-beta.12: the view's More opened the chat alone, so Home's pane menu never docked.
 */
export function openRowChat(row: { agentId: string | null; workspaceId: string | null }, compact: boolean, open: StepOpeners): void {
  runOpenSteps(rowOpenSteps(row, "chat", false, compact, dockBesideChat()), open);
}
