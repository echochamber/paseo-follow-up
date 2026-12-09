// A report labels an error with its code, never its words (invariant 154), and an HTTP status only where the tool put
// one: `HTTP nnn` or a status leading a line, the one rule `glabStatus` reads (`glab-status-only-from-glab`,
// invariant 335). A 404 or 429 inside a URL in a network error is part of the words, not a status. Invented hosts only.
import test from "node:test";
import assert from "node:assert/strict";
import { LogRing } from "../server/report-issue/diagnostics";
import { workspaceSubject, type FollowUpReportDeps } from "../server/report-issue-adapter";
import type { State } from "../shared/model";
import { clock, pr, workspace } from "./fixtures";

const NET_404 = 'glab: Get "https://gitlab.acme.dev/api/v4/projects/svc-404%2Fapp/merge_requests/17": dial tcp: lookup gitlab.acme.dev: no such host';
const NET_429 = 'glab: Get "https://gitlab.acme.dev/api/v4/projects/platform%2Fapp/merge_requests/429/approvals": context deadline exceeded';

async function section(errors: string[]) {
  const w = workspace({ id: "ws-report", prs: errors.map((error, i) => pr({ key: `example/app#${i + 1}`, number: i + 1, error })) });
  const deps = {
    snapshot: async () => ({ workspaces: [w] } as unknown as State), logs: new LogRing(), now: () => clock, agents: async () => [],
  } as unknown as FollowUpReportDeps;
  const s = await workspaceSubject(deps, w.id);
  return Object.fromEntries(s!.section.rows)["PR refresh errors"];
}

test("report-error-status-only-from-the-tool: a 404 or 429 in an error's URL never labels it with that status", async () => {
  assert.equal(await section([NET_404, NET_429]), "2 error");
  assert.equal(await section(["glab: 404 Project Not Found (HTTP 404)", "glab: HTTP 429", "GitHub HTTP 502"]), "1 HTTP 404, 1 HTTP 429, 1 HTTP 502");
  assert.equal(await section(["404 Not Found"]), "1 HTTP 404", "a status leading the line is the tool's");
  assert.equal(await section(["RATE_LIMITED by the host"]), "1 RATE_LIMITED");
});

