import test from "node:test";
import assert from "node:assert/strict";
import { flagHeadline, flagAt } from "../shared/headline";
import { age, newEntry, reduce, type InboxRow } from "../shared/inbox";

/**
 * A word's age is its event's (invariant 337, `a-word-s-age-is-its-event-s`). The chat's card under a finished turn read "Finished · now" while the status pill below
 * it read "Finished 5m": the pill took its age from when the row was first flagged (`needs.since`, kept across
 * re-flags), its word from the newest finish, and the card from that finish's brief. One time, the reason the word
 * names (`flagAt`), now dates the pill, so the card and the pill can't disagree. Invented data only.
 */
const T0 = Date.parse("2026-11-20T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

test("a finish flagged again reads its own age, the same as its card's", () => {
  let e = reduce(newEntry("a-orchard"), { type: "turn_end", outcome: "completed", detail: "Synced the frost thresholds." } as never, iso(T0 - 5 * 60_000));
  e = reduce(e, { type: "turn_end", outcome: "completed", detail: "Rebasing acme/orchard#7311 onto main." } as never, iso(T0));
  assert.ok(e.needs && e.needs.since < e.needs.reasons[0]!.at, "the row's first flag is older than its newest finish");
  const brief = { state: "open", kind: "unknown", source: "none", ask: "x", at: iso(T0) };
  const row = { ...e, brief } as unknown as InboxRow;
  const h = flagHeadline(row, T0)!;
  assert.equal(flagAt(row), iso(T0));
  assert.equal(h.label, `Finished ${age(brief.at, T0)}`, "the pill's age is the card's");
});

test("with several reasons, the age is the one the word names", () => {
  const row = { agentId: "a1", snooze: null, brief: null, needs: { since: iso(T0 - 60 * 60_000), reasons: [
    { reason: "finished", at: iso(T0 - 60 * 60_000), detail: "Done earlier.", dedupeKey: "finished" },
    { reason: "permission", at: iso(T0 - 2 * 60_000), detail: "Run pnpm test", dedupeKey: "perm:1" },
  ] } } as unknown as InboxRow;
  const h = flagHeadline(row, T0)!;
  assert.equal(h.key, "permission");
  assert.equal(h.label.endsWith(age(iso(T0 - 2 * 60_000), T0)), true, h.label);
});
