import test from "node:test";
import assert from "node:assert/strict";
import { needsYou } from "../shared/attention";
import { batchSchema } from "../shared/model";
import { workspaceHeadline } from "../shared/headline";
import { needsCount, needsEntries, needLook, sectionSummary } from "../shared/view-r";
import { workspaceNow } from "../shared/now";
import { needsYouBlock } from "../shared/needs-block";
import { rowMenu } from "../shared/row-menu";
import { clock, pr, snapshot, workspace } from "./fixtures";

// Invariant 291 (a-done-check-is-never-a-send). A finished workspace with its main agent closed showed "Send 1 task ·
// auto" in the new view's Needs you, and its reader said "Auto-send is on: it goes when the main agent is idle." with no
// task and no button: the Done check rode the `send` kind with a flag some surfaces forgot to read. The Done check is
// its own kind now, so no surface can word or count it as a send, and a row that waits on a closed agent says so.

const at = (ms: number) => new Date(clock - ms).toISOString();
const doneCheck = batchSchema.parse({ id: "done-check", tasks: [{ key: "completion", kind: "completion", target: "workspace", title: "Verify the workspace is finished and declare Done", fingerprint: "f" }],
  state: "pending", createdAt: at(3_600_000), sentAt: null, settledAt: null, messageId: "done-check-message", attempts: 0, result: "", recipientAgentId: null });
const repairs = batchSchema.parse({ id: "repairs", tasks: [{ key: "checks:example/app#7", kind: "checks", target: "example/app#7", title: "Fix the failing lint check on example/app#7", fingerprint: "c7" }],
  state: "pending", createdAt: at(600_000), sentAt: null, settledAt: null, messageId: "repairs-message", attempts: 0, result: "", recipientAgentId: null });
const merged = pr({ key: "example/app#3", number: 3, snapshot: snapshot({ state: "MERGED", title: "Add the order export" }) });
/** Every PR merged, Auto-send on, the main agent closed an hour ago: the workspace Tom saw. */
const finished = () => workspace({ enable_auto_sends: true, prs: [merged], batches: [doneCheck], mainClosedSince: at(3_600_000) });

test("291: a finished workspace's Done check is Ready to finish on every surface, never a send", async () => {
  const w = finished();
  const items = needsYou(w, clock);
  assert.equal(items.filter(i => i.kind === "send").length, 0, "no Send item for the Done check");
  const finish = items.find(i => i.kind === "finish");
  assert.ok(finish, "the Done check waits on you as Ready to finish");
  assert.match(finish!.title, /^Ready to finish/);
  // The new view's index row and reader (client/view-r.tsx reads needWords).
  const { needWords } = await import("../shared/view-r");
  const words = needWords(finish!, w);
  assert.doesNotMatch(words.title, /^Send/, "the row never says Send N tasks");
  assert.equal(words.meta, null, "no 'auto' beside a row that waits on you");
  assert.match(words.line ?? "", /closed/, "the reader says the main agent is closed");
  assert.match(words.line ?? "", /Ask to finish opens it again/, "and what the developer's button does");
  // Home, the pill, the sidebar and Catch up headline it as Ready to finish.
  assert.equal(workspaceHeadline(items)!.key, "finish");
  assert.equal(needLook({ kind: "item", item: finish! }).key, "finish");
  // One count everywhere: the view's header and the panel's block.
  const extra = { permissions: 0, brief: null, questions: w.questions };
  assert.equal(needsEntries(items, extra).length, 1);
  assert.equal(needsCount(items, extra), needsYouBlock(items, null, w.questions).count);
  // The row menu offers Ask to finish, never "Send 1 task".
  const s = { key: `ws:${w.id}`, workspaceId: w.id, title: w.title } as never;
  const menu = rowMenu({ s, flagged: false, snoozedUntil: null, w, needs: items, branch: null }).flatMap(g => g.items);
  assert.ok(!menu.some(m => /^Send /.test(m.label)), "no Send item in the row menu");
  assert.ok(menu.some(m => m.label === "Ask to finish"), "Ask to finish is one click away");
});

test("291: a send that waits on a closed main agent says so and what Send does, never 'goes when the main agent is idle'", async () => {
  const { needWords } = await import("../shared/view-r");
  const w = workspace({ enable_auto_sends: true, sendWait: "stale", prs: [pr({ key: "example/app#7", number: 7 })], batches: [repairs], mainClosedSince: at(3_600_000) });
  const send = needsYou(w, clock).find(i => i.kind === "send");
  assert.ok(send, "the repair waits for the developer's Send");
  const words = needWords(send!, w);
  assert.equal(words.title, "Send 1 repair · #7");
  assert.equal(words.meta, null);
  assert.doesNotMatch(words.line ?? "", /goes when the main agent is idle/);
  assert.match(words.line ?? "", /closed\. Send opens it again/);
  // An open main agent: the reader line is the item's own reason, nothing about a closed agent.
  const open = workspace({ enable_auto_sends: false, prs: [pr({ key: "example/app#7", number: 7 })], batches: [repairs] });
  const line = needWords(needsYou(open, clock).find(i => i.kind === "send")!, open).line ?? "";
  assert.match(line, /auto-send is off here/);
  assert.doesNotMatch(line, /closed/);
});

test("291: the Agents section says the main agent is closed, from the same source as the reader line, never '1 idle'", () => {
  const w = finished();
  // Paseo's row can still read idle for a closed agent: discovery's mainClosedSince wins, as it does for Needs you's line.
  const rows = [{ agentId: "main-agent", title: "Main", status: "idle", turnStartedAt: null, lastActivityAt: at(3_600_000), needs: null, backgroundWork: 0 }] as never[];
  const ctx = { rows, needs: needsYou(w, clock), cards: [], permissions: 0, brief: null };
  const agents = sectionSummary("agents", w, clock, ctx);
  assert.equal(agents.state, "closed");
  assert.equal(workspaceNow(w, rows, clock)[0]!.state.kind, "closed", "the main agent's own row says Closed too");
  // A contributor beside it: say whose agent is closed.
  assert.equal(sectionSummary("agents", { ...w, contributorAgentIds: ["helper"] }, clock, ctx).state, "main agent closed");
  // Open again: idle, and a running main agent is working whatever the record says.
  const open = workspace({ prs: [merged], batches: [doneCheck] });
  assert.equal(sectionSummary("agents", open, clock, { ...ctx, needs: needsYou(open, clock) }).state, "idle");
  const running = [{ ...(rows[0] as object), status: "running" }] as never[];
  assert.equal(sectionSummary("agents", w, clock, { ...ctx, rows: running }).state, "1 working");
  assert.notEqual(workspaceNow(w, running, clock)[0]!.state.kind, "closed");
});
