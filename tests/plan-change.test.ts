import test from "node:test";
import assert from "node:assert/strict";
import { AgentActions, PLANNED_TOOLS, type AgentActionDeps } from "../server/agent-actions";
import { RPC_TOOLS } from "../server/agent-parity";
import { changedValues, confirmedResult, jsonSize, PLAN_WHOLE_MAX, touchedBefore } from "../shared/plan-change";
import type { State } from "../shared/model";
import { applyChange, emptyPrWorkflowConfig, workflowFor, type PrWorkflowConfig } from "../shared/workflows";

/**
 * 2026-12-05, the developer: setting 16 repositories to No review took set_pr_workflow 16 times, and each dry run and
 * each confirm echoed the whole Shipping PRs config (every repository) back. Invariant 264,
 * a-planned-action-returns-only-what-changes: a dry run shows the rows the change touches as they are now, a confirm
 * the values that changed (before → after), for every planned action that is one developer RPC.
 */
const REPOS = Array.from({ length: 24 }, (_, i) => `acme-org/service-${i}`);
/** follow.pr-workflow's answer for a config, as the store builds it (the rows' detection fixed to GitHub). */
const view = (config: PrWorkflowConfig) => {
  const repos = REPOS.map(repo => { const { workflow: w, from } = workflowFor(config, repo, ["dana-dev"]); return { repo, workflow: w.id, workflowFrom: from, setting: w.ship, detected: "github", effective: "github",
    reason: "Using GitHub. Graphite isn’t set up on this machine.", path: `/home/user/src/${repo.split("/")[1]}`, inherits: from !== "repo", mergeMethod: w.mergeMethod, reviewFix: w.reviewFix, reviewComments: w.reviewComments, review: w.review,
    deploy: null, github: { methods: ["squash", "merge"], preferred: "squash", autoMerge: true, mergeQueue: false }, canMerge: true }; });
  return { gt: { installed: false, signedIn: false }, workflows: config.workflows.map(w => ({ ...w, repos: repos.filter(r => r.workflow === w.id).length })), rule: config.rule, logins: ["dana-dev"],
    default: "auto", reviewFix: { kind: "builtin" }, reviewComments: "reply", repos };
};

function fixture() {
  const config = emptyPrWorkflowConfig();
  const calls: string[] = [];
  const deps = {
    store: { snapshot: async () => ({ version: 1, workspaces: [] }) as unknown as State, mutate: async <T>(fn: (s: State) => T) => fn({ version: 1, workspaces: [] } as unknown as State) },
    prActions: {} as AgentActionDeps["prActions"], engine: {} as AgentActionDeps["engine"],
    inbox: { list: async () => ({ enabled: true, rows: [] }), act: async () => ({ results: [] }), noteAction: async () => undefined },
    rpc: {
      async validate(_method: string, input: unknown) { return input; },
      async call(method: string, input: any) {
        calls.push(method);
        if (method === "follow.pr-workflow") return view(config);
        if (method === "follow.set-pr-workflow") { applyChange(config, input, ["dana-dev"]); return view(config); }
        return { method };
      },
    },
  } as AgentActionDeps;
  return { agent: new AgentActions(deps), calls };
}

test("a-planned-action-returns-only-what-changes: set_pr_workflow's dry run shows the touched rows, its confirm the change", async () => {
  const f = fixture();
  const whole = jsonSize(view(emptyPrWorkflowConfig()));
  assert.ok(whole > 5 * PLAN_WHOLE_MAX, `the whole config is big (${whole} characters)`);
  const plan = await f.agent.run("orchestrator", "set_pr_workflow", { repo: "acme-org/service-7", workflow: "agent-merges" }) as any;
  const done = await f.agent.run("orchestrator", "set_pr_workflow", { confirm: true, planId: plan.planId }) as any;
  console.log(`set_pr_workflow on 24 repositories: dry run ${jsonSize(plan)} characters, confirm ${jsonSize(done)} (each echoed ${whole} before)`);
  assert.ok(jsonSize(plan) < PLAN_WHOLE_MAX, `the dry run is small (${jsonSize(plan)})`);
  assert.deepEqual(plan.before.repos.map((r: { repo: string }) => r.repo), ["acme-org/service-7"], "only the row the change names");
  assert.deepEqual(plan.before.workflows.map((w: { id: string }) => w.id), ["agent-merges"], "and the workflow it names");
  assert.match(plan.before.unchanged, /more rows and fields/);
  assert.deepEqual(plan.change, { repo: "acme-org/service-7", workflow: "agent-merges" });
  assert.ok(jsonSize(done) < PLAN_WHOLE_MAX, `the confirm is small (${jsonSize(done)})`);
  assert.deepEqual(done.changed, [
    { at: "workflows[team-review].repos", before: 24, after: 23 },
    { at: "workflows[agent-merges].repos", before: 0, after: 1 },
    { at: "repos[acme-org/service-7].workflow", before: "team-review", after: "agent-merges" },
    { at: "repos[acme-org/service-7].workflowFrom", before: "other", after: "repo" },
    { at: "repos[acme-org/service-7].inherits", before: true, after: false },
    { at: "repos[acme-org/service-7].review", before: "team", after: "none" },
  ]);
  assert.deepEqual(f.calls, ["follow.pr-workflow", "follow.pr-workflow", "follow.set-pr-workflow"], "the dry run reads; the confirm reads, then writes");
  // Defining a workflow: the confirm names the new one, not every repository.
  const define = await f.agent.run("orchestrator", "set_pr_workflow", { define: { from: "agent-merges", name: "Public repos", ship: "github" } }) as any;
  const defined = await f.agent.run("orchestrator", "set_pr_workflow", { confirm: true, planId: define.planId }) as any;
  console.log(`set_pr_workflow define: dry run ${jsonSize(define)} characters, confirm ${jsonSize(defined)}`);
  assert.ok(jsonSize(define) < PLAN_WHOLE_MAX && jsonSize(defined) < PLAN_WHOLE_MAX);
  assert.deepEqual(defined.changed.map((c: { at: string }) => c.at), ["workflows[public-repos]"]);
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
