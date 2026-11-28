import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shipped } from "./shipped";

// A shipped agent hook with an outside run (docs/outside-runs.md): a git checkout, Progress's run file outside it and
// scopes.json naming it. Used by tests/outside-run-hook.test.ts and tests/tool-budget.test.ts. Fictional data only.
export const WS = "wks_aaaaaaaaaaaaaaaa";
export const line = (type: string, fields: Record<string, unknown> = {}) => JSON.stringify({ v: 1, ts: new Date().toISOString(), by: "a1", type, ...fields }) + "\n";

export async function fixture(t: { after(fn: () => unknown): void }, provider = "claude", extraEnv: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), "outside-hook-")); t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "plugin-data/follow-up"); await mkdir(join(directory, "hook-state"), { recursive: true });
  await writeFile(join(directory, "agent-hook.mjs"), shipped("agent-hook.mjs"));
  await writeFile(join(directory, "hooks-enabled.json"), JSON.stringify({ expiresAt: Date.now() + 600_000, clientEntry: "/fixture/client.js" }));
  await writeFile(join(directory, "brief.json"), JSON.stringify({ enable_inbox: true, enable_brief_nudge: true, pending: [] }));
  await writeFile(join(directory, "background-agents.json"), JSON.stringify({ agents: [] }));
  // The workspace's checkout and Progress's run file outside it.
  const repo = join(root, "repo"); await mkdir(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "Dev", GIT_AUTHOR_EMAIL: "dev@example.com", GIT_COMMITTER_NAME: "Dev", GIT_COMMITTER_EMAIL: "dev@example.com" } });
  git("init", "-q"); await writeFile(join(repo, "app.txt"), "one\n"); git("add", "."); git("commit", "-qm", "init");
  await writeFile(join(repo, "wip.txt"), "draft\n"); // an already-changed file: the status alone wouldn't see it change again
  const file = join(root, "state/paseo-progress/repo-00000000/progress.jsonl"); await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, line("run.start", { title: "Checkout coupons" }) + line("ticket.add", { id: "T01", title: "Ticket 01: Coupon field", estimateMin: 30, status: "working" }));
  // runFile: where the run file is or would be (server/scopes.ts), written whether or not a run exists yet.
  const scopes = (run: object | null, runFile: string | null = file) => writeFile(join(directory, "scopes.json"), JSON.stringify({ agents: { a1: { role: "main", workspaceId: WS, ...(runFile ? { runFile } : {}), ...(run ? { run } : {}) } } }));
  const env = { FOLLOW_UP_TOOLS: "native", FOLLOW_UP_ROOT: "1", FOLLOW_UP_BRIEF: provider, FOLLOW_UP_PROVIDER: provider, FOLLOW_UP_SYSTEM_PROMPT: "workspace,checks,needsYou,action,wait", FOLLOW_UP_WAIT: "" };
  const blank = Object.fromEntries(["HOOK_IMPORT", "RECOVERY", "OVERSEER", "BACKGROUND_WORK"].map(k => [`FOLLOW_UP_${k}`, ""]));
  const fire = (event: object) => new Promise<string>((ok, bad) => {
    const child = spawn(process.execPath, [join(directory, "agent-hook.mjs")], { env: { ...process.env, ...blank, ...env, ...extraEnv, PASEO_AGENT_ID: "a1", FOLLOW_UP_DATA_DIR: directory }, stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; child.stdout.on("data", c => out += c); child.once("error", bad);
    child.once("exit", () => { const o = out.trim(); if (!o) return ok(""); const j = JSON.parse(o); ok(j.reason ?? j.hookSpecificOutput?.additionalContext ?? ""); });
    child.stdin.end(JSON.stringify({ session_id: "s1", cwd: repo, ...event }));
  });
  return { root, directory, repo, file, scopes, fire };
}
export const open = (patch: object = {}) => ({ plugin: "Progress", open: true, asks: [], sameIds: [], ...patch });
