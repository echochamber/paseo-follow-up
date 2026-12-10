import test from "node:test";
import assert from "node:assert/strict";
import { mcpIdentity } from "../shared/tool-name";
import { followCall } from "../shared/chat";
import { askedElsewhere, isFollowUpCall } from "../shared/ask-shape";
import { stepOf } from "../shared/turn";

// Paseo 0.20.3 names the MCP server and tool on timeline tool calls (`mcp: { server, tool }`, getpaseo/paseo#12492).
// Follow-up's timeline readers match on that when it's set and fall back to the provider's own name. The agent hook
// reads Claude's and Codex's hook payloads, which carry no `mcp`, so it keeps matching names (tests/hook-native.test.ts).

const call = (name: string, mcp?: { server: string; tool: string }, extra: Record<string, unknown> = {}) =>
  ({ type: "tool_call" as const, callId: `c-${name}`, name, status: "completed" as const, error: null, detail: { type: "unknown", input: {}, output: null }, ...(mcp ? { mcp } : {}), ...extra });

test("mcpIdentity: Paseo's server and tool when both are set, else null", () => {
  assert.deepEqual(mcpIdentity({ mcp: { server: "paseo", tool: "follow_register_pr" } }), { server: "paseo", tool: "follow_register_pr" });
  assert.equal(mcpIdentity({}), null);
  assert.equal(mcpIdentity({ mcp: null }), null);
  assert.equal(mcpIdentity({ mcp: { server: 7, tool: "x" } }), null, "a malformed identity is ignored");
  assert.equal(mcpIdentity({ mcp: { server: "paseo", tool: "" } }), null);
});

test("a Follow-up call reads as ours from its MCP identity, whatever the provider spelled", () => {
  assert.equal(followCall(call("pi_paseo_follow_register_pr", { server: "paseo", tool: "follow_register_pr" }))?.tool, "register_pr");
  assert.equal(followCall(call("weird", { server: "follow-up", tool: "declare_done" }))?.tool, "declare_done");
  // Paseo says it's another server's tool: a Follow-up-looking name doesn't win.
  assert.equal(followCall(call("mcp__paseo__follow_register_pr", { server: "tide-notes", tool: "register_pr" })), null);
  // No identity (a daemon before 0.20.3): the name decides, as before.
  assert.equal(followCall(call("mcp__paseo__follow_register_pr"))?.tool, "register_pr");
});

test("the chat step names a Follow-up call from its MCP identity", () => {
  const step = stepOf({ type: "tool_call", name: "pi_paseo_follow_register_pr", status: "completed", detail: { input: {}, output: null }, mcp: { server: "paseo", tool: "follow_register_pr" } } as never);
  assert.notEqual(step.target, "pi_paseo_follow_register_pr");
  assert.doesNotMatch(step.verb, /Called|Pi paseo/);
});

test("another tool's ask counts; a Follow-up ask spelled oddly doesn't count as another tool's", () => {
  const ask = { question: "Which pasta shape?", options: [{ label: "Penne" }, { label: "Farfalle" }] };
  const followAsk = call("pi_paseo_follow_ask_question", { server: "paseo", tool: "follow_ask_question" }, { detail: { type: "unknown", input: ask, output: null } });
  assert.equal(askedElsewhere([followAsk]), false);
  const boardAsk = call("pi_board_ask", { server: "quill-board", tool: "board_question_ask" }, { detail: { type: "unknown", input: ask, output: null } });
  assert.equal(askedElsewhere([boardAsk]), true);
});

test("with Paseo's MCP identity, a follow_ tool is ours only on Paseo's server or Follow-up's own", () => {
  const ask = { question: "Which glaze?", options: [{ label: "Celadon" }, { label: "Tenmoku" }] };
  // Another server's tool that happens to be named follow_ask_question is that server's ask, not Follow-up's.
  const foreign = call("pi_kiln_ask", { server: "kiln-board", tool: "follow_ask_question" }, { detail: { type: "unknown", input: ask, output: null } });
  assert.equal(isFollowUpCall(foreign), false);
  assert.equal(askedElsewhere([foreign]), true);
  assert.equal(followCall(foreign), null);
  // Follow-up's own, under Paseo's server or its own stdio server.
  assert.equal(isFollowUpCall(call("x", { server: "paseo", tool: "follow_ask_question" })), true);
  assert.equal(isFollowUpCall(call("x", { server: "follow-up", tool: "needs_you" })), true);
  assert.equal(isFollowUpCall(call("x", { server: "paseo", tool: "list_agents" })), false);
  // No identity: the provider's name decides, as before.
  assert.equal(isFollowUpCall(call("mcp__paseo__follow_ask_question")), true);
  assert.equal(isFollowUpCall(call("Bash")), false);
});
