import test from "node:test";
import assert from "node:assert/strict";
import {
  CALLBACK_PATH, CONNECTORS_URL, checkCallback, connectCommand, connectInputSchema, countRead, explainLines, inviteShown, loginLink, scanCard, setupCard, signInButtons,
  SETUP_TOOLS, setupToolName, testLine, type ScanView,
} from "../shared/source-setup";
import { foldTurn } from "../shared/turn";
import type { BriefSource } from "../shared/brief-sources";

// Setup by conversation (docs/morning-brief.md#setup-by-conversation). Every server name, URL, port and count below is
// invented.

test("connect: the exact `claude mcp add` argv, user scope by default; an http server needs https (localhost may be http)", () => {
  const plan = connectCommand(connectInputSchema.parse({ name: "acme-cal", url: "https://cal.example.com/mcp" }));
  assert.ok(plan.ok);
  assert.deepEqual(plan.argv, ["mcp", "add", "--transport", "http", "--scope", "user", "acme-cal", "https://cal.example.com/mcp"]);
  assert.equal(plan.command, "claude mcp add --transport http --scope user acme-cal https://cal.example.com/mcp");
  assert.match(plan.scope, /every project/i);
  const local = connectCommand(connectInputSchema.parse({ name: "acme-local", url: "http://127.0.0.1:7801/mcp", transport: "sse", scope: "local" }));
  assert.ok(local.ok);
  assert.deepEqual(local.argv, ["mcp", "add", "--transport", "sse", "--scope", "local", "acme-local", "http://127.0.0.1:7801/mcp"]);
  const stdio = connectCommand(connectInputSchema.parse({ name: "acme-docs", command: "npx", args: ["-y", "@acme/docs-mcp"] }));
  assert.ok(stdio.ok);
  assert.deepEqual(stdio.argv, ["mcp", "add", "--scope", "user", "acme-docs", "--", "npx", "-y", "@acme/docs-mcp"]);
  // Refusals: plain http to another host, a name with spaces or a leading dash, neither url nor command, both.
  for (const bad of [{ name: "acme-cal", url: "http://cal.example.com/mcp" }, { name: "acme cal", url: "https://cal.example.com/mcp" }, { name: "-x", url: "https://cal.example.com/mcp" },
    { name: "acme-cal" }, { name: "acme-cal", url: "https://cal.example.com/mcp", command: "npx" }, { name: "acme-cal", url: "file:///etc/passwd" }]) {
    const parsed = connectInputSchema.safeParse(bad);
    assert.ok(!parsed.success || !connectCommand(parsed.data).ok, JSON.stringify(bad));
  }
  // An argument that would read as an option of `claude mcp add` itself never comes before the `--`.
  const sneaky = connectCommand(connectInputSchema.parse({ name: "acme-docs", command: "--scope", args: [] }));
  assert.ok(!sneaky.ok);
});

test("sign-in: the link comes from the login's own output, and its redirect port is the only one a paste may use", () => {
  const out = "Open this URL to authorize:\nhttps://auth.example.com/authorize?client_id=x&redirect_uri=http%3A%2F%2Flocalhost%3A41873%2Fcallback&state=s1\nPaste the URL you were redirected to:";
  const link = loginLink(out);
  assert.equal(link?.url.startsWith("https://auth.example.com/authorize"), true);
  assert.equal(link?.port, 41873);
  assert.equal(link?.path, CALLBACK_PATH);
  assert.equal(loginLink("nothing here"), null);
  // A link with no localhost redirect takes no paste.
  assert.equal(loginLink("https://auth.example.com/authorize?x=1")?.port, null);
});

test("sign-in callback (invariant 341): only http://localhost or 127.0.0.1 on that port, path /callback, once", () => {
  const expected = { port: 41873, path: CALLBACK_PATH };
  const ok = "http://localhost:41873/callback?code=abc&state=s1";
  assert.deepEqual(checkCallback(ok, expected, new Set()), { ok: true, url: ok });
  assert.ok(checkCallback("http://127.0.0.1:41873/callback?code=abc", expected, new Set()).ok);
  const refused = (pasted: string, used = new Set<string>()) => { const r = checkCallback(pasted, expected, used); assert.ok(!r.ok, pasted); return (r as { error: string }).error; };
  assert.match(refused("http://evil.example.com:41873/callback?code=abc"), /localhost/);
  assert.match(refused("http://localhost:41874/callback?code=abc"), /port/);
  assert.match(refused("http://localhost/callback?code=abc"), /port/);
  assert.match(refused("https://localhost:41873/callback?code=abc"), /http:/);
  assert.match(refused("http://localhost:41873/other?code=abc"), /callback/);
  assert.match(refused("http://user:pw@localhost:41873/callback?code=abc"), /localhost/);
  assert.match(refused("http://localhost:41873/callback"), /code/);
  assert.match(refused("http://localhost.example.com:41873/callback?code=abc"), /localhost/);
  assert.match(refused("http://[::1]:41873/callback?code=abc"), /localhost/);
  assert.match(refused("not a url"), /address/);
  // Reused: the same address a second time is refused, whatever happened the first time.
  assert.match(refused(ok, new Set([ok])), /already used/);
});

test("the sign-in card shows only the button that applies: Finish once a paste is there, else I signed in; a connector has no paste", () => {
  assert.deepEqual(signInButtons({ paste: true }, ""), ["signed-in"]);
  assert.deepEqual(signInButtons({ paste: true }, "  "), ["signed-in"]);
  assert.deepEqual(signInButtons({ paste: true }, "http://localhost:41873/callback?code=x"), ["finish"]);
  assert.deepEqual(signInButtons({ paste: false }, "anything"), ["signed-in"]);
  assert.equal(CONNECTORS_URL, "https://claude.ai/settings/connectors");
});

test("a test read is a count, never content: issues, meetings, mail, else items", () => {
  assert.deepEqual(countRead("linear", JSON.stringify({ issues: [{ id: 1 }, { id: 2 }, { id: 3 }] })), { count: 3, noun: "issues" });
  assert.deepEqual(countRead("calendar", JSON.stringify({ events: [{ summary: "Standup", start: { dateTime: "2026-03-04T09:00:00Z" } }] })), { count: 1, noun: "meetings" });
  assert.deepEqual(countRead("chat", JSON.stringify({ messages: [{ text: "a" }, { text: "b" }] })), { count: 2, noun: "messages" });
  assert.deepEqual(countRead(null, "not json"), { count: null, noun: "items" });
  assert.equal(testLine({ ok: true, count: 23, noun: "issues" }), "Read 23 issues");
  assert.equal(testLine({ ok: true, count: 1, noun: "issues" }), "Read 1 issue");
  assert.equal(testLine({ ok: true, count: null, noun: "items" }), "Read it");
  assert.equal(testLine({ ok: false, signIn: true }), "Sign in first");
  assert.equal(testLine({ ok: false, error: "The tool failed." }), "Couldn't read it: The tool failed.");
});

const src = (o: Partial<BriefSource> & Pick<BriefSource, "id" | "label">): BriefSource => ({ kind: "recipe", recipe: null, server: o.id.slice(4), via: "claude", adds: "", cost: null, on: false, canToggle: true,
  health: "off", detail: null, command: null, readAt: null, readTools: 0, ...o });

test("What I found: each server with how it's reached and its health in plain words; GitHub is already on; no concept names", () => {
  const view: ScanView = {
    sources: [
      src({ id: "mcp:claude.ai Ovenbird Tracker", label: "Linear", recipe: "linear", via: "claude", health: "off" }),
      src({ id: "mcp:claude.ai Ovenbird Chat", label: "claude.ai Ovenbird Chat", kind: "skipped", via: "claude", health: "sign-in" }),
      src({ id: "mcp:acme-cal", label: "acme-cal", kind: "skipped", via: "codex", health: "off", detail: "Reads need Claude Code or mcpproxy." }),
      src({ id: "gh", label: "GitHub", kind: "builtin", server: null, via: null, on: true, health: "ok" }),
      src({ id: "paseo", label: "Paseo", kind: "builtin", server: null, via: null, on: true, health: "ok", canToggle: false }),
    ],
    connectors: new Set(["claude.ai Ovenbird Tracker", "claude.ai Ovenbird Chat"]),
    tested: { "claude.ai Ovenbird Tracker": { at: "2026-03-04T09:00:00Z", line: "Read 23 issues", ok: true } },
  };
  const card = scanCard(view);
  assert.deepEqual(card.found.map(r => [r.label, r.via, r.state, r.tone]), [
    ["Ovenbird Tracker", "claude.ai connector", "Connected", "ok"],
    ["Ovenbird Chat", "claude.ai connector", "Needs sign-in", "warn"],
    ["acme-cal", "Codex", "Reads need Claude Code", "off"],
  ]);
  assert.equal(card.found[0].tested, "Read 23 issues");
  assert.equal(card.github, "Already on: merges and reviews asked of you");
  const words = JSON.stringify([card, explainLines()]);
  assert.doesNotMatch(words, /Compass|mcpproxy|Morning brief/);
  assert.ok(explainLines().some(l => /Linear/.test(l.kind) && /Open a workspace/.test(l.gives)));
});

test("the invite: only with Follow-up data, no source ever on, never removed, and not on a host whose sources are on by default", () => {
  const base = { hasData: true, anyOn: false, everOn: false, removedAt: null, defaultsOn: false, setupOn: true };
  assert.equal(inviteShown(base), true);
  assert.equal(inviteShown({ ...base, hasData: false }), false);
  assert.equal(inviteShown({ ...base, anyOn: true }), false);
  assert.equal(inviteShown({ ...base, everOn: true }), false);
  assert.equal(inviteShown({ ...base, removedAt: "2026-03-04T09:00:00Z" }), false);
  assert.equal(inviteShown({ ...base, defaultsOn: true }), false);
  assert.equal(inviteShown({ ...base, setupOn: false }), false);
});

test("setup tool calls render as cards in the Assistant's chat, never as raw tool steps", () => {
  assert.deepEqual([...SETUP_TOOLS], ["sources_scan", "source_test", "source_connect", "source_sign_in", "set_compass"]);
  const scan = { explain: explainLines(), found: [{ server: "acme-cal", label: "acme-cal", via: "Claude Code", state: "Connected", tone: "ok", tested: null }], github: "Already on: merges and reviews asked of you" };
  const items = [
    { type: "user_message", text: "Set up my sources" },
    { type: "tool_call", name: "mcp__paseo__follow_sources_scan", status: "completed", detail: { input: {}, output: JSON.stringify(scan) } },
    { type: "tool_call", name: "mcp__paseo__follow_source_test", status: "completed", detail: { input: { server: "acme-cal" }, output: JSON.stringify({ server: "acme-cal", label: "acme-cal", ok: true, count: 3, noun: "meetings", line: "Read 3 meetings" }) } },
    { type: "assistant_message", text: "Calendar reads fine." },
  ];
  const turn = foldTurn(items, false, { full: true });
  const kinds = turn.rows.map(r => r.kind);
  assert.deepEqual(kinds, ["you", "setup", "setup", "reply"]);
  const cards = turn.rows.filter(r => r.kind === "setup").map(r => (r as { card: { kind: string } }).card.kind);
  assert.deepEqual(cards, ["found", "test"]);
  // A running or failed call stays a step (nothing to draw yet), and an output that isn't the card's shape too.
  assert.equal(setupCard("source_test", { status: "running" }), null);
  assert.equal(setupCard("source_test", { status: "completed", output: "not json" }), null);
  // The connect dry run is the planned-change card, with the exact command and its plan.
  const plan = setupCard("source_connect", { status: "completed", input: { name: "acme-cal", url: "https://cal.example.com/mcp" },
    output: JSON.stringify({ dryRun: true, planId: "p1", tool: "source_connect", change: { name: "acme-cal", url: "https://cal.example.com/mcp" }, before: { command: "claude mcp add --transport http --scope user acme-cal https://cal.example.com/mcp", scope: "Your user settings: every project", name: "acme-cal" } }) });
  assert.equal(plan?.kind, "connect");
  assert.equal((plan as { command?: string }).command, "claude mcp add --transport http --scope user acme-cal https://cal.example.com/mcp");
});

test("setup's Turn on is set_compass's dry run of switches only: a Ready card; any other Compass change stays a step", () => {
  const dry = (change: unknown) => ({ status: "completed", output: JSON.stringify({ dryRun: true, planId: "p2", tool: "set_compass", change }) });
  const ready = setupCard("set_compass", dry({ inputs: { on: { "mcp:acme-issues": true, "mcp:acme-cal": true, "mcp:acme-wiki": false } } }));
  assert.equal(ready?.kind, "ready");
  assert.deepEqual((ready as { rows: unknown[] }).rows, [
    { id: "mcp:acme-issues", label: "acme-issues", on: true },
    { id: "mcp:acme-cal", label: "acme-cal", on: true },
    { id: "mcp:acme-wiki", label: "acme-wiki", on: false },
  ]);
  // A source edit, a plan change or a confirmed run is no Turn on card.
  assert.equal(setupCard("set_compass", dry({ source: { label: "Planning" } })), null);
  assert.equal(setupCard("set_compass", dry({ inputs: { on: { gh: true } }, plan: { mode: "off" } })), null);
  assert.equal(setupCard("set_compass", { status: "completed", output: JSON.stringify({ done: true }) }), null);
  assert.equal(setupToolName("mcp__paseo__follow_set_compass"), "set_compass");
});
