/**
 * The one read of "the main agent is closed" (invariant 291): discovery's Workspace.mainClosedSince. Needs you's line
 * (shared/attention.ts), the Agents section (shared/view-r.ts) and the main agent's own line (shared/now.ts) all ask
 * this. A leaf module: shared/now.ts can't import shared/send-decision.ts without a cycle through shared/model.ts.
 */
export const mainClosed = (w: { mainClosedSince?: string | null }): boolean => !!w.mainClosedSince;
