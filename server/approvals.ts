import { randomUUID } from "node:crypto";
import { APPROVALS_MAX, APPROVAL_TTL_MS, approvalAlert, type Approval } from "../shared/approvals";
import type { Alert } from "../shared/alerts";
import { agentActor, type Actor } from "../shared/actor";

/**
 * Agent requests that wait for the developer (shared/approvals.ts, invariant 310). In memory: a request is a moment's
 * ask, and a reload drops it, so the agent asks again rather than something running long after it was asked.
 *
 * - `request` files one (the same agent, RPC and input again is the same request) and never runs anything.
 * - `approve` runs it once, as the asking agent with the developer's approval (`run`), only for the developer.
 * - `decline` drops it. Both answer "gone" for a request that expired or was already decided.
 * - Nothing messages the asking agent: no agent wakes for this (it sees the result in the status tools).
 */
export type ApprovalDeps = {
  /** Runs the RPC with the approval: the worker's bridge, which lets an approved agent call through (index.server.ts). */
  run: (rpc: string, input: unknown, actor: Actor) => Promise<unknown>;
  /** Needs you changed (the Home feed reads again). */
  onChange?: () => void;
  now?: () => number;
};

export class AgentApprovals {
  private held: Approval[] = [];
  private running = new Set<string>();
  private now: () => number;
  constructor(private d: ApprovalDeps) { this.now = d.now ?? Date.now; }

  private live(): Approval[] {
    const now = this.now();
    const live = this.held.filter(a => Date.parse(a.expiresAt) > now);
    if (live.length !== this.held.length) this.held = live;
    return live;
  }

  /** Files the agent's request. Never runs it. */
  request(r: { tool: string; rpc: string; input: unknown; agentId: string; agentTitle: string | null; what: string; from: string }): Approval {
    const same = JSON.stringify([r.agentId, r.rpc, r.input]);
    const was = this.live().find(a => JSON.stringify([a.agentId, a.rpc, a.input]) === same);
    if (was) return was;
    const now = this.now();
    const a: Approval = { id: randomUUID(), tool: r.tool, rpc: r.rpc, input: r.input, agentId: r.agentId, agentTitle: r.agentTitle,
      what: r.what, from: r.from, since: new Date(now).toISOString(), expiresAt: new Date(now + APPROVAL_TTL_MS).toISOString(), failed: null };
    // The oldest goes past the cap, so a looping agent can't flood Needs you.
    this.held = [...this.live(), a].slice(-APPROVALS_MAX);
    this.d.onChange?.();
    return a;
  }

  list(): Approval[] { return [...this.live()]; }
  rows(): Alert[] { return this.live().map(approvalAlert); }

  /** The developer's Approve or Decline. `by` must be the developer: an agent never decides its own request. */
  async act(id: string, decision: "approve" | "decline", by: Actor): Promise<{ ok: boolean; gone?: boolean; text: string }> {
    if (by.kind !== "developer") throw new Error("Only the developer can approve or decline an agent's request.");
    const a = this.live().find(x => x.id === id);
    if (!a) return { ok: false, gone: true, text: "This request expired or was already decided." };
    if (decision === "decline") {
      this.held = this.held.filter(x => x.id !== id);
      this.d.onChange?.();
      return { ok: true, text: `Declined: ${a.what}` };
    }
    // One run per request, even on a double click.
    if (this.running.has(id)) return { ok: true, text: `${a.what}: already on its way` };
    this.running.add(id);
    try {
      await this.d.run(a.rpc, a.input, agentActor(a.agentId, a.agentTitle));
      this.held = this.held.filter(x => x.id !== id);
      return { ok: true, text: `Approved: ${a.what}` };
    } catch (error) {
      const text = String((error as Error)?.message ?? error).slice(0, 300);
      this.held = this.held.map(x => x.id === id ? { ...x, failed: text } : x);
      return { ok: false, text };
    } finally {
      this.running.delete(id);
      this.d.onChange?.();
    }
  }
}
