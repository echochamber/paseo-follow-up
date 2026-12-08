// The day's message as a job (invariant 318, the-day-never-wakes-the-overseer) and its chat card (invariant 316):
// built once a workday and on a rate-limited Regenerate, never an Overseer turn; the card only while the Overseer is
// loaded. Every string and number here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { tempDir, testStore } from "./support/store-temp-dir";
import { DailyMessageStore, DailyMessages, DayTimeline, type ChatRead, type MessageGround } from "../server/daily-message";
import { REGENERATE_MIN_MS, type DailyMessage, type DayCard } from "../shared/daily-message";
import { defaultWorkdays, type Clock } from "../shared/linear-queue";

// Tuesday 2026-03-03.
const TUE_0700 = Date.parse("2026-03-03T07:00:00Z");
const CLOCK: Clock = { timeZone: "UTC", workdays: defaultWorkdays("UTC") };
const ground = (): MessageGround => ({ linear: [], merged: [], reviews: [], cleared: { line: null, titles: [] }, needs: [], nobody: [], meetings: null, sources: [], readAt: null });

async function setup(t: test.TestContext, o: { chat?: ChatRead; pick?: () => Promise<{ asks: { id: string; title: string; quote: string }[] }> } = {}) {
  const dir = await tempDir(t, "daily-message-");
  const time = { now: TUE_0700 };
  const store = testStore(DailyMessageStore, dir);
  const calls = { chat: 0, pick: 0, newDay: [] as DailyMessage[] };
  const svc = new DailyMessages({
    store, clock: async () => CLOCK, sweepAt: async () => "07:30", ground: async () => ground(),
    chat: async () => { calls.chat++; return o.chat ?? null; },
    pick: async () => { calls.pick++; return o.pick ? o.pick() : { asks: [] }; },
    onNewDay: m => calls.newDay.push(m), now: () => time.now,
  });
  return { svc, store, time, calls };
}
const settle = async (svc: DailyMessages) => { for (let i = 0; i < 50 && svc.isRunning(); i++) await new Promise(r => setTimeout(r, 5)); };

test("the-day-never-wakes-the-overseer: once a workday after the read's time; zero sources build with no model call", async t => {
  const h = await setup(t);
  assert.equal(await h.svc.tick(), null, "before 07:30 nothing runs");
  h.time.now += 45 * 60_000;
  const m = await h.svc.tick();
  assert.ok(m);
  assert.equal(m!.title, "Tue, Mar 3 · Nothing new since yesterday");
  assert.equal(m!.actions, null, "no chat read: no Action items section");
  assert.equal(h.calls.pick, 0, "zero sources: no model call");
  assert.equal(h.calls.newDay.length, 1);
  assert.equal(await h.svc.tick(), null, "once a workday");
  // Saturday: nothing.
  h.time.now = Date.parse("2026-03-07T09:00:00Z");
  assert.equal(await h.svc.tick(), null);
});

test("the asks: one fast-model call only when the chat read found messages, checked verbatim", async t => {
  const chat: ChatRead = { label: "Slack", candidates: [{ id: "c1", where: "DM", who: "Dana", text: "can you look at the export bug before Thu?", at: null, url: null }] };
  const h = await setup(t, { chat, pick: async () => ({ asks: [{ id: "c1", title: "Look at the export bug", quote: "look at the export bug" }, { id: "c1", title: "made up", quote: "not in it" }] }) });
  h.time.now += 45 * 60_000;
  const m = await h.svc.tick();
  assert.equal(h.calls.pick, 1);
  assert.equal(m!.actions!.length, 1);
  assert.equal(m!.title, "Tue, Mar 3 · An ask from Slack");
  assert.deepEqual(m!.sources, ["Slack"]);
  // An empty chat read: no model call, an empty section.
  const h2 = await setup(t, { chat: { label: "Slack", candidates: [] } });
  h2.time.now += 45 * 60_000;
  const m2 = await h2.svc.tick();
  assert.equal(h2.calls.pick, 0);
  assert.deepEqual(m2!.actions, []);
});

test("regenerate answers at once, at most once per 5 minutes, and a same-day regenerate posts no second card", async t => {
  const h = await setup(t);
  h.time.now += 45 * 60_000;
  await h.svc.tick();
  const r = await h.svc.regenerate("developer");
  assert.equal(r.state, "started");
  assert.equal((await h.svc.regenerate("agent")).state, "running");
  await settle(h.svc);
  assert.equal((await h.svc.regenerate("agent")).state, "recent");
  h.time.now += REGENERATE_MIN_MS;
  assert.equal((await h.svc.regenerate("agent")).state, "started");
  await settle(h.svc);
  assert.equal(h.calls.newDay.length, 1, "a regenerate of the same day is not a new day");
  assert.equal((await h.store.read()).message!.trigger, "agent");
});

test("seen is host-scoped: one mark for every device", async t => {
  const h = await setup(t);
  h.time.now += 45 * 60_000;
  await h.svc.tick();
  assert.equal((await h.store.read()).seenAt, null);
  h.time.now += 60_000;
  await h.svc.seen();
  assert.equal((await h.store.read()).seenAt, new Date(h.time.now).toISOString());
});

test("the-day-is-one-message: the chat card goes only while the Overseer is loaded, never resumes it, and drops with its day", async t => {
  const appended: DayCard[] = [];
  const state = { status: "closed", day: "2026-03-03", overseer: "ov1" as string | null, loads: 0 };
  const tl = new DayTimeline({
    overseer: async () => state.overseer,
    loaded: async () => { state.loads++; return { status: state.status, activeTurn: null }; },
    append: async (_id, card) => { appended.push(card); },
    today: async () => state.day,
  });
  const m = { day: "2026-03-03", title: "Tue, Mar 3 · 2 asks from Slack", since: [], tasks: [], actions: [], readAt: null } as unknown as DailyMessage;
  await tl.sink(m, "UTC");
  assert.equal(appended.length, 0, "not loaded: kept, not appended, nothing resumed");
  state.status = "idle";
  await tl.changed();
  assert.equal(appended.length, 1);
  assert.equal(appended[0].title, m.title);
  await tl.sink(m, "UTC");
  await tl.changed();
  assert.equal(appended.length, 1, "one card a day");
  // A card that waited past its day is dropped.
  const next = { ...m, day: "2026-03-04" } as DailyMessage;
  state.status = "closed";
  await tl.sink(next, "UTC");
  state.day = "2026-03-05"; state.status = "idle";
  await tl.changed();
  assert.equal(appended.length, 1);
  // Not started: no card.
  state.overseer = null; state.day = "2026-03-05";
  await tl.sink({ ...m, day: "2026-03-05" } as DailyMessage, "UTC");
  assert.equal(appended.length, 1);
});
