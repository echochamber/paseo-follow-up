import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { briefLine, FALLBACK_ASK, NO_ASK_LINE, OFFLINE_FINISH } from "../shared/brief";
import { flagHeadline } from "../shared/headline";
import type { InboxRow } from "../shared/inbox";

/**
 * An update says what the agent said. A turn that ended without stating what it needs (brief source "none") showed
 * "No ask stated · finished" on its Updates row: Follow-up's own term, and it hid the one thing the row could say, the
 * agent's last line, which the finish flag already carries. Now the row reads that line, and a turn with no line reads
 * a plain pointer to its last message. The chat's card says it in plain words too. Invented data only.
 */
const NOW = Date.parse("2026-11-20T12:00:00.000Z");
const AT = "2026-11-20T11:58:00.000Z";
const none = { state: "open", kind: "unknown", source: "none", ask: FALLBACK_ASK };
const finished = (detail: string) => ({ agentId: "a-orchard", needs: { reasons: [{ reason: "finished", at: AT, detail, dedupeKey: "finished" }], since: AT }, snooze: null, brief: none }) as unknown as InboxRow;
const INTERNAL = /ask stated|no ask\b|nothing is guessed/i;

test("a finished turn with no stated need reads the agent's last line", () => {
  const h = flagHeadline(finished("Rebasing acme/orchard#7311 onto main."), NOW, [])!;
  assert.equal(h.key, "finished");
  assert.equal(h.line, "Rebasing acme/orchard#7311 onto main.");
  assert.equal(h.agentWords, true, "the agent's own words: the row keeps its PR refs");
});

test("with no last line, it points at the last message in plain words", () => {
  const h = flagHeadline(finished(""), NOW, [])!;
  assert.equal(h.line, NO_ASK_LINE);
  assert.equal(briefLine(none as never), NO_ASK_LINE, "the inbox's reason line says the same");
});

test("a turn that finished while Follow-up was offline never reads Follow-up's note as the agent's words", () => {
  const h = flagHeadline(finished(OFFLINE_FINISH), NOW, [])!;
  assert.equal(h.line, NO_ASK_LINE, "Follow-up's own note is not the agent's last line");
  assert.equal(h.agentWords, undefined);
  assert.match(readFileSync(join("server", "inbox.ts"), "utf8"), /\bOFFLINE_FINISH\b/, "the server writes the same shared text");
});

test("no surface's wording uses Follow-up's own term for a turn that stated nothing", () => {
  for (const s of [NO_ASK_LINE, FALLBACK_ASK]) assert.doesNotMatch(s, INTERNAL, s);
  for (const dir of ["shared", "client", "server"]) {
    for (const f of readdirSync(dir).filter(f => /\.(tsx?|mjs)$/.test(f))) {
      const code = readFileSync(join(dir, f), "utf8").split("\n").filter(l => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");
      assert.doesNotMatch(code.replace(/why: ".*"/g, ""), /["'`]No ask stated/, `${dir}/${f} still says "No ask stated"`);
    }
  }
});
