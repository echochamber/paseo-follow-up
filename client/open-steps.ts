import type { OpenStep } from "../shared/display";

/** What each step of `rowOpenSteps` does on this surface. */
export type StepOpeners = { [K in OpenStep["kind"]]: (id: string) => void };

/** Runs a row's open steps in order (invariant 135): every surface that opens a picked row goes through here. */
export function runOpenSteps(steps: readonly OpenStep[], open: StepOpeners): void {
  for (const step of steps) open[step.kind](step.kind === "agent" ? step.agentId : step.workspaceId);
}
