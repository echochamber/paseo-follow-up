import { tempDir, testStore } from "./support/store-temp-dir";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { prState, prStates, RESOLVED, validateNeedsYou, type Brief, type NeedsYouCall, type NeedsYouRecord } from "../shared/brief";
import { emptyReviewerConfig, setReviewerConfig } from "../shared/reviewers";
import { openPrKeys, sectionOf } from "../shared/inbox";
import type { Workspace } from "../shared/model";
import { violations } from "../shared/status-invariants";
import { Inbox, type AgentInfo, type Directory } from "../server/inbox";
import { clock, pr, snapshot, workspace } from "./fixtures";

const iso = (minutes = 0) => new Date(clock + minutes * 60_000).toISOString();
const agent: AgentInfo = { id: "main-agent", workspaceId: "workspace", parentAgentId: null, title: "Main", status: "idle",
  archivedAt: null, updatedAt: iso(), lastUserMessageAt: null, requiresAttention: false, attentionReason: null };
/** An ended PR carries GitHub's merge or close time: by default after the fixture's needs_you call, at iso(1). */
const pull = (number = 12, state: "OPEN" | "MERGED" | "CLOSED" = "OPEN", error: string | null = null, endedAt: string | null = iso(1.5)) =>
  pr({ key: `example/app#${number}`, number, error, snapshot: snapshot({ title: "Add backoff", state, url: `https://github.com/example/app/pull/${number}`,
    ...(state === "OPEN" ? {} : { endedAt }), ...(state === "MERGED" ? { mergedAt: endedAt } : {}) }) });
const ws = (...prs: Workspace["prs"]) => workspace({ title: "Billing retries", prs });
const action: NeedsYouCall = { ask: "Merge the backoff change", kind: "action", links: [{ label: "PR", pr: "example/app#12" }] };

/** Record links like the tool does and drive the worker's real turn end and PR observation paths. */
async function fixture(t: TestContext, call: NeedsYouCall, atCall: Workspace, options: {
  atEnd?: Workspace; closedFlags?: boolean; questionIds?: string[]; primed?: boolean; flagFinishes?: boolean;
} = {}) {
  setReviewerConfig(emptyReviewerConfig());
  const dir = await tempDir(t, "pr-asks-expire-");
  const directory: Directory = {
    async agents() { return [agent]; }, async workspaces() { return [{ id: "workspace", name: atCall.title }]; },
    async agent() { return agent; }, async tail() { return []; }, async clearAttention() {},
  };
  let now = clock + 60_000;
  let current = atCall;
  let record: NeedsYouRecord | null = null;
  const appended: Brief[] = [];
  const open = () => testStore(Inbox, dir, {
    enabled: async () => ({ enable_inbox: true, enable_inbox_pr_closed: options.closedFlags ?? true }), directory,
    sources: { ledger: async () => [], defer: async () => false, session: async () => false, schedule: async () => false },
    guard: async () => null, now: () => now,
    briefs: {
      async sink(_, brief) { appended.push(brief); }, async call() { return record; },
      async pr() { return prState(current, agent.id); }, async prs() { return prStates(current); },
    },
  });
  let box = open();
  await box.store.mutate(s => {
    s.importedAt = iso(-10);
    if (options.primed !== false) { s.primedAt = iso(-10); s.notifiedAt = iso(-10); }
  });
  if (options.flagFinishes === false) {
    now -= 60_000;
    await box.apply([{ agentId: agent.id, event: { type: "turn_end", outcome: "completed", detail: "An unrelated earlier finish" } }]);
    now += 60_000;
    await box.act({ action: "set_finish_flags", agentIds: [agent.id], value: false });
  }
  /** One turn with a needs_you call at its start; `atEnd` is what Follow-up reads by the time it ends, a minute later. */
  const turn = async (turnId: string, atEnd?: Workspace) => {
    await box.turnStarted(agent, turnId);
    const checked = validateNeedsYou(call, key => {
      const match = current.prs.find(p => p.key === key);
      if (!match) throw new Error("Unregistered PR");
      return match.key;
    });
    record = { at: now, turnId, questionIds: options.questionIds, call: checked, openPrs: openPrKeys([current], (checked.links ?? []).flatMap(l => l.pr ? [l.pr] : [])) };
    now += 60_000;
    current = atEnd ?? current;
    await box.turnEnded(agent, { kind: "completed" }, turnId);
  };
  await turn("t1", options.atEnd);
  const entry = async () => (await box.store.snapshot()).entries[agent.id]!;
  return {
    get box() { return box; }, appended, entry, turn,
    /** A reload: the inbox is read again from disk, optionally as a version that kept no call time saved it. */
    async reload(saved: { withoutCallTime?: boolean } = {}) {
      if (saved.withoutCallTime) await box.store.mutate(s => { delete s.entries[agent.id]!.brief!.asked; });
      await box.store.flush();
      box = open();
    },
    async observe(...workspaces: Workspace[]) {
      now += 60_000;
      current = workspaces[0];
      await box.observeFollowUp({ version: 1, workspaces } as never);
      return entry();
    },
  };
}

test("only the expired ask's finish goes away; the merge notice still flags normally", async t => {
  const f = await fixture(t, action, ws(pull()));
  assert.equal((await f.entry()).brief?.state, "open");
  const e = await f.observe(ws(pull(12, "MERGED")));
  assert.equal(e.brief?.state, "superseded");
  assert.equal(e.brief?.outcome, RESOLVED.factEnded);
  assert.equal(f.appended.at(-1)?.id, f.appended[0]?.id);
  assert.deepEqual(e.needs?.reasons.map(r => r.reason), ["pr_merged"]);
  assert.equal(sectionOf((await f.box.list()).rows[0], clock), "needs", "upstream merge-notice grouping still applies");
});

test("expiring an unflagged ask preserves an unrelated finish", async t => {
  const f = await fixture(t, action, ws(pull()), { flagFinishes: false, closedFlags: false });
  assert.equal((await f.entry()).brief?.flagged, false);
  const e = await f.observe(ws(pull(12, "MERGED")));
  assert.equal(e.brief?.state, "superseded");
  assert.equal(e.needs?.reasons[0]?.detail, "An unrelated earlier finish");
});

test("a review links its PR; a link that is no PR neither blocks nor expires the ask", async t => {
  const docs = { label: "Design notes", url: "https://docs.example.invalid/backoff" };
  const f = await fixture(t, { ask: "Review the backoff change", kind: "review", links: [{ label: "PR", pr: "example/app#12" }, docs] }, ws(pull()));
  assert.equal((await f.observe(ws(pull(12, "CLOSED")))).brief?.state, "superseded");
  const urlOnly = await fixture(t, { ask: "Review the linked notes", kind: "review", links: [docs] }, ws(pull()));
  assert.equal((await urlOnly.observe(ws(pull(12, "MERGED")))).brief?.state, "open");
});

test("several linked PRs wait for every one to be read and ended", async t => {
  const mixed: NeedsYouCall = { ...action, links: [...action.links!, { label: "Companion", pr: "example/app#13" }] };
  const f = await fixture(t, mixed, ws(pull(), pull(13)), { closedFlags: false });
  const first = pull(12, "MERGED");
  assert.equal((await f.observe(ws(first))).brief?.state, "open");
  assert.equal((await f.observe(ws(first, pull(13)))).brief?.state, "open");
  const otherEnded = pull(13, "CLOSED");
  assert.equal((await f.observe(ws(first, otherEnded), workspace({
    id: "linked-workspace", mainAgentId: "other-agent", prs: [pull(13, "CLOSED", "Read timed out")],
  }))).brief?.state, "open", "a conflicting unread copy keeps the ask");
  const e = await f.observe(ws(first, otherEnded));
  assert.equal(e.brief?.state, "superseded");
  assert.equal(e.needs, null);
});

test("the saved reference survives an unreadable snapshot both at the call and at turn end", async t => {
  const unread = ws(pull(12, "OPEN", "Read timed out"));
  for (const atEnd of [unread, ws(pull())]) {
    const f = await fixture(t, action, unread, { atEnd });
    assert.equal((await f.entry()).brief?.factsPr, atEnd === unread ? null : "example/app#12");
    assert.equal((await f.observe(unread)).brief?.state, "open");
    assert.equal((await f.observe(ws(pull()))).brief?.state, "open");
    assert.equal((await f.observe(ws(pull(12, "MERGED")))).brief?.state, "superseded");
  }
});

test("a PR ending between the call and turn end expires on the next observation, including priming", async t => {
  const closed = ws(pull(12, "CLOSED"));
  const f = await fixture(t, action, ws(pull()), { atEnd: closed, primed: false });
  assert.equal((await f.entry()).brief?.factsPr, null);
  const e = await f.observe(closed);
  assert.equal(e.brief?.state, "superseded");
  assert.equal(e.needs, null);
});

test("an ask filed after its PR had already merged or closed stays: nothing changed since the call", async t => {
  for (const [kind, state] of [["action", "MERGED"], ["review", "MERGED"], ["review", "CLOSED"]] as const) {
    const ended = ws(pull(12, state, null, iso(-30)));
    const f = await fixture(t, { ...action, ask: "Check production after #12", kind }, ended, { closedFlags: false });
    const e = await f.observe(ended);
    assert.equal(e.brief?.state, "open", `${kind} after ${state}`);
    assert.ok(e.needs?.reasons.some(r => r.reason === "finished"), `${kind} after ${state}`);
  }
});

test("the time compared is the call's: not the brief's, not the observation's, and the same moment is not after", async t => {
  const call = iso(1);
  for (const [endedAt, expected] of [[iso(0.5), "open"], [call, "open"], [iso(1.01), "superseded"], [iso(1.5), "superseded"]] as const) {
    const merged = ws(pull(12, "MERGED", null, endedAt));
    // The brief is made at iso(2) and first observed later still.
    const f = await fixture(t, action, ws(pull()), { atEnd: merged });
    assert.equal((await f.entry()).brief?.at, iso(2));
    assert.equal((await f.observe(merged)).brief?.state, expected, endedAt);
  }
});

test("several linked PRs: all ended and at least one after the call expires; all before it stays", async t => {
  const both: NeedsYouCall = { ...action, links: [...action.links!, { label: "Companion", pr: "example/app#13" }] };
  const before = pull(12, "MERGED", null, iso(-30));
  const mixed = await fixture(t, both, ws(before, pull(13)), { closedFlags: false });
  assert.equal((await mixed.observe(ws(before, pull(13)))).brief?.state, "open", "one is still open");
  assert.equal((await mixed.observe(ws(before, pull(13, "CLOSED")))).brief?.state, "superseded");
  const old = ws(before, pull(13, "CLOSED", null, iso(-20)));
  const settled = await fixture(t, both, old, { closedFlags: false });
  assert.equal((await settled.observe(old)).brief?.state, "open");
});

test("an ended PR with no merge or close time keeps the ask, unless another linked PR ended after the call", async t => {
  for (const state of ["MERGED", "CLOSED"] as const) {
    const f = await fixture(t, action, ws(pull()), { closedFlags: false });
    assert.equal((await f.observe(ws(pull(12, state, null, null)))).brief?.state, "open", state);
  }
  const both: NeedsYouCall = { ...action, links: [...action.links!, { label: "Companion", pr: "example/app#13" }] };
  const f = await fixture(t, both, ws(pull(), pull(13)), { closedFlags: false });
  assert.equal((await f.observe(ws(pull(12, "MERGED", null, null), pull(13, "MERGED")))).brief?.state, "superseded");
});

test("a PR already read ended at the call never counts: not with a time ahead of this clock, not reopened and merged again", async t => {
  // GitHub's clock ahead of the host's: the merge was read before the call, yet its time says after it.
  const ahead = ws(pull(12, "MERGED", null, iso(1.5)));
  const skewed = await fixture(t, action, ahead, { closedFlags: false });
  assert.equal((await skewed.observe(ahead)).brief?.state, "open");
  const closed = ws(pull(12, "CLOSED", null, iso(-30)));
  const f = await fixture(t, { ...action, ask: "Decide what to salvage from #12" }, closed, { closedFlags: false });
  assert.equal((await f.observe(closed)).brief?.state, "open");
  assert.equal((await f.observe(ws(pull()))).brief?.state, "open");
  assert.equal((await f.observe(ws(pull(12, "MERGED", null, iso(3.5))))).brief?.state, "open");
});

test("a PR that had not been read at the call, or that any copy read ended, keeps the ask", async t => {
  const unread = await fixture(t, action, ws(pr({ key: "example/app#12", number: 12, snapshot: null })), { closedFlags: false });
  assert.equal((await unread.observe(ws(pull(12, "MERGED")))).brief?.state, "open");
  assert.deepEqual(openPrKeys([ws(pull()), ws(pull(12, "MERGED"))], ["example/app#12"]), []);
  assert.deepEqual(openPrKeys([ws(pull()), ws(pr({ key: "example/app#12", number: 12, snapshot: null }))], ["example/app#12"]), ["example/app#12"]);
});

test("only GitHub's time counts: the merge time Follow-up writes after its own merge button never expires an ask", async t => {
  // server/pr-actions.ts right after a merge: state and its own clock's mergedAt, no time from GitHub.
  const own = ws(pr({ key: "example/app#12", number: 12, snapshot: snapshot({ title: "Add backoff", state: "MERGED", mergedAt: iso(1.5) }) }));
  for (const [read, expected] of [[iso(0.5), "open"], [iso(1.5), "superseded"]] as const) {
    const f = await fixture(t, action, ws(pull()), { closedFlags: false });
    assert.equal((await f.observe(own)).brief?.state, "open");
    assert.equal((await f.observe(ws(pull(12, "MERGED", null, read)))).brief?.state, expected, "then GitHub is read");
  }
});

test("an incomplete timestamp is an unknown time", async t => {
  for (const partial of ["2027", "2027-01", "2027-01-01", "2027-01-01T10:00", "2027-01-01T10:00:00", ""]) {
    const f = await fixture(t, action, ws(pull()), { closedFlags: false });
    assert.equal((await f.observe(ws(pull(12, "MERGED", null, partial)))).brief?.state, "open", JSON.stringify(partial));
  }
  const f = await fixture(t, action, ws(pull()), { closedFlags: false });
  assert.equal((await f.observe(ws(pull(12, "MERGED", null, "2027-01-01T10:00:00+02:00")))).brief?.state, "superseded");
});

test("the newest time any tracked copy read counts", async t => {
  const stale = ws(pull(12, "CLOSED", null, iso(-30)));
  const f = await fixture(t, action, ws(pull()), { closedFlags: false });
  const other = workspace({ id: "linked-workspace", mainAgentId: "other-agent", prs: [pull(12, "MERGED")] });
  assert.equal((await f.observe(stale, other)).brief?.state, "superseded");
});

test("the ask repeated after the end is carried by the later call and stays", async t => {
  const f = await fixture(t, action, ws(pull()), { closedFlags: false });
  const merged = ws(pull(12, "MERGED"));
  assert.equal((await f.observe(merged)).brief?.state, "superseded");
  await f.turn("t2");
  const e = await f.observe(merged);
  assert.deepEqual([e.brief?.turnId, e.brief?.state], ["t2", "open"]);
  assert.ok(e.needs?.reasons.some(r => r.reason === "finished"));
});

test("the call time survives a reload; an ask saved without one stays open", async t => {
  for (const withoutCallTime of [false, true]) {
    const f = await fixture(t, action, ws(pull()), { closedFlags: false });
    await f.reload({ withoutCallTime });
    const e = await f.observe(ws(pull(12, "MERGED")));
    assert.equal(e.brief?.state, withoutCallTime ? "open" : "superseded");
    assert.equal(!!e.needs, withoutCallTime);
  }
});

test("unlinked asks, decisions and tracked questions stay open", async t => {
  const cases: [NeedsYouCall, string[]?][] = [
    [{ ask: "Review the proposal", kind: "review" }],
    [{ ask: "Backport the patch?", kind: "decision", links: action.links }],
    [action, ["Q1"]],
  ];
  for (const [call, questionIds] of cases) {
    const f = await fixture(t, call, ws(pull()), { questionIds });
    const e = await f.observe(ws(pull(12, "MERGED")));
    assert.equal(e.brief?.state, "open", call.ask);
    assert.ok(e.needs?.reasons.some(r => r.reason === "finished"), call.ask);
  }
  assert.deepEqual(violations(ws(pull(12, "MERGED")), clock).filter(v => v.id === "pr-linked-asks-expire"), []);
});
