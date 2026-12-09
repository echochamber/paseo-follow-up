import { z } from "zod";
import type { Alert } from "./alerts";

/**
 * Agent actions that install, update, download or start code from outside Follow-up wait for the developer
 * (invariant 310, `outside-code-waits-for-the-developer`). Agent parity stays: an agent can ask for each of them, but its
 * own confirm only files a request, shown in Needs you with Approve and Decline, saying what gets installed and from
 * where. Only the developer's Approve runs it; the developer's own button runs it directly, as before.
 *
 * `OUTSIDE_CODE` is the one list, keyed by the RPC the action runs, so every path into those handlers is gated in one
 * place: the agent tool's confirm (server/agent-actions.ts) and the worker's RPC bridge (index.server.ts), which
 * refuses an agent's call to one of them without an approval. A new RPC that installs or starts code goes here.
 */

export type OutsideCode = {
  /** What runs, as the Needs-you row's title ("Install and start Send to Paseo"). */
  what: string;
  /** Where the code comes from, short: the row's line leads with it ("send-to-paseo from npm"). */
  from: string;
};

const FOLLOW_UP_NPM = "paseo-follow-up from npm";

/** RPC name → what the call would run, or null when this input installs or starts nothing (a setting turned off). */
export const OUTSIDE_CODE: Readonly<Record<string, (input: Record<string, unknown>) => OutsideCode | null>> = {
  "follow.set-up-send-to-paseo": i => i.action === "install"
    ? { what: "Install and start Send to Paseo", from: "send-to-paseo from npm" }
    : { what: "Start Send to Paseo again", from: "send-to-paseo, already in Paseo" },
  "follow.install-update": i => ({ what: `Install Follow-up ${typeof i.version === "string" ? i.version : ""}`.trim(), from: FOLLOW_UP_NPM }),
  "follow.retry-move": () => ({ what: "Reinstall Follow-up under its new plugin id", from: FOLLOW_UP_NPM }),
  // Setup's connect (invariant 340): a stdio server is a command Claude Code will start, so an agent's confirm asks; a
  // remote server (a URL) starts nothing on the host.
  "follow.source-connect": i => typeof i.command === "string" && i.command
    ? { what: `Add ${typeof i.name === "string" ? i.name : "a server"} to Claude Code`, from: [i.command, ...(Array.isArray(i.args) ? i.args : [])].join(" ").slice(0, 120) }
    : null,
  // Settings → General: only a change that lets Follow-up install versions on its own, or newer ones, needs approval.
  "follow.set-updates": i => {
    const parts = [i.mode === "auto" ? "install updates on its own" : null, i.channel === "beta" ? "take beta versions" : null].filter(Boolean);
    return parts.length ? { what: `Let Follow-up ${parts.join(" and ")}`, from: FOLLOW_UP_NPM } : null;
  },
};

/** What this RPC call would install or start, or null when it needs no approval. */
export function outsideCode(rpc: string, input: unknown): OutsideCode | null {
  const f = OUTSIDE_CODE[rpc];
  return f ? f((input ?? {}) as Record<string, unknown>) : null;
}

/** A pending request lives a day; past it the row goes and the agent asks again. At most this many wait at once. */
export const APPROVAL_TTL_MS = 24 * 3_600_000;
export const APPROVALS_MAX = 10;

export const approvalSchema = z.object({
  id: z.string().min(1).max(80),
  /** The agent tool and the RPC it runs, with the input it checked at the dry run. */
  tool: z.string().max(80),
  rpc: z.string().max(120),
  input: z.unknown(),
  agentId: z.string().max(200),
  agentTitle: z.string().max(200).nullable(),
  what: z.string().max(120),
  from: z.string().max(120),
  since: z.string(),
  expiresAt: z.string(),
  /** The last Approve's failure, shown on the row; the request stays so the developer can try again or decline. */
  failed: z.string().max(300).nullable().default(null),
});
export type Approval = z.infer<typeof approvalSchema>;

export const approvalActInput = z.strictObject({ id: z.string().min(1).max(80), decision: z.enum(["approve", "decline"]) });
export const approvalActOutput = z.object({ ok: z.boolean(), gone: z.boolean().optional(), text: z.string() });

const KEY_PREFIX = "approval/";
/** Follow-up's own source id on the Needs-you rows it shares with other plugins' asks. */
export const APPROVAL_SOURCE = "follow-up";

/**
 * A request as a Home-level Needs-you row (the same row other plugins' asks use, shared/alerts.ts): its title says what
 * runs, its line where the code comes from, then who asked ("send-to-paseo from npm · asked by “Release helper”"), so a
 * line cut short still shows the source. Its buttons are Approve and Decline (client/alert-rows.tsx,
 * `approvalIdOf`), never the generic action, so `alert_action` can't press it for an agent.
 */
export function approvalAlert(a: Approval): Alert {
  return {
    source: APPROVAL_SOURCE, key: `${KEY_PREFIX}${a.id}`, workspaceId: null, agentId: a.agentId,
    title: `${a.what}?`.slice(0, 120),
    detail: `${a.from} · asked by ${a.agentTitle ? `“${a.agentTitle}”` : "an agent"}`.slice(0, 240),
    severity: "warning", action: null, since: a.since, expiresAt: a.expiresAt,
    failed: a.failed ? { at: a.since, text: a.failed } : null,
  };
}

/** The approval a Needs-you row stands for, or null for another plugin's ask. */
export function approvalIdOf(a: Pick<Alert, "source" | "key">): string | null {
  return a.source === APPROVAL_SOURCE && a.key.startsWith(KEY_PREFIX) ? a.key.slice(KEY_PREFIX.length) : null;
}

/** What the agent's confirm answers: nothing ran, and where the request waits. */
export function approvalReply(a: Pick<Approval, "id" | "what" | "from">) {
  return {
    ran: false, pendingApproval: a.id,
    text: `Nothing ran yet. “${a.what}” installs or starts outside code (${a.from}), so it waits for the developer: they see it in Needs you with Approve and Decline. Tell them you asked; don't ask again.`,
  };
}
