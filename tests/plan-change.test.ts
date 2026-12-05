import test from "node:test";
import assert from "node:assert/strict";
import { AgentActions, PLANNED_TOOLS, type AgentActionDeps } from "../server/agent-actions";
import { RPC_TOOLS } from "../server/agent-parity";
import { changedValues, confirmedResult, jsonSize, PLAN_WHOLE_MAX, touchedBefore } from "../shared/plan-change";
import type { State } from "../shared/model";

/**
 * 2026-12-05, the developer: setting 16 repositories to No review took set_pr_workflow 16 times, and each dry run and
 * each confirm echoed the whole Shipping PRs config (every repository) back. Invariant 257,
 * a-planned-action-returns-only-what-changes: a dry run shows the rows the change touches as they are now, a confirm
 * the values that changed (before → after), for every planned action that is one developer RPC.
 */
const row = (i: number, review: "team" | "none" = "team") => ({ repo: `acme-org/service-${i}`, setting: "auto", detected: "github", effective: "github", reason: "Using GitHub. Graphite isn’t set up on this machine.",
  path: `/home/user/src/service-${i}`, inherits: true, mergeMethod: null, reviewFix: null, reviewComments: null, review, reviewSet: review === "none" ? "none" : null, reviewFrom: review === "none" ? "repo" : "default",
  deploy: null, github: { methods: ["squash", "merge"], preferred: "squash", autoMerge: true, mergeQueue: false }, canMerge: true });
const view = (none: string[] = []) => ({ gt: { installed: false, signedIn: false }, default: "auto", reviewFix: { kind: "builtin" }, reviewComments: "reply", review: "team", logins: ["dana-dev"],
  repos: Array.from({ length: 24 }, (_, i) => row(i, none.includes(`acme-org/service-${i}`) ? "none" : "team")) });

function fixture() {
  let current = view();
  const calls: string[] = [];
  const deps = {
    store: { snapshot: async () => ({ version: 1, workspaces: [] }) as unknown as State, mutate: async <T>(fn: (s: State) => T) => fn({ version: 1, workspaces: [] } as unknown as State) },
    prActions: {} as AgentActionDeps["prActions"], engine: {} as AgentActionDeps["engine"],
    inbox: { list: async () => ({ enabled: true, rows: [] }), act: async () => ({ results: [] }), noteAction: async () => undefined },
    rpc: {
      async validate(_method: string, input: unknown) { return input; },
      async call(method: string, input: any) {
        calls.push(method);
        if (method === "follow.pr-workflow") return structuredClone(current);
        if (method === "follow.set-pr-workflow") { current = view(input.review === "none" ? [input.repo] : []); return structuredClone(current); }
        return { method };
      },
    },
  } as AgentActionDeps;
  return { agent: new AgentActions(deps), calls };
}

test("a-planned-action-returns-only-what-changes: set_pr_workflow's dry run shows the touched row, its confirm the change", async () => {
  const f = fixture();
  const whole = jsonSize(view());
  assert.ok(whole > 5 * PLAN_WHOLE_MAX, `the whole config is big (${whole} characters)`);
  const plan = await f.agent.run("orchestrator", "set_pr_workflow", { repo: "acme-org/service-7", review: "none" }) as any;
  const done = await f.agent.run("orchestrator", "set_pr_workflow", { confirm: true, planId: plan.planId }) as any;
  console.log(`set_pr_workflow on 24 repositories: dry run ${jsonSize(plan)} characters, confirm ${jsonSize(done)} (each echoed ${whole} before)`);
  assert.ok(jsonSize(plan) < PLAN_WHOLE_MAX, `the dry run is small (${jsonSize(plan)})`);
  assert.deepEqual(plan.before.repos.map((r: { repo: string }) => r.repo), ["acme-org/service-7"], "only the row the change names");
  assert.equal(plan.before.review, "team", "a field the change sets by name shows as it is now");
  assert.match(plan.before.unchanged, /more rows and fields/);
  assert.deepEqual(plan.change, { repo: "acme-org/service-7", review: "none" });
  assert.ok(jsonSize(done) < PLAN_WHOLE_MAX, `the confirm is small (${jsonSize(done)})`);
  assert.deepEqual(done.changed, [
    { at: "repos[acme-org/service-7].review", before: "team", after: "none" },
    { at: "repos[acme-org/service-7].reviewSet", before: null, after: "none" },
    { at: "repos[acme-org/service-7].reviewFrom", before: "default", after: "repo" },
  ]);
  assert.deepEqual(f.calls, ["follow.pr-workflow", "follow.pr-workflow", "follow.set-pr-workflow"], "the dry run reads; the confirm reads, then writes");
});

test("every planned RPC tool reads its before through the same narrowing, and small results stay whole", () => {
  for (const t of RPC_TOOLS.filter(t => t.kind === "planned")) assert.ok(PLANNED_TOOLS.includes(t.name as never), t.name);
  const small = { enable_wait: true };
  assert.equal(touchedBefore(small, { enable_wait: false }), small, "a small before is shown whole");
  assert.deepEqual(confirmedResult("t", small, { ok: true }), { ok: true }, "a small result is the result");
  const big = { rows: Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, text: "x".repeat(40) })) };
  assert.equal(confirmedResult("t", null, big), big, "no before to compare with: the result goes on to the reply's own bounding (boundReply)");
  const after = structuredClone(big); after.rows.push({ id: "r200", text: "new" }); after.rows.splice(3, 1);
  assert.deepEqual(changedValues(big, after).map(c => c.at), ["rows[r3]", "rows[r200]"], "rows match by id: an add and a removal, not 197 shifted rows");
  const many = structuredClone(big); for (const r of many.rows) r.text = "y";
  const capped = confirmedResult("t", big, many) as { changed: unknown[]; more: number };
  assert.equal(capped.changed.length, 40); assert.equal(capped.more, 160);
  assert.ok(jsonSize(capped) < 4 * PLAN_WHOLE_MAX, "even a change to every row stays bounded");
});
