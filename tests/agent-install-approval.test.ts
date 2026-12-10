import test from "node:test";
import assert from "node:assert/strict";
import { AgentActions } from "../server/agent-actions";
import { SendToPaseoSetup } from "../server/send-to-paseo";
import { RPC_TOOLS } from "../server/agent-parity";
import { until } from "./support/until";

/**
 * Invariant 310 (outside-code-waits-for-the-developer). 2026-12-07, Paseo's plugin review of 2.7.0: an agent could plan
 * set_up_send_to_paseo and confirm it itself, which installed and started the send-to-paseo npm package with no action
 * by the developer. An agent's confirm of an action that installs or starts outside code now files a request in Needs
 * you; only the developer's Approve runs it, Decline drops it, and the developer's own button runs it directly.
 * All data here is invented.
 */

const AGENT = "agent-acme-1";

function setup() {
  const installs: string[] = [];
  const sendToPaseo = new SendToPaseoSetup({
    listPlugins: async () => [{ id: "follow-up", enabled: true, status: "running" }] as never,
    invoke: async () => null, install: async source => { installs.push(source); }, enable: async () => undefined,
    serverId: async () => "srv-acme",
  });
  const handlers = new Map<string, { input: { parseAsync(i: unknown): Promise<unknown> }; run: (i: any, c: any) => unknown }>([
    ["follow.send-to-paseo", { input: { parseAsync: async i => i }, run: () => sendToPaseo.view(true) }],
    ["follow.set-up-send-to-paseo", { input: { parseAsync: async i => i }, run: (i: { action: string }) => i.action === "install" ? sendToPaseo.install() : sendToPaseo.enable() }],
  ]);
  return { installs, sendToPaseo, handlers };
}

/** main's bridge, for the first test: the agent's call reaches the handler with the agent as actor. */
const plainBridge = (handlers: ReturnType<typeof setup>["handlers"]) => ({
  async validate(m: string, i: unknown) { return handlers.get(m)!.input.parseAsync(i); },
  async call(m: string, i: unknown, actor?: unknown) { return handlers.get(m)!.run(i, { actor }); },
});

const actionsWith = (rpc: unknown, approvals?: unknown) => new AgentActions({
  store: { snapshot: async () => ({ version: 1, workspaces: [] }) }, inbox: { noteAction: async () => undefined },
  rpc, approvals, agentTitle: async () => "Setup helper",
} as never);

const planAndConfirm = async (actions: AgentActions, args: Record<string, unknown> = { action: "install" }) => {
  const plan = await actions.run(AGENT, "set_up_send_to_paseo" as never, args) as { planId: string; needsApproval?: string };
  const out = await actions.run(AGENT, "set_up_send_to_paseo" as never, { ...args, confirm: true, planId: plan.planId });
  return { plan, out: out as Record<string, unknown> };
};

test("an agent's plan and confirm of the Send to Paseo install installs nothing", async () => {
  const { installs, handlers } = setup();
  const requests: unknown[] = [];
  const approvals = { request: (r: unknown) => { requests.push(r); return { id: "req-1", what: "x", from: "y" }; } };
  const { plan } = await planAndConfirm(actionsWith(plainBridge(handlers), approvals));
  await until(() => requests.length > 0, "the request for the developer");
  assert.deepEqual(installs, [], "the agent's own confirm never runs the installer");
  assert.equal(requests.length, 1, "it files one request for the developer");
  assert.match(String(plan.needsApproval), /send-to-paseo from npm/, "the dry run says what and from where");
});

test("the request shows in Needs you; the developer's Approve runs it once", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const { rpcBridge } = await import("../server/rpc-bridge");
  const { approvalIdOf } = await import("../shared/approvals");
  const { installs, handlers } = setup();
  const bridge = rpcBridge(handlers as never, () => ({}));
  const approvals = new AgentApprovals({ run: bridge.callApproved });
  const { out } = await planAndConfirm(actionsWith(bridge, approvals));
  assert.equal(out.ran, false);
  const rows = approvals.rows();
  assert.equal(rows.length, 1, "one Needs-you row");
  assert.match(rows[0]!.title, /^Install and start Send to Paseo\?$/);
  assert.equal(rows[0]!.detail, "send-to-paseo from npm · asked by “Setup helper”", "what and from where lead, then who");
  const id = approvalIdOf(rows[0]!)!;
  await assert.rejects(approvals.act(id, "approve", { kind: "agent", agentId: AGENT, title: null }), /Only the developer/, "an agent can't approve");
  assert.deepEqual(installs, []);
  const [a, b] = await Promise.all([approvals.act(id, "approve", { kind: "developer" }), approvals.act(id, "approve", { kind: "developer" })]);
  assert.equal(a.ok, true); assert.equal(b.ok, true);
  await until(() => installs.length > 0, "the approved install");
  assert.deepEqual(installs, ["npm:send-to-paseo"], "Approve runs the install exactly once");
  assert.equal(approvals.rows().length, 0, "and the row goes");
  assert.equal((await approvals.act(id, "approve", { kind: "developer" })).gone, true, "a second Approve finds nothing");
});

test("Decline drops the request and installs nothing", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const { rpcBridge } = await import("../server/rpc-bridge");
  const { approvalIdOf } = await import("../shared/approvals");
  const { installs, handlers } = setup();
  const bridge = rpcBridge(handlers as never, () => ({}));
  const approvals = new AgentApprovals({ run: bridge.callApproved });
  await planAndConfirm(actionsWith(bridge, approvals));
  const id = approvalIdOf(approvals.rows()[0]!)!;
  assert.equal((await approvals.act(id, "decline", { kind: "developer" })).ok, true);
  assert.equal(approvals.rows().length, 0);
  assert.equal((await approvals.act(id, "approve", { kind: "developer" })).gone, true, "a declined request can't be approved later");
  assert.deepEqual(installs, []);
});

test("the developer's own Install button runs directly; an agent's direct call is refused", async () => {
  const { rpcBridge } = await import("../server/rpc-bridge");
  const { installs, handlers } = setup();
  const bridge = rpcBridge(handlers as never, () => ({}));
  await bridge.call("follow.set-up-send-to-paseo", { action: "install" });
  await until(() => installs.length > 0, "the developer's install");
  assert.deepEqual(installs, ["npm:send-to-paseo"], "the app's call (no actor) is the developer's and installs");
  await assert.rejects(bridge.call("follow.set-up-send-to-paseo", { action: "install" }, { kind: "agent", agentId: AGENT, title: null }), /needs the developer's approval/);
  await assert.rejects(bridge.call("follow.set-up-send-to-paseo", { action: "turn-on" }, { kind: "agent", agentId: AGENT, title: null }), /needs the developer's approval/, "starting an installed plugin is gated too");
});

test("the same request twice is one row, and a looping agent can't flood Needs you", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const { APPROVALS_MAX } = await import("../shared/approvals");
  const approvals = new AgentApprovals({ run: async () => undefined });
  const r = { tool: "install_update", rpc: "follow.install-update", agentId: AGENT, agentTitle: null, what: "Install Follow-up 9.9.9", from: "npm" };
  approvals.request({ ...r, input: { version: "9.9.9" } }); approvals.request({ ...r, input: { version: "9.9.9" } });
  assert.equal(approvals.rows().length, 1);
  for (let i = 0; i < APPROVALS_MAX + 5; i++) approvals.request({ ...r, input: { version: `9.9.${i}` } });
  assert.equal(approvals.rows().length, APPROVALS_MAX);
});

test("class: every agent tool whose RPC installs or starts outside code is a planned tool behind the gate", async () => {
  const { OUTSIDE_CODE, outsideCode } = await import("../shared/approvals");
  const gated = RPC_TOOLS.filter(t => t.rpc in OUTSIDE_CODE);
  assert.deepEqual(gated.map(t => t.name).sort(), ["install_update", "retry_move", "set_up_send_to_paseo", "set_updates", "source_connect"]);
  for (const t of gated) assert.equal(t.kind, "planned", `${t.name} must dry-run so its confirm can become a request`);
  // Settings that install nothing stay the agent's to change.
  assert.equal(outsideCode("follow.set-updates", { mode: "notify" }), null);
  assert.equal(outsideCode("follow.set-updates", { enable_whats_new: false }), null);
  assert.ok(outsideCode("follow.set-updates", { mode: "auto" }));
  assert.ok(outsideCode("follow.set-updates", { channel: "beta" }));
  assert.ok(outsideCode("follow.install-update", { version: "9.9.9" }));
  assert.ok(outsideCode("follow.retry-move", {}));
  // Setup's connect: a stdio command Claude Code will start asks; a remote address starts nothing here.
  assert.ok(outsideCode("follow.source-connect", { name: "acme-local", command: "npx", args: ["-y", "acme-mcp"] }));
  assert.equal(outsideCode("follow.source-connect", { name: "acme-issues", url: "https://mcp.acme.example/mcp" }), null);
});

test("each gated tool's confirm files a request and never reaches its handler", async () => {
  const { AgentApprovals } = await import("../server/approvals");
  const { rpcBridge } = await import("../server/rpc-bridge");
  const ran: string[] = [];
  const pass = { parseAsync: async (i: unknown) => i };
  const handlers = new Map<string, { input: typeof pass; run: () => unknown }>(
    ["follow.updates", "follow.send-to-paseo", "follow.install-update", "follow.retry-move", "follow.set-updates", "follow.set-up-send-to-paseo"]
      .map(m => [m, { input: pass, run: () => { if (!["follow.updates", "follow.send-to-paseo"].includes(m)) ran.push(m); return {}; } }]));
  const bridge = rpcBridge(handlers as never, () => ({}));
  const approvals = new AgentApprovals({ run: bridge.callApproved });
  const actions = actionsWith(bridge, approvals);
  const calls: [string, Record<string, unknown>][] = [["install_update", { version: "9.9.9" }], ["retry_move", {}], ["set_updates", { mode: "auto" }], ["set_up_send_to_paseo", { action: "turn-on" }]];
  for (const [tool, args] of calls) {
    const plan = await actions.run(AGENT, tool as never, args) as { planId: string };
    await actions.run(AGENT, tool as never, { ...args, confirm: true, planId: plan.planId });
  }
  assert.deepEqual(ran, []);
  assert.equal(approvals.rows().length, calls.length);
  // A setting that installs nothing runs on the agent's confirm, as before.
  const plan = await actions.run(AGENT, "set_updates" as never, { mode: "off" }) as { planId: string };
  await actions.run(AGENT, "set_updates" as never, { mode: "off", confirm: true, planId: plan.planId });
  assert.deepEqual(ran, ["follow.set-updates"]);
});
