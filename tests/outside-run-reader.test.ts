import test from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync, readdirSync } from "node:fs";
import { OutsideRuns } from "../server/outside-runs";
import { findRoot, progressFolder, progressState } from "../server/outside-runs/progress";
import { outsideRunSchema } from "../shared/outside-run";

// The outside-run reader against real files (docs/outside-runs.md): it reads Progress's folder and never writes it
// (an-outside-run-is-read-only), and a format it doesn't know turns it off and says so
// (an-outside-run-turns-off-when-unknown). Fictional data only.
const WS = "wks_aaaaaaaaaaaaaaaa";
const line = (type: string, fields: Record<string, unknown> = {}, v = 1) => JSON.stringify({ v, ts: new Date().toISOString(), by: "agent-main", type, ...fields }) + "\n";

async function setup(t: { after(fn: () => unknown): void }) {
  const home = await mkdtemp(join(tmpdir(), "outside-reader-")); t.after(() => rm(home, { recursive: true, force: true }));
  const repo = join(home, "work/acme-app"); await mkdir(join(repo, ".git"), { recursive: true }); await mkdir(join(repo, "src"));
  const folder = progressFolder(findRoot(join(repo, "src")), home); await mkdir(folder, { recursive: true });
  const file = join(folder, "progress.jsonl");
  await writeFile(file, line("run.start", { title: "Checkout coupons" }) + line("ticket.add", { id: "T01", title: "Ticket 01: Coupon field", estimateMin: 30, status: "working" })
    + line("question.ask", { id: "Q1", title: "Coupon stacking", question: "Can two coupons stack?", options: [{ letter: "A", label: "No" }, { letter: "B", label: "Yes" }], mode: "stop" }));
  return { home, repo, folder, file };
}
/** Every file under Progress's state folder with its bytes and mtime: what a read must leave exactly as it was. */
async function snapshot(dir: string): Promise<string> {
  const out: string[] = [];
  const walk = async (d: string) => { for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) { const p = join(d, e.name); if (e.isDirectory()) { out.push(`${p}/`); await walk(p); } else out.push(`${p} ${(await stat(p)).mtimeMs} ${await readFile(p, "utf8")}`); } };
  await walk(dir);
  return out.join("\n");
}

test("an-outside-run-is-read-only: reading the run and answers.json leaves Progress's folder exactly as it was", async t => {
  const s = await setup(t);
  await writeFile(join(progressState(s.home), "answers.json"), JSON.stringify([{ root: s.repo, workspaceId: WS, questionId: "Q1", askedAt: "x", answer: { choice: "A" }, state: "queued" }]));
  await writeFile(join(progressState(s.home), "settings.json"), JSON.stringify({ questionMode: "stop" }));
  const before = await snapshot(progressState(s.home));
  const runs = new OutsideRuns(s.home);
  const run = await runs.read({ id: WS }, [join(s.repo, "src")]);
  assert.equal(run?.title, "Checkout coupons");
  assert.deepEqual(run?.asks.map(a => a.id), ["Q1"]);
  await appendFile(s.file, line("ticket.update", { id: "T01", status: "done" }));
  const moved = await snapshot(progressState(s.home));
  assert.equal((await runs.read({ id: WS }, [join(s.repo, "src")]))?.done, 1, "read again only because the file moved");
  await runs.status();
  assert.equal(await snapshot(progressState(s.home)), moved, "nothing written, renamed, created or touched");
  assert.notEqual(before, moved);
});

test("an-outside-run-is-read-only: no Follow-up source writes under Progress's folder", () => {
  // The only module that knows Progress's folder is the reader; it imports no write call.
  const dir = join(import.meta.dirname, "../server/outside-runs");
  for (const name of readdirSync(dir)) {
    const text = readFileSync(join(dir, name), "utf8");
    assert.doesNotMatch(text, /\b(writeFile|appendFile|rename|unlink|rm|mkdir|truncate|copyFile|createWriteStream|open\(|utimes|chmod)\b\s*\(/, `${name} calls a write`);
  }
  const knowers = ["server", "shared"].flatMap(d => readdirSync(join(import.meta.dirname, "..", d), { recursive: true }).map(String).filter(f => /\.(ts|mjs)$/.test(f)).map(f => join(d, f)))
    .filter(f => /["'`]paseo-progress["'`]/.test(readFileSync(join(import.meta.dirname, "..", f), "utf8")) && !/(-source\.ts|agent-text\.mjs|agent-hook\.mjs)$/.test(f));
  assert.deepEqual(knowers, ["server/outside-runs/progress.ts"], "only the reader names Progress's folder");
});

test("an-outside-run-turns-off-when-unknown: a run file of an unknown version or type stops the reader and says so", async t => {
  for (const bad of [line("run.start", { title: "Next" }, 2), line("run.teleport", { to: "mars" })]) {
    const s = await setup(t);
    const runs = new OutsideRuns(s.home);
    assert.ok(await runs.read({ id: WS }, [s.repo]), "known format: read");
    await appendFile(s.file, bad);
    assert.equal(await runs.read({ id: WS }, [s.repo]), null, "unknown: nothing shown");
    const status = await runs.status();
    assert.ok(status.unknownFormat, "Settings → Agents says why");
    assert.equal(await runs.read({ id: WS }, [s.repo]), null, "and it stays off");
  }
});

test("an answers.json of an unknown shape turns off only Answered in Progress", async t => {
  const s = await setup(t);
  await writeFile(join(progressState(s.home), "answers.json"), JSON.stringify({ answers: "a new shape" }));
  const runs = new OutsideRuns(s.home);
  const run = await runs.read({ id: WS }, [s.repo]);
  assert.deepEqual(run?.asks.map(a => [a.id, a.answeredThere]), [["Q1", null]], "the run still shows; no answer is claimed");
  const status = await runs.status();
  assert.deepEqual([status.answersUnknown, status.unknownFormat], [true, null]);
});

test("the switch off reads nothing", async t => {
  const s = await setup(t);
  const runs = new OutsideRuns(s.home); runs.enabled = false;
  assert.equal(await runs.read({ id: WS }, [s.repo]), null);
  assert.equal((await runs.status()).seen, false);
});

test("a run of any size fits the schema: long texts clipped, lists trimmed, unanswerable ids left out", async t => {
  const s = await setup(t);
  const long = "x".repeat(9000);
  let lines = line("run.start", { title: long });
  for (let i = 1; i <= 60; i++) lines += line("stuck.set", { id: `S${i}`, reason: long, ticket: long });
  for (let i = 1; i <= 40; i++) lines += line("question.ask", { id: `Q${i}`, title: long, question: long, options: [{ letter: "A", label: long, consequence: long }, { letter: "A", label: "dup" }], recommend: long, big: long, background: long });
  lines += line("question.ask", { id: "decide-coupons", title: "No plain id", question: "?" });
  for (let i = 1; i <= 30; i++) lines += line("deliverable.add", { id: `D${i}`, title: long, path: long, kind: "report" });
  await writeFile(s.file, lines);
  const run = await new OutsideRuns(s.home).read({ id: WS }, [s.repo]);
  assert.ok(run);
  assert.ok(outsideRunSchema.safeParse(run).success, JSON.stringify(outsideRunSchema.safeParse(run).error?.issues?.slice(0, 2)));
  assert.equal(run.asks.length, 26);
  assert.ok(run.asks.every(a => /^Q\d+$/.test(a.id) && a.options.length === 1 && a.title.endsWith("…")));
  assert.deepEqual([run.stuck.length, run.outputs.length], [50, 20]);
});

test("before a run starts, the reader knows where its file would be and says when that changes (scopes.json's runFile)", async t => {
  const s = await setup(t);
  await rm(s.file);
  const runs = new OutsideRuns(s.home); let changed = 0; runs.onFileChanged = () => { changed++; };
  assert.equal(await runs.read({ id: WS }, [join(s.repo, "src")]), null, "no run yet");
  assert.equal(runs.file(WS), s.file, "where the run would be");
  assert.equal(changed, 1, "the path appeared: scopes.json is rewritten");
  await runs.read({ id: WS }, [join(s.repo, "src")]);
  assert.equal(changed, 1, "the same path: no rewrite");
  runs.enabled = false; await runs.read({ id: WS }, [s.repo]);
  assert.deepEqual([runs.file(WS), changed], [null, 2], "the switch off: the path goes");
  assert.deepEqual(await readdir(s.folder), [], "nothing written in Progress's folder");
});

test("no Progress, no cost: a host without Progress's state folder names no run file and reads nothing", async t => {
  const home = await mkdtemp(join(tmpdir(), "outside-reader-none-")); t.after(() => rm(home, { recursive: true, force: true }));
  const repo = join(home, "work/acme-app"); await mkdir(join(repo, ".git"), { recursive: true });
  const runs = new OutsideRuns(home); let changed = 0; runs.onFileChanged = () => { changed++; };
  assert.equal(await runs.read({ id: WS }, [repo]), null);
  assert.deepEqual([runs.file(WS), changed, (await runs.status()).seen], [null, 0, false], "no runFile for scopes.json, so the hook takes no tree print");
  await assert.rejects(stat(progressState(home)), "and nothing created");
});

test("a-rewritten-run-file-reads-whole: Progress 1.19 replacing its run file (a compacted report) reads from the start", async t => {
  // Progress 1.19's compactRepeated: a newer ticker or progress report replaces the earlier line, and the file is
  // renamed into place whole, often longer than before. Read as an append from the old offset, that is half a line.
  const s = await setup(t);
  const runs = new OutsideRuns(s.home);
  const head = await readFile(s.file, "utf8");
  await appendFile(s.file, line("ticker.set", { text: "Wiring the field" }));
  assert.equal((await runs.read({ id: WS }, [join(s.repo, "src")]))?.now, "Wiring the field");
  const temp = join(s.folder, "progress.jsonl.tmp");
  await writeFile(temp, head + line("ticker.set", { text: "Wiring the coupon field into the checkout total" }));
  await rename(temp, s.file);
  assert.equal((await runs.read({ id: WS }, [join(s.repo, "src")]))?.now, "Wiring the coupon field into the checkout total", "a renamed file is a new file");
  // The same kind of rewrite in place (same file, longer, earlier bytes changed) is caught by the bytes before the offset.
  await writeFile(s.file, head + line("ticker.set", { text: "Totals: coupon applied before tax, rounding checked" }));
  assert.equal((await runs.read({ id: WS }, [join(s.repo, "src")]))?.now, "Totals: coupon applied before tax, rounding checked", "a file rewritten in place reads again");
  // A plain append still reads only what was added.
  await appendFile(s.file, line("ticker.clear"));
  assert.equal((await runs.read({ id: WS }, [join(s.repo, "src")]))?.now, "Ticket 01: Coupon field");
});
