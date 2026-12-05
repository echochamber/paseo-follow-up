import test from "node:test";
import assert from "node:assert/strict";
import { actionTools, checkArgs, exampleArgs, lookupTools, overseerTools, resolveAction, schemas, teach, tools, validate, type ToolTuple } from "../server/mcp.mjs";
import { TOOL_EXAMPLES } from "../shared/agent-text.mjs";
import { validateNeedsYou } from "../shared/brief";
import { listsTasks } from "../shared/task-dup";

// errors-teach-with-an-example (invariant 256): an invalid-argument error says what was wrong and ends with one valid
// call to copy. After a compaction agents retry from memory (update_obligation without its status, needs_you questions
// with kind=action, an ask over 120 characters); one shared helper (teach) carries the example, never per-tool strings.

const every: ToolTuple[] = [...tools, ...actionTools, ...lookupTools, ...overseerTools];
const refusal = (tool: ToolTuple, input: Record<string, unknown>, action = false) => { try { checkArgs(tool, input, action); } catch (e) { return (e as Error).message; } assert.fail(`${tool[0]} accepted ${JSON.stringify(input)}`); };
const example = (message: string) => { const m = / Example: (?:run_action )?(\S+?) (\{.*\})$/.exec(message); return m ? { name: m[1]!, args: JSON.parse(m[2]!) } : null; };

test("every tool's validation error ends with a valid example call of that tool", () => {
  for (const tool of every) {
    const message = refusal(tool, { not_an_argument: 1 });
    assert.match(message, /^Unknown argument arguments\.not_an_argument\./, `${tool[0]} still says what was wrong`);
    const shown = example(message);
    assert.ok(shown, `${tool[0]}'s error carries an example: ${message}`);
    assert.equal(shown.name, tool[0]);
    assert.doesNotThrow(() => validate(shown.args, schemas([tool])[0]!.inputSchema), `${tool[0]}'s example is a valid call: ${JSON.stringify(shown.args)}`);
    assert.doesNotMatch(message, /Check this tool's input schema with list/, "the example replaces the pointer to list");
  }
});

test("hand-written examples name real tools and pass their own schema", () => {
  for (const [name, args] of Object.entries(TOOL_EXAMPLES)) {
    const tool = every.find(t => t[0] === name);
    assert.ok(tool, `${name} is a tool`);
    assert.doesNotThrow(() => validate(args, schemas([tool])[0]!.inputSchema), name);
  }
  assert.ok(validateNeedsYou(TOOL_EXAMPLES.needs_you as never, k => k), "the needs_you example passes the server's rules too");
});

test("the errors agents hit after a compaction teach the call", () => {
  const tool = (name: string) => every.find(t => t[0] === name)!;
  // update_obligation by id needs no title any more (title-kept-by-id); a missing status is still taught.
  assert.doesNotThrow(() => checkArgs(tool("update_obligation"), { id: "T4", status: "done", evidence: "Ran it." }));
  assert.match(refusal(tool("update_obligation"), { id: "T4", evidence: "Ran it." }), /^arguments\.status is required\. Example: update_obligation \{"id":"T4","status":"done",/);
  assert.match(refusal(tool("needs_you"), { ask: "x".repeat(121), kind: "action" }), /^arguments\.ask: outside the allowed length\. Example: needs_you /);
  assert.match(refusal(tool("register_pr"), { repo: "acme/app", number: "42", stack: "s" }), /^arguments\.number: expected integer\. Example: register_pr \{"repo":"acme\/app","number":42,"stack":"export-fix"\}$/);
  // The server's own rules (needs_you questions only for kind=decision) are taught the same way, by the same helper.
  let server = "";
  try { validateNeedsYou({ ask: "Look at Q2", kind: "action", questions: ["Q2"] }, k => k); } catch (e) { server = teach("needs_you", (e as Error).message); }
  assert.match(server, /^questions are only for kind "decision"\. Example: needs_you \{"ask":/);
  assert.equal(teach("needs_you", server), server, "teaching twice adds nothing");
});

test("an action's error through run_action shows a run_action call", () => {
  const action = actionTools.find(t => t[3].workspaceId && t[4].includes("workspaceId"))!;
  assert.throws(() => resolveAction({ action: action[0], args: { nope: true } }, [...lookupTools, action]), (e: Error) => {
    assert.match(e.message, new RegExp(`^${action[0]}: Unknown argument .* Example: run_action \\{"action":"${action[0]}","args":\\{.*\\}\\} find_action \\{names: \\["${action[0]}"\\]\\} gives its full input\\.$`));
    return true;
  });
  assert.equal(exampleArgs("no_such_tool"), null);
});

test("update_obligation's server refusals are taught too, except those that list the tasks", async () => {
  const { updateObligation } = await import("../server/obligations");
  const { workspace } = await import("./fixtures");
  const w = workspace({ prs: [], obligations: [] });
  const t = updateObligation(w, { title: "Pick the staging window", status: "pending", caller: "main", new: true });
  let message = "";
  try { updateObligation(w, { id: t.id, status: "waiting", question: "Q1", caller: "main" }); } catch (e) { message = (e as Error).message; }
  assert.match(message, /^question goes with status=blocked/);
  // index.server.ts's obligation handler: taught, unless the refusal lists the workspace's tasks (their lines are the fix).
  const handled = (e: unknown) => listsTasks(e) ? (e as Error).message : teach("update_obligation", (e as Error).message);
  assert.match(handled(new Error(message)), / Example: update_obligation \{"id":"T4","status":"done",/);
  const refused = (input: Record<string, unknown>) => { try { updateObligation(w, input as never); } catch (e) { return e; } assert.fail("accepted"); };
  for (const e of [refused({ title: "Pick the staging window please", status: "pending", caller: "other" }), refused({ id: "nope-nope", status: "done", caller: "main" })]) {
    assert.ok(listsTasks(e), (e as Error).message);
    assert.doesNotMatch(handled(e), /Example:/, "a refusal that names the tasks keeps its own lines");
  }
});
