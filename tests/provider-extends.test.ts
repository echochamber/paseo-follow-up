import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { baseProvider, guardedProvider, hasHooks, learnProviderBases, providerCaps, providerKinds, setProviderKinds } from "../shared/provider-support";
import { AiJobs, defaultRunner } from "../server/ai-jobs";
import { lockedConfig } from "../server/job-agent";
import { TurnEnd } from "../server/turn-end";
import { jobRow } from "../shared/job-rows";
import { ROLE_DEFAULTS, roleSummary, type Catalog } from "../shared/agent-settings";
import { rm } from "./support/store-temp-dir";

/**
 * provider-kind-from-extends (#688): a provider the developer adds in Paseo's config with `"extends": "claude"` is
 * Claude Code under another id. Before, every capability check compared the exact id, so such an agent got the Stop
 * hook's turn-end checks and a second, visible "turn-end check" message, and Compass refused to run on it.
 */
const config = { agents: { providers: {
  "my-claude": { extends: "claude", label: "My Claude" },
  "work-claude": { extends: "my-claude", env: { CLAUDE_CONFIG_DIR: "/home/dev/.claude-work" } },
  "wrapped-claude": { extends: "claude", command: ["/opt/acme/claude-wrap", "--profile", "ci"], env: { ACME_TOKEN_FILE: "/run/acme" } },
  "my-codex": { extends: "codex" },
  "my-oc": { extends: "opencode" },
  "loop-a": { extends: "loop-b" }, "loop-b": { extends: "loop-a" },
  claude: { env: { CLAUDE_CODE_ARTIFACT: "1" } },
} } };
const withKinds = async (env: Record<string, string | undefined>, run: () => Promise<void> | void) => {
  setProviderKinds(providerKinds(config, env));
  try { await run(); } finally { setProviderKinds({}); }
};

test("providerKinds: the extends chain names the built-in provider, the nearest command and the merged env", () => {
  const kinds = providerKinds(config, {});
  assert.deepEqual(kinds["my-claude"], { base: "claude", command: null, env: { CLAUDE_CODE_ARTIFACT: "1" }, ownHome: false });
  assert.equal(kinds["work-claude"].base, "claude", "a chain of custom providers reaches the built-in one");
  assert.equal(kinds["work-claude"].ownHome, true, "its own CLAUDE_CONFIG_DIR: Follow-up's hook isn't in that home");
  assert.equal(providerKinds(config, { CLAUDE_CONFIG_DIR: "/home/dev/.claude-work/" })["work-claude"].ownHome, false, "the worker's own home is the hook's");
  assert.deepEqual(kinds["wrapped-claude"].command, ["/opt/acme/claude-wrap", "--profile", "ci"]);
  assert.equal(kinds["wrapped-claude"].env.ACME_TOKEN_FILE, "/run/acme");
  assert.equal(kinds["my-codex"].base, "codex");
  assert.equal(kinds["loop-a"], undefined, "a cycle isn't a provider kind");
  assert.equal(kinds.claude, undefined, "a built-in provider is itself");
});

test("#688: a provider that extends claude gets Claude Code's hook, turn-end checks, Wait and job guard", async () => {
  await withKinds({}, () => {
    assert.deepEqual(providerCaps("my-claude"), providerCaps("claude"));
    assert.equal(baseProvider("my-claude"), "claude");
    assert.equal(hasHooks("my-claude"), true);
    assert.equal(guardedProvider("my-claude"), true, "Compass and the read-only jobs accept it");
    assert.deepEqual(providerCaps("my-codex"), providerCaps("codex"));
    assert.equal(providerCaps("my-oc").guard, "session");
    assert.deepEqual(lockedConfig("my-oc"), lockedConfig("opencode"), "its job session is locked like OpenCode's");
    // Its own config home has no Follow-up hook: the turn-end event covers it, and it is still Claude Code for jobs.
    assert.deepEqual(providerCaps("work-claude"), { hooks: false, instructions: "system-prompt", turnEnd: "event", wait: "background-bash", guard: "cli" });
    assert.equal(guardedProvider("loop-a"), false);
  });
});

test("#688: no second turn-end message for an agent on a provider that extends claude", async () => {
  const sent: string[] = [];
  const edit = { type: "tool_call", name: "edit", callId: "c1" };
  const turnEnd = new TurnEnd({ input: async () => ({ entry: { role: "main", workspaceId: "w1" }, syncedAt: null, needsYouAt: null, nudge: false, receipt: {} }), saveReceipt: async () => undefined, send: async (_a, _w, text) => { sent.push(text); } });
  await withKinds({}, async () => {
    for (const [id, provider] of [["a1", "claude"], ["a2", "my-claude"]] as const) {
      turnEnd.turnStarted(id, provider);
      assert.equal(await turnEnd.turnEnded({ id, provider, parentAgentId: null }, { kind: "completed" }, "t1", [edit]), null, `${provider}: the Stop hook runs the checks`);
    }
    turnEnd.turnStarted("a3", "work-claude");
    assert.ok(await turnEnd.turnEnded({ id: "a3", provider: "work-claude", parentAgentId: null }, { kind: "completed" }, "t1", [edit]), "a home without the hook still gets its checks, once");
  });
  assert.equal(sent.length, 1);
});

test("#688: a read-only job on a provider that extends claude runs that provider's own command and env, under the guard", async () => {
  const dir = await mkdtemp(join(tmpdir(), "provider-extends-"));
  try {
    const seen = join(dir, "seen.json");
    const command = join(dir, "claude-wrap");
    await writeFile(command, `#!/usr/bin/env node
require("fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ argv: process.argv.slice(2), token: process.env.ACME_TOKEN_FILE ?? null }));
process.stdin.resume(); process.stdin.on("end", () => process.stdout.write(JSON.stringify({ result: JSON.stringify({ title: "ok" }), usage: { input_tokens: 1, output_tokens: 1 } })));
`);
    await chmod(command, 0o755);
    const own = { agents: { providers: { "wrapped-claude": { extends: "claude", command: [command, "--profile", "ci"], env: { ACME_TOKEN_FILE: "/run/acme" } } } } };
    setProviderKinds(providerKinds(own, {}));
    assert.ok(defaultRunner("wrapped-claude"), "a CLI runs it, as for claude");
    const r = await new AiJobs({}).run({ name: "t", prompt: "p", provider: "wrapped-claude", outside: true, schema: z.object({ title: z.string() }) });
    assert.equal(r.ok, true, r.ok ? "" : r.error);
    const ran = JSON.parse(await readFile(seen, "utf8")) as { argv: string[]; token: string | null };
    assert.deepEqual(ran.argv.slice(0, 3), ["--profile", "ci", "-p"], "its command's own arguments come first");
    assert.ok(ran.argv.includes("--settings"), "the job guard rides along");
    assert.equal(ran.argv[ran.argv.indexOf("--model") + 1], "haiku", "Claude's job default model");
    assert.equal(ran.token, "/run/acme", "its env, so its own account");
  } finally { setProviderKinds({}); await rm(dir, { recursive: true, force: true }); }
});

test("#688: Settings' rows read the catalog's base, so Summaries on a provider that extends claude isn't blocked", () => {
  const catalog: Catalog = { providers: [{ id: "my-claude", label: "My Claude", available: true, reason: null, models: [], modes: [], defaultMode: null, base: "claude" }], error: null, fetchedAt: null };
  const about = { ...ROLE_DEFAULTS.about, role: "about" as const, isDefault: false, provider: "my-claude", model: null };
  const row = jobRow({ ...about, summary: roleSummary(about) }, catalog);
  assert.equal(row.notice?.text.includes("read-only") ?? false, false, row.notice?.text);
  learnProviderBases(catalog.providers);
  try { assert.equal(guardedProvider("my-claude"), true); } finally { setProviderKinds({}); }
});
