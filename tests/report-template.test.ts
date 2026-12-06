import test from "node:test";
import assert from "node:assert/strict";
import { FIELD_HELP, RECOMMENDED, plainTitle, renderBody, renderDiagnostics } from "../server/report-issue/render";
import { manualIssueLink } from "../server/report-issue";

/**
 * The issue template, checked against the issues people actually opened in the public plugin repositories (2026-12-05,
 * 24 issues across 6 repositories; patterns only, nothing quoted):
 * - GitHub drops the labels a reporter without push access sends: none of the template-made issues kept its kind label,
 *   so the body itself has to say whether it's a bug, an idea or feedback;
 * - half of all issues name a cause or a suggested fix, and 7 a workaround; the template had no place for either, so
 *   agents folded them into one long findings paragraph;
 * - a diagnostics row that says only "unknown" told the maintainer nothing (the link-made issue had nothing else);
 * - the link's title was the first typed line as is, markdown and all.
 */
test("the opening line says what kind of report it is, since GitHub drops the reporter's labels", () => {
  const plugin = { plugin: "Follow-up", diagnostics: "" };
  assert.match(renderBody("bug", { what_happened: "x" }, plugin), /^> Bug report filed by an agent for a Follow-up user/);
  assert.match(renderBody("feature", { problem: "x" }, plugin), /^> Feature request filed by an agent/);
  assert.match(renderBody("feedback", { feedback: "x" }, plugin), /^> Feedback filed by an agent/);
  assert.match(renderBody("bug", { what_happened: "x" }, { ...plugin, comment: true }), /^> More detail from another Follow-up user/, "a comment keeps its own line");
});

test("a bug has a place for a workaround, and the agent's findings end with the suggested fix", () => {
  assert.ok(RECOMMENDED.bug.includes("workaround"));
  assert.match(FIELD_HELP.findings, /suggested fix/);
  assert.match(FIELD_HELP.actual, /don't repeat/i);
  const body = renderBody("bug", { what_happened: "Send did nothing.", steps: ["Open", "Send"], expected: "Sent.", actual: "Nothing.", workaround: "Reload the plugin.", findings: "The queue drops it." }, { plugin: "Follow-up", diagnostics: "" });
  const order = ["### What happened", "### Steps to reproduce", "### Expected", "### Actual", "### Workaround", "### What the agent checked"].map(h => body.indexOf(h));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), `sections in order: ${order}`);
  assert.ok(!renderBody("bug", { what_happened: "x" }, { plugin: "Follow-up", diagnostics: "" }).includes("Workaround"), "an empty workaround adds no heading");
});

test("diagnostics rows that say nothing are left out, and a section with nothing left goes too", () => {
  const block = renderDiagnostics("bug", { sections: [
    { title: "Versions and install", level: "versions", rows: [["Follow-up", "2.7.0"], ["Paseo", "unknown"], ["Last update", ""]] },
    { title: "Environment", level: "environment", rows: [["Codex", "unknown"]] },
  ] }, { plugin: "Follow-up" });
  assert.match(block, /\| Follow-up \| 2\.7\.0 \|/);
  assert.ok(!block.includes("Paseo") && !block.includes("Last update"), "unknown and empty rows are dropped");
  assert.ok(!block.includes("Environment"), "a section of unknowns is dropped");
  assert.equal(renderDiagnostics("bug", { sections: [{ title: "Versions and install", level: "versions", rows: [["Follow-up", "unknown"]] }] }, { plugin: "Follow-up" }), "", "nothing to say: no block");
  // "not installed" and "daemon unknown" still say something about the row's own subject.
  assert.match(renderDiagnostics("bug", { sections: [{ title: "Environment", level: "environment", rows: [["Codex", "not installed"]] }] }, { plugin: "Follow-up" }), /not installed/);
});

test("a title is plain text: no markdown emphasis, heading marks or a trailing ellipsis from a cut", () => {
  assert.equal(plainTitle("**Answers stay queued forever**"), "Answers stay queued forever");
  assert.equal(plainTitle("### Sheet grows past the window…"), "Sheet grows past the window");
  assert.equal(plainTitle("`gt` sign-in check fails"), "gt sign-in check fails");
  assert.equal(plainTitle("  Plain one  "), "Plain one");
});

test("the sheet's Open on GitHub link titles the issue in plain text", async () => {
  const link = await manualIssueLink({ name: "Follow-up", repo: "tomgrin10/paseo-follow-up", diagnostics: async () => ({ sections: [] }) }, "bug", "**Send stays queued** after a reload\nmore words");
  assert.equal(new URL(link.url).searchParams.get("title"), "Send stays queued after a reload");
});
