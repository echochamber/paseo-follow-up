import test from "node:test";
import assert from "node:assert/strict";
import { headerLine, titleSaysTrigger } from "../shared/attention";
import { mergeBlockers } from "../shared/pr-actions";
import { WAITS_ON_YOU } from "../shared/task-rows";
import { pr, snapshot, workspace } from "./fixtures";

test("P3-15: a waiting task's line doesn't repeat what moves it when its title already says so", () => {
  assert.equal(titleSaysTrigger("Check retries in staging after the deploy", "After #143 deploys"), true);
  assert.equal(titleSaysTrigger("Verify #143 in staging", "After #143 deploys"), true, "the same PR");
  assert.equal(titleSaysTrigger("Clean up the feature flag once merged", "After #12 merges"), true);
  assert.equal(titleSaysTrigger("Check retries in staging", "After #143 deploys"), false, "otherwise the line names it");
  assert.equal(titleSaysTrigger("Verify #14300", "After #143 deploys"), false, "#14300 is not #143");
  const w = workspace({ obligations: [{ id: "t1", title: "Check retries in staging after the deploy", status: "waiting", enable_follow_up: true, afterPrs: ["example/app#143"], afterStage: "deployed" }] as never });
  const line = headerLine(w, Date.now()).text;
  assert.doesNotMatch(line, /after the deploy · after/i, line);
});

test("the messages strip does not send you elsewhere for a Send that sits beside it (invariant 317)", () => {
  assert.equal(WAITS_ON_YOU, "waits for your Send");
  assert.doesNotMatch(WAITS_ON_YOU, /Needs/, "P3-16's no-break Needs you went with the pointer");
});

test("P3-18: merge blockers are noun phrases (they follow \"Merge opens when it clears:\")", () => {
  const blocked = pr({ snapshot: snapshot({ prWorkflow: "github", draft: true, reviewDecision: "REVIEW_REQUIRED", failedChecks: ["test"], conflict: true }) as never });
  const list = mergeBlockers(blocked);
  assert.deepEqual(list.slice(0, 4), ["Draft status", "A missing approval", "Merge conflicts", "Failed required checks"]);
  for (const b of list) assert.doesNotMatch(b, /^(Awaiting|Required checks (failed|pending|not started)|Refresh|Behind)/, b);
});
