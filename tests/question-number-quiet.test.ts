// Invariant 274, a-question-number-stays-quiet. 2026-12-05, the developer, about a Needs you heading that read
// "Q232 · Make Needs you the one inbox for your other plugins?" in bold: the number is nice for reference, but it isn't
// the most important thing. Root cause: about a dozen surfaces each built the title as `${q.id} · ${q.title}`. One piece
// now draws a question's title (QuestionTitle, client/question-title.tsx): the title leads, the number follows it small
// and muted, in the same line box, so a clamp drops the number first and a screen reader hears it after the title.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { register } from "node:module";
import { createElement as ce } from "react";
import { needsYou } from "../shared/attention";
import { questionSchema, type Question } from "../shared/questions";
import { activityFields, questionFields } from "../shared/section-search";
import { activity } from "../shared/activity";
import { filterItems } from "../shared/search";
import { INVARIANTS } from "../shared/status-invariants";
import { leadsWithQuestionNumber, questionRefForAgent, questionSpoken } from "../shared/question-title";
import { clock, workspace } from "./fixtures";

const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));
register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: (Node | string)[] };
type Rendered = { toJSON(): Node | null; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { QuestionTitle } = await import("../client/question-title");
const colors = new Proxy({}, { get: (_t, k) => k === "foregroundMuted" ? "#777777" : "#111111" }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const question = (patch: Partial<Question> = {}): Question => questionSchema.parse({
  id: "Q47", title: "Keep the old export button for a release?", question: "The new export flow ships today. Keep the old button one more release?",
  askedBy: "main-agent", askedAt: new Date(clock).toISOString(), mode: "stop", options: [{ letter: "A", label: "Keep it" }, { letter: "B", label: "Remove it" }], ...patch,
});

/** Every `${x.id} · ${x.title}`-shaped title (also ": " and the questionId spelling) in client and shared code. */
const BUILT = /\$\{[\w.?!]*\.(?:id|questionId)\}\s*[·:]\s*\$\{[\w.?!]*\.title\}/;
/** Where the shape is allowed, and why. */
const ALLOWED: Record<string, string> = {
  "shared/question-title.ts": "questionRefForAgent: the one builder of the agent-facing \"Q12 · title\"",
  "shared/model.ts": "summary().reason: a status diagnostic, never drawn",
};

test("no client or shared file builds \"Q12 · title\" for people to read", () => {
  const files = ["client", "shared"].flatMap(dir => readdirSync(dir, { recursive: true }).map(String).filter(f => /\.(tsx?|mjs)$/.test(f)).map(f => join(dir, f)));
  const found = files.filter(f => !ALLOWED[f]).flatMap(f => readFileSync(f, "utf8").split("\n").flatMap((line, i) => BUILT.test(line) ? [`${f}:${i + 1}`] : []));
  assert.deepEqual(found, [], "draw the title with QuestionTitle (client/question-title.tsx); text for an agent uses questionRefForAgent");
  for (const f of Object.keys(ALLOWED)) assert.ok(readdirSync(f.split("/")[0]!).includes(f.split("/")[1]!), `${f} is still there`);
});

test("Needs you titles a question by its title alone; the number rides on questionId", () => {
  const w = workspace({ questions: [question(), question({ id: "Q48", title: "Q3 numbers in the report?", mode: "work-around" })] });
  const items = needsYou(w, clock).filter(i => i.kind === "question");
  assert.deepEqual(items.map(i => i.kind === "question" ? [i.questionId, i.title] : []), [["Q47", "Keep the old export button for a release?"], ["Q48", "Q3 numbers in the report?"]]);
  const inv = INVARIANTS.find(i => i.id === "a-question-number-stays-quiet")!;
  assert.equal(inv.check(workspace({ questions: [question()] }), clock), null);
});

test("search still finds a question by its number, and highlights it in the number", () => {
  const q = question();
  const hits = filterItems([q], questionFields, "q47")!;
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0]!.hit.ranges[0], [], "nothing in the title matched");
  assert.deepEqual(hits[0]!.hit.ranges[1], [[0, 3]], "the number did");
  assert.equal(filterItems([q], questionFields, "export")!.length, 1);
});

test("the Activity timeline reads a question's title, its number beside it, and search finds the number", () => {
  const rows = activity(workspace({ questions: [question()] })).filter(r => r.key === "asked:Q47");
  assert.deepEqual(rows.map(r => [r.text, r.number]), [["Keep the old export button for a release?", "Q47"]]);
  const hits = filterItems(rows, activityFields, "q47")!;
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0]!.hit.ranges[2], [[0, 3]], "the number is the field after the detail");
});

test("spoken and agent forms: title then number for people, number first only for agents", () => {
  assert.equal(questionSpoken(question()), "Keep the old export button for a release?, Q47");
  assert.equal(questionRefForAgent(question()), "Q47 · Keep the old export button for a release?");
  assert.ok(leadsWithQuestionNumber("Q47 · Keep it?") && leadsWithQuestionNumber("Q47: Keep it?") && !leadsWithQuestionNumber("Keep Q47?"));
});

const texts = (n: Node | string | null, style: object[] = []): { text: string; style: Record<string, unknown> }[] => {
  if (n === null) return [];
  if (typeof n === "string") return [{ text: n, style: Object.assign({}, ...style.flat(9).filter(Boolean)) }];
  return n.children?.flatMap(c => texts(c, [...style, n.props.style ?? {}])) ?? [];
};

test("QuestionTitle: the title first in the surface's style, then the number small, muted and regular, in one clamped line box", async () => {
  let r!: Rendered;
  await act(() => { r = create(createElement(QuestionTitle, { question: question(), colors, numberOfLines: 1, style: { fontWeight: "600", fontSize: 14, color: "#111111" }, accessibilityRole: "header" })); });
  const root = r.toJSON()!;
  assert.equal(root.props.numberOfLines, 1, "one Text carries the clamp, so the trailing number is what an ellipsis cuts first");
  const runs = texts(root).filter(x => x.text.trim());
  assert.deepEqual(runs.map(x => x.text), ["Keep the old export button for a release?", "Q47"]);
  assert.ok(texts(root).some(x => x.text === "\u00a0"), "a no-break space before the number: it never wraps alone under a title that fills its line");
  assert.equal(runs[0]!.style.fontWeight, "600");
  assert.equal(runs[1]!.style.color, "#777777");
  assert.equal(runs[1]!.style.fontWeight, "400");
  assert.equal(runs[1]!.style.fontSize, 12);
  await act(() => r.unmount());
});
