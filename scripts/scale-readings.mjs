#!/usr/bin/env node
// CI's test:scale readings (idle-budget-follows-main): each verify job's `scale-diag` line, read back from GitHub
// Actions logs with the gh CLI. Plain node and gh, no npm install, so CI's scale-drift job runs it on a bare checkout.
//
//   node scripts/scale-readings.mjs --drift
//     main's latest DRIFT_WINDOW readings, pooled and per known runner image (idleDriftVerdicts), each printed with its
//     image; exits 1 when main drifted.
//   node scripts/scale-readings.mjs --since 2026-11-30T05:38:00Z [--branch main|all] [--limit 200] [--write]
//     every reading since then, with its commit, and the median and standard deviation a budget would take; --write
//     puts the idle medians, in CI's order, each with its runner image, in tests/fixtures/ci-idle-rss.txt (then set
//     CI_IDLE_P50_MB/CI_IDLE_UPPER_SD_MB/CI_IDLE_IMAGE_GAP_MB/CI_IDLE_MIX_WINDOW_SD_MB and CI_IDLE_IMAGES; it prints each).
//
// Re-deriving (scripts/scale-budget.mjs): from readings at main's current level only (start --since after the step),
// at least MIN_READINGS of them. Main's own runs count; so do PR runs (--branch all: every branch but probe/*, whose
// runs are deliberate regressions). Every attempt of a run is read (runAttempts): a re-run hides the attempt it replaced.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { CI_IDLE_P50_MB, CI_IDLE_UPPER_SD_MB, CI_IDLE_MIX_WINDOW_SD_MB, CI_IDLE_IMAGES, robustSdMb, upperSpreadMb, DRIFT_WINDOW, MIN_READINGS, idleDriftVerdicts, isProbeBranch, medianSpreadMb, peakDriftVerdict, median, runAttempts, scaleDiagReadings } from "./scale-budget.mjs";

const exec = promisify(execFile);
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const DRIFT = process.argv.includes("--drift");
const branch = arg("branch", "main");
const since = arg("since", null);
// --drift reads enough runs for each known image to fill its own window (idle-is-judged-per-runner-image).
const limit = Number(arg("limit", DRIFT ? String(DRIFT_WINDOW * 4) : "200"));

const gh = async (...args) => (await exec("gh", args, { maxBuffer: 256 * 1024 * 1024 })).stdout;
// --from <file.jsonl>: recorded readings ({ at, sha, idleMb, peakMb } a line) instead of GitHub's, for tests.
const from = arg("from", null);
const repo = from ? null : process.env.GITHUB_REPOSITORY || JSON.parse(await gh("repo", "view", "--json", "nameWithOwner")).nameWithOwner;

/** The CI workflow's runs on the branch (or every branch but probes, --branch all), newest first (push runs for main: what main itself read). */
async function runs() {
  const out = []; let page = 1;
  while (out.length < limit) {
    const query = `repos/${repo}/actions/workflows/ci.yml/runs?${branch === "all" ? "" : `branch=${encodeURIComponent(branch)}&`}per_page=100&page=${page}${branch === "main" ? "&event=push" : ""}${since ? `&created=${encodeURIComponent(`>=${since}`)}` : ""}`;
    const got = JSON.parse(await gh("api", query)).workflow_runs ?? [];
    out.push(...got.filter(r => r.status === "completed" && !isProbeBranch(r.head_branch)));
    if (got.length < 100) break; page++;
  }
  return out.slice(0, limit);
}

/** One run's readings: each attempt's verify job's scale-diag lines (none for an attempt whose verify never got that far). */
async function readings(run) {
  const out = [];
  for (const attempt of runAttempts(run)) {
    const jobs = JSON.parse(await gh("api", `repos/${repo}/actions/runs/${run.id}/attempts/${attempt}/jobs`)).jobs ?? [];
    const verify = jobs.find(j => j.name === "verify");
    if (!verify) continue;
    const log = await gh("api", "--allow-escape-sequences", `repos/${repo}/actions/jobs/${verify.id}/logs`).catch(() => "");
    out.push(...scaleDiagReadings(log).map(r => ({ ...r, at: verify.started_at ?? run.created_at, sha: run.head_sha.slice(0, 8), run: run.id, attempt })));
  }
  return out;
}

const all = [];
if (from) all.push(...(await readFile(from, "utf8")).split("\n").filter(Boolean).map(l => JSON.parse(l)));
else for (const run of await runs()) all.push(...await readings(run));
all.sort((a, b) => a.at.localeCompare(b.at));
const idle = all.map(r => r.idleMb);

if (DRIFT) {
  const verdicts = idleDriftVerdicts(all);
  // Every reading a verdict judged, oldest first, each with its runner image, so a red verdict names what it read.
  const judged = new Set(); const byImage = new Map();
  all.slice(-DRIFT_WINDOW).forEach(r => judged.add(r));
  for (const image of Object.keys(CI_IDLE_IMAGES)) all.filter(r => r.image === image).slice(-DRIFT_WINDOW).forEach(r => judged.add(r));
  for (const r of all.filter(r => judged.has(r))) console.log(`${r.at} ${r.sha} idle ${r.idleMb} MB [${r.image ?? "image unknown"}]${r.cpu ? ` (${r.cpu})` : ""}`);
  for (const r of all.slice(-DRIFT_WINDOW)) if (r.image && !CI_IDLE_IMAGES[r.image]) byImage.set(r.image, (byImage.get(r.image) ?? 0) + 1);
  for (const [image, n] of byImage) console.log(`runner image ${image}: ${n} of the last ${DRIFT_WINDOW}; fewer than MIN_READINGS (${MIN_READINGS}) in the budget's fixture, so it is judged only in the pooled window`);
  for (const v of verdicts) {
    const what = v.image ? `on runner image ${v.image}` : "pooled (every runner image)";
    console.log(`main's last ${v.readings} test:scale idle medians ${what}: median ${v.medianMb} MB, budget median ${v.p50Mb} (${v.shiftMb >= 0 ? "+" : ""}${v.shiftMb}, limit ±${v.limitMb})`);
    if (!v.over) continue;
    const way = v.shiftMb > 0 ? "up" : "down";
    console.error(`::error::main's test:scale idle level ${what} moved ${way} ${Math.abs(v.shiftMb)} MB from the budget's median (idle-budget-follows-main, idle-is-judged-per-runner-image). The step is in the readings above. Find what ${v.shiftMb > 0 ? "grew and fix it" : "shrank"}, or, when it is an intended cost or the runners moved, re-derive: node scripts/scale-readings.mjs --since <after the step> --branch all --write, then CI_IDLE_P50_MB/CI_IDLE_UPPER_SD_MB/CI_IDLE_IMAGE_GAP_MB/CI_IDLE_MIX_WINDOW_SD_MB and CI_IDLE_IMAGES in scripts/scale-budget.mjs.`);
    process.exitCode = 1;
  }
  // peak-follows-main: the judged peak's level, the same way (main stepped 328 → 333 on 2026-12-06 unnoticed).
  const p = peakDriftVerdict(all.map(r => r.peakMb).filter(x => typeof x === "number"));
  console.log(`main's last ${p.readings} judged peaks: median ${p.medianMb} MB, CI_PEAK_P50_MB ${p.p50Mb} (${p.shiftMb >= 0 ? "+" : ""}${p.shiftMb}, limit ±${p.limitMb})`);
  if (p.over) {
    console.error(`::error::main's test:scale judged peak moved ${p.shiftMb > 0 ? "up" : "down"} ${Math.abs(p.shiftMb)} MB from the budget's median (peak-follows-main). Find what ${p.shiftMb > 0 ? "grew and fix it" : "shrank"}, or, when it is an intended cost, re-derive CI_PEAK_P50_MB and its fixtures (tests/fixtures/ci-judged-peak.txt, ci-peak-rss.txt) in scripts/scale-budget.mjs.`);
    process.exitCode = 1;
  }
} else {
  for (const r of all) console.log(`${r.at} ${r.sha} idle ${r.idleMb} MB peak ${r.peakMb ?? "-"} MB [${r.image ?? "image unknown"}]${r.cpu ? ` (${r.cpu})` : ""}`);
  const mean = idle.reduce((n, x) => n + x, 0) / (idle.length || 1);
  const sd = Math.sqrt(idle.reduce((n, x) => n + (x - mean) ** 2, 0) / (idle.length || 1));
  console.log(`${idle.length} readings: median ${median(idle)} MB, SD ${sd.toFixed(2)}, spread above the median ${upperSpreadMb(idle).toFixed(2)}, robust SD ${robustSdMb(idle).toFixed(2)}, a ${DRIFT_WINDOW}-reading median's spread ${medianSpreadMb(idle, DRIFT_WINDOW).toFixed(2)} (now CI_IDLE_P50_MB ${CI_IDLE_P50_MB}, CI_IDLE_UPPER_SD_MB ${CI_IDLE_UPPER_SD_MB}, CI_IDLE_MIX_WINDOW_SD_MB ${CI_IDLE_MIX_WINDOW_SD_MB})`);
  // Per runner image (idle-is-judged-per-runner-image): an image with at least MIN_READINGS gets its own entry in CI_IDLE_IMAGES.
  const images = [...new Set(all.map(r => r.image))];
  for (const image of images) {
    const xs = all.filter(r => r.image === image).map(r => r.idleMb);
    console.log(`  runner image ${image ?? "unknown"}: ${xs.length} readings, median ${median(xs)} MB, robust SD ${robustSdMb(xs).toFixed(2)}${xs.length < MIN_READINGS ? " (fewer than MIN_READINGS: pooled only)" : ""}${CI_IDLE_IMAGES[image] ? ` (now ${JSON.stringify(CI_IDLE_IMAGES[image])})` : ""}`);
  }
  if (idle.length < MIN_READINGS) console.error(`fewer than MIN_READINGS (${MIN_READINGS}): not enough to derive a budget from`);
  if (process.argv.includes("--write")) {
    if (idle.length < MIN_READINGS) process.exitCode = 1;
    else { await writeFile("tests/fixtures/ci-idle-rss.txt", all.map(r => `${r.idleMb} ${r.image ?? "-"}`).join("\n") + "\n"); console.log("wrote tests/fixtures/ci-idle-rss.txt"); }
  }
}
