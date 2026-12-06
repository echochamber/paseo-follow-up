import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TurnEnd, hookStandIn } from "../server/turn-end";

/**
 * 2026-12-06 (render-fixture-leftovers): the screenshot harness's scripted agents run on a provider with no Stop hook, so
 * Follow-up sent them its turn-end check as a chat message and every render drew "Follow-up turn-end check: ..." as the
 * developer's own bubble. A person on Claude Code never sees that text: the hook carries it. FOLLOW_UP_HOOKED_PROVIDERS
 * lets a harness daemon count its stand-in provider as hooked; unset (every real install) nothing changes.
 */

const reply = [{ type: "user_message", text: "Fix the nightly export" }, { type: "assistant_message", text: "Fixed and merged." }];

function turnEnd(sent: string[]) {
  return new TurnEnd({ input: async () => ({ entry: { role: "main", workspaceId: "w1" }, syncedAt: null, needsYouAt: null, nudge: true, receipt: {} }), saveReceipt: async () => undefined, send: async (_a: unknown, _w: unknown, text: string) => { sent.push(text); } } as never);
}

test("hookStandIn reads FOLLOW_UP_HOOKED_PROVIDERS: listed providers only, nothing when unset", () => {
  assert.equal(hookStandIn("followup-fixture/fixture", {}), false);
  assert.equal(hookStandIn("followup-fixture/fixture", { FOLLOW_UP_HOOKED_PROVIDERS: "followup-fixture/fixture" }), true);
  assert.equal(hookStandIn("pi", { FOLLOW_UP_HOOKED_PROVIDERS: " followup-fixture/fixture , pi " }), true);
  assert.equal(hookStandIn("opencode", { FOLLOW_UP_HOOKED_PROVIDERS: "followup-fixture/fixture" }), false);
  assert.equal(hookStandIn("", { FOLLOW_UP_HOOKED_PROVIDERS: "," }), false);
  // An agent reports its provider id, not the "provider/model" it was created with: either form matches.
  assert.equal(hookStandIn("followup-fixture", { FOLLOW_UP_HOOKED_PROVIDERS: "followup-fixture/fixture" }), true);
  assert.equal(hookStandIn("followup-fixture", { FOLLOW_UP_HOOKED_PROVIDERS: "followup-fixture" }), true);
});

test("a hooked stand-in provider gets no turn-end message; one not listed still does", async () => {
  const before = process.env.FOLLOW_UP_HOOKED_PROVIDERS;
  process.env.FOLLOW_UP_HOOKED_PROVIDERS = "followup-fixture/fixture";
  try {
    const sent: string[] = [];
    const t = turnEnd(sent);
    t.turnStarted("a1", "followup-fixture");
    assert.equal(await t.turnEnded({ id: "a1", provider: "followup-fixture", parentAgentId: null }, { kind: "completed" }, "t1", reply), null);
    assert.deepEqual(sent, [], "no chat message for the stand-in: its check is the hook's");
    t.turnStarted("a2", "pi");
    assert.ok(await t.turnEnded({ id: "a2", provider: "pi", parentAgentId: null }, { kind: "completed" }, "t2", reply), "a provider not listed keeps its turn-end message");
  } finally {
    if (before === undefined) delete process.env.FOLLOW_UP_HOOKED_PROVIDERS; else process.env.FOLLOW_UP_HOOKED_PROVIDERS = before;
  }
});

test("the screenshot daemon counts its scripted agents' provider as hooked", () => {
  const src = readFileSync(new URL("../scripts/screenshots.mjs", import.meta.url), "utf8");
  assert.match(src, /FOLLOW_UP_HOOKED_PROVIDERS: FIXTURE_PROVIDER/);
  assert.doesNotMatch(src, /provider: "followup-fixture\/fixture"/, "every scripted agent is created through FIXTURE_PROVIDER");
});
