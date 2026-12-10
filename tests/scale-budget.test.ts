import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ACK_READ_MS, idleVerdict, median, PR_READ_MS, SEND_ROUNDS, SEND_SETTLE_MS, settleBoundMs, settleState } from "../scripts/scale-budget.mjs";
import { NO_PROGRESS_CAP, SETTLE_MS } from "../shared/send-decision";
import { POLL_IDLE_MS } from "../shared/poll";

/**
 * scale-budgets-judge-the-typical-cost (2026-11-13): #152 failed CI on "Worker idle RSS peaked at 279 MB, over 240 MB"
 * while four local A/B runs of main and the branch sat at 212–234 idle; main alone swung 17 MB between runs. The idle
 * budget reads the window's median; the peak is reported; only the lifetime cap (VmHWM) is judged on one sample.
 */
const BUDGET = 240;
// 90 s at one sample per 500 ms, like the check's idle window.
const flat = (mb: number, n = 181) => Array.from({ length: n }, () => mb);

/** tests/fixtures/ci-idle-rss.txt: one reading a line, "<idle MB> <runner image>" ("-" when the log had none). */
const idleFixture = (text: string) => text.split("\n").filter(Boolean).map(l => { const [mb, ...image] = l.split(" "); return { idleMb: Number(mb), image: image.join(" ") === "-" ? null : image.join(" ") }; });

test("scale budget: one GC sawtooth spike over the idle budget passes on a median under it", () => {
  const series = flat(216); series[40] = 279; series[41] = 262;
  const v = idleVerdict(series, BUDGET);
  assert.equal(v.peakMb, 279);
  assert.equal(v.medianMb, 216);
  assert.equal(v.over, false);
});

test("scale budget: sustained growth over the idle budget fails", () => {
  // Climbs from 200 to 290 MB across the window: most of it sits over 240.
  const series = Array.from({ length: 181 }, (_, i) => 200 + i / 2);
  const v = idleVerdict(series, BUDGET);
  assert.ok(v.medianMb > BUDGET, `median ${v.medianMb}`);
  assert.equal(v.over, true);
  assert.equal(idleVerdict(flat(246), BUDGET).over, true);
});

test("scale budget: no budget judges nothing; the median of an even count is the middle pair's mean", () => {
  assert.equal(idleVerdict(flat(400), 0).over, false);
  assert.equal(median([1, 4, 2, 3]), 2.5);
  assert.equal(median([]), 0);
});

/** Polls 5 s apart from `fromS` to `toS` (seconds after the worker loaded the seed), open until `quietFromS`. */
const polls = (fromS: number, toS: number, quietFromS = Infinity) =>
  Array.from({ length: Math.floor((toS - fromS) / 5) + 1 }, (_, i) => fromS + i * 5).map(s => ({ atMs: s * 1000, open: s >= quietFromS ? 0 : 2 }));

test("scale settle: the bound is the seed's send schedule plus a margin, from the worker's own constants", () => {
  // The script can't import TypeScript, so it keeps copies; they must match the worker's.
  assert.equal(SEND_SETTLE_MS, SETTLE_MS);
  assert.equal(PR_READ_MS, POLL_IDLE_MS);
  assert.equal(SEND_ROUNDS, NO_PROGRESS_CAP);
  assert.equal(ACK_READ_MS, 2 * POLL_IDLE_MS);
  // 2 rounds × (read 120 s + settle 60 s) + a last read 120 s + margin 60 s.
  assert.equal(settleBoundMs(), 540_000);
});

test("scale settle: a run that settles at 301 s, inside its schedule, passes; one that never settles fails", () => {
  // 2026-11-13's runs: second sends at 141–218 s, the last acknowledged condition read at ~294 s, quiet polls at 296
  // and 301 s. The old literal 300 s bound failed the run whose second quiet poll landed at 301 s.
  const run = polls(56, 400, 296);
  const v = settleState(run, settleBoundMs());
  assert.equal(v.settled, true);
  assert.equal(v.atMs, 301_000);
  assert.equal(settleState(run, 300_000).settled, false, "the old 300 s bound fails this run");
  // A send loop that never settles still fails, at the bound rather than never.
  const never = settleState(polls(55, 700), settleBoundMs());
  assert.deepEqual(never, { settled: false, expired: true });
  // One quiet poll between busy ones isn't settled.
  assert.equal(settleState([{ atMs: 60_000, open: 0 }, { atMs: 65_000, open: 1 }, { atMs: 70_000, open: 0 }], settleBoundMs()).settled, false);
});

test("the busy window is judged on growth: last fifth's median over the first fifth's, one spike decides nothing", async () => {
  const { busyVerdict, BUSY_GROWTH_BUDGET_MB } = await import("../scripts/scale-budget.mjs");
  const flat = Array.from({ length: 360 }, (_, i) => 220 + (i % 7) + (i === 200 ? 80 : 0));
  assert.equal(busyVerdict(flat, BUSY_GROWTH_BUDGET_MB).over, false, "a sawtooth with a spike isn't growth");
  // 2026-11-13, beta.4 on a live-sized load: 259 → 311 MB over the window.
  const climbing = Array.from({ length: 360 }, (_, i) => 259 + Math.round(i * 52 / 360));
  const v = busyVerdict(climbing, BUSY_GROWTH_BUDGET_MB);
  assert.ok(v.over && v.growthMb > BUSY_GROWTH_BUDGET_MB, `a steady climb fails (grew ${v.growthMb} MB)`);
});

test("memory-returns-after-a-burst: the last gap's floor is judged against the run's own settled baseline", async () => {
  const { burstBaselineMb, burstReturnVerdict, BURST_RETURN_BUDGET_MB, BURST_RETURN_GROWTH_MB } = await import("../scripts/scale-budget.mjs");
  // Harness 2026-11-16, live-sized, 3-minute bursts: 2.1.0-beta.2's gaps 320-369 MB over a ~190 MB settled floor.
  const kept = [Array.from({ length: 36 }, (_, i) => 325 + (i % 5)), Array.from({ length: 36 }, (_, i) => 329 + (i % 4))];
  const returned = [Array.from({ length: 36 }, (_, i) => (i < 12 ? 316 : 197) + (i % 3)), Array.from({ length: 36 }, (_, i) => (i < 12 ? 318 : 199) + (i % 3))];
  const v = burstReturnVerdict(kept, { baselineMb: 190 });
  assert.ok(v.over && v.returnMb! > BURST_RETURN_GROWTH_MB, `memory held after the bursts fails (${v.floorMb} MB over a 190 MB baseline)`);
  assert.equal(burstReturnVerdict(returned, { baselineMb: 190 }).over, false, "a gap that settles a minute in passes on its floor");
  assert.equal(burstReturnVerdict([], { baselineMb: 190 }).over, false, "no cycles, no verdict");
  // A constant level the worker holds from its start (--retain-mb) moves the baseline and the gap alike: not a leak.
  assert.equal(burstReturnVerdict(returned.map(g => g.map(x => x + 40)), { baselineMb: 230 }).over, false);
  // A leak (--leak-mb-per-min 8, ~12 minutes from the baseline's settle to the last gap's floor) fails.
  assert.equal(burstReturnVerdict(returned.map(g => g.map(x => x + 96)), { baselineMb: 190 }).over, true);
  // No settle before the bursts: the floor against the old absolute level.
  assert.equal(burstReturnVerdict(kept).over, true); assert.equal(burstReturnVerdict(returned).over, false);
  assert.equal(burstReturnVerdict(returned, BURST_RETURN_BUDGET_MB).over, false, "the old numeric argument still reads as the absolute budget");
  assert.equal(burstBaselineMb([{ s: -321, after: 188 }, { s: -40, after: 192 }, { s: 174, after: 203 }]), 192, "the last settle before the first burst");
  assert.equal(burstBaselineMb([{ s: 174, after: 203 }]), null);
});

// burst-return-is-judged-against-the-run. 2026-11-27: the absolute 260 MB gate failed #360, a client-only PR, at 270 MB
// while the same server code read 219-271 across CI runs. Every scale-live run of 2026-11-23 to 27 (74, every runner
// CPU; tests/fixtures/ci-burst-return.txt: the pre-burst settled baseline, then the last gap's 5 s samples) passes the
// gate, with room, and the same runs shifted by the 2.1.0-beta.2 bug's retention fail.
test("burst-return-is-judged-against-the-run: every recorded CI run passes, and the same runs fail with memory kept", async () => {
  const { burstReturnVerdict, BURST_RETURN_GROWTH_MB } = await import("../scripts/scale-budget.mjs");
  const runs = (await readFile("tests/fixtures/ci-burst-return.txt", "utf8")).split("\n").filter(Boolean).map(l => { const [base, gap] = l.split(" "); return { baselineMb: Number(base), gap: gap!.split(",").map(Number) }; });
  assert.ok(runs.length >= 70, `${runs.length} recorded runs`);
  const verdicts = runs.map(r => burstReturnVerdict([r.gap], { baselineMb: r.baselineMb }));
  const worst = Math.max(...verdicts.map(v => v.returnMb!));
  assert.deepEqual(verdicts.filter(v => v.over).map(v => `${v.floorMb}/${v.baselineMb}`), [], "no recorded run fails");
  assert.ok(BURST_RETURN_GROWTH_MB - worst >= 15, `the worst run (+${worst} MB) is at least 15 MB inside the budget`);
  // The bug's retention (gaps held 130+ MB over the settled floor) fails every one of them.
  assert.ok(runs.every(r => burstReturnVerdict([r.gap.map(x => Math.max(x, r.baselineMb + 130))], { baselineMb: r.baselineMb }).over));
});

/**
 * scale-gate-never-reports-only (2026-11-13): the live-sized busy window (`test:scale:live`) reports its budgets until
 * their derived values land, so the memory fix could merge. The gate in `verify` keeps failing on every budget, and
 * the report-only run still runs in PR CI, so its numbers stay visible.
 */
test("scale gate: test:scale fails on its budgets; test:scale:live reports them and runs in PR CI", async () => {
  const { readFile } = await import("node:fs/promises");
  const pkg = JSON.parse(await readFile("package.json", "utf8")) as { scripts: Record<string, string> };
  const gate = pkg.scripts["test:scale"]!, live = pkg.scripts["test:scale:live"]!;
  assert.ok(pkg.scripts.verify!.includes("npm run test:scale &&"), "verify runs the gate");
  assert.ok(!gate.includes("--budgets-report-only"), "the gate fails on its budgets");
  for (const flag of ["--request-budget 2"]) {
    assert.ok(gate.includes(flag), `test:scale keeps ${flag}`);
    assert.ok(live.includes(flag), `test:scale:live reports ${flag}`);
  }
  assert.ok(gate.includes("--cpu-budget realistic"), "test:scale's CPU budget is the derived REALISTIC_CPU_BUDGET_PCT, not a typed-in number");
  assert.ok(live.includes("--cpu-budget 3"), "test:scale:live reports its CPU against 3 %");
  assert.ok(gate.includes("--rss-budget realistic"), "test:scale's peak budget is the derived REALISTIC_PEAK_BUDGET_MB, not a typed-in number");
  assert.ok(live.includes("--rss-budget 300"), "test:scale:live reports its peak against 300 MB");
  assert.ok(gate.includes("--idle-rss-budget realistic"), "test:scale's idle budget is the derived REALISTIC_IDLE_BUDGET_MB, not a typed-in number");
  assert.ok(live.includes("--live-sized") && live.includes("--busy 180"), "test:scale:live is the live-sized busy window");
  // Its own job (scale-live), so the ~20-minute run goes alongside verify instead of after it.
  const job = (await readFile(".github/workflows/ci.yml", "utf8")).split(/^  scale-live:$/m)[1] ?? "";
  assert.match(job, /^\s+- run: npm run test:scale:live$/m, "ci.yml runs test:scale:live in the scale-live job");
});

/**
 * realistic-idle-budget-matches-ci (2026-11-13): test:scale's idle budget is CI's median plus IDLE_SPREAD_SDS standard
 * deviations of CI's own readings. #174 read 243 over the old 240 on a PR that changed no product code: the budget sat
 * inside the runner's noise. The constants must match the readings they came from (tests/fixtures/ci-idle-rss.txt, in
 * the order CI read them).
 */
test("scale budget: the realistic idle budget is computed from its named terms, which match CI's readings", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  assert.equal(b.REALISTIC_IDLE_BUDGET_MB, b.CI_IDLE_P50_MB + b.IDLE_SPREAD_SDS * b.CI_IDLE_UPPER_SD_MB, "the total is the sum of its terms");
  assert.match(await readFile("scripts/scale-budget.mjs", "utf8"), /REALISTIC_IDLE_BUDGET_MB = CI_IDLE_P50_MB \+ IDLE_SPREAD_SDS \* CI_IDLE_UPPER_SD_MB;/, "computed, not typed in");
  assert.equal(b.idleBudgetMb("realistic"), b.REALISTIC_IDLE_BUDGET_MB);
  const xs = idleFixture(await readFile("tests/fixtures/ci-idle-rss.txt", "utf8")).map(r => r.idleMb);
  assert.ok(xs.length >= b.MIN_READINGS && xs.every(Number.isFinite), `at least ${b.MIN_READINGS} CI readings, numbers only`);
  assert.ok(Math.abs(median(xs) - b.CI_IDLE_P50_MB) <= 1, `CI_IDLE_P50_MB ${b.CI_IDLE_P50_MB} vs the readings' median ${median(xs)}`);
  assert.ok(Math.abs(b.upperSpreadMb(xs) - b.CI_IDLE_UPPER_SD_MB) <= 0.5, `CI_IDLE_UPPER_SD_MB ${b.CI_IDLE_UPPER_SD_MB} vs the readings' ${b.upperSpreadMb(xs).toFixed(2)}`);
  const rate = (readings: number[], step: number) => b.stepFailRate(readings, step, 1, b.REALISTIC_IDLE_BUDGET_MB);
  assert.equal(rate(xs, 0), 0, "every reading it came from passes");
  // scale-retain.cjs's 20 MB (half V8 heap, half native) is the synthetic regression the gate must catch.
  assert.ok(rate(xs, 20) >= 0.75, `a +20 MB step fails most runs: ${rate(xs, 20).toFixed(2)}`);
  // Per runner image (idle-is-judged-per-runner-image), the per-run budget is one number for every image. 2026-12-10:
  // +25 MB fails 89 % of runs on the known image and 88 % on the others, not "nearly every run"; the lower image has
  // ~10 MB more headroom, so +20 fails only 42 % there. Steps that small are the drift check's, per image.
  const fixture = idleFixture(await readFile("tests/fixtures/ci-idle-rss.txt", "utf8"));
  for (const known of [true, false]) {
    const ys = fixture.filter(r => !!(r.image && b.CI_IDLE_IMAGES[r.image]) === known).map(r => r.idleMb);
    assert.equal(rate(ys, 0), 0, "no image's reading fails");
    assert.ok(rate(ys, 25) >= 0.85, `${known ? "the known image" : "the other images"}: a +25 MB step fails ${(rate(ys, 25) * 100).toFixed(0)} % of runs`);
    assert.ok(rate(ys, 30) >= 0.9, `${known ? "the known image" : "the other images"}: +30 MB fails ${(rate(ys, 30) * 100).toFixed(0)} % of runs`);
  }
  for (const [image, c] of Object.entries(b.CI_IDLE_IMAGES)) {
    const ys = fixture.filter(r => r.image === image).map(r => r.idleMb);
    assert.ok(ys.length >= b.MIN_READINGS, `${image}: an image gets its own entry only with at least MIN_READINGS readings (${ys.length})`);
    assert.ok(Math.abs(median(ys) - c.p50Mb) <= 1, `${image}: p50Mb ${c.p50Mb} vs its readings' ${median(ys)}`);
    assert.ok(Math.abs(b.robustSdMb(ys) - c.robustSdMb) <= 0.5, `${image}: robustSdMb ${c.robustSdMb} vs its readings' ${b.robustSdMb(ys).toFixed(2)}`);
  }
  for (const image of new Set(fixture.map(r => r.image)))
    if (image && !b.CI_IDLE_IMAGES[image]) assert.ok(fixture.filter(r => r.image === image).length < b.MIN_READINGS, `${image} has MIN_READINGS readings: give it its own entry`);
});

/**
 * idle-budget-measures-the-side-it-guards (2026-12-10): the idle gate fails only high readings, and a HeapSettler settle
 * in or just before the window only pulls a reading down (40-60 MB). Main's plain SD grew 5.7 to 7.6 from such runs
 * alone while the readings above the median tightened, and the plain-SD rule would have raised the budget 248 to 261,
 * where a +20 MB regression fails 1 run in 10. The budget's spread is the readings' spread above their median, so more
 * settled runs move it only through the median (10 % more: under 1 MB, where the plain rule moves 15), and the drift
 * limit's spread is 1.4826 × MAD, which a tail under ~20 % of the readings doesn't move.
 */
test("scale budget: the low tail barely moves the idle budget or the drift limit; the plain SD would", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  const xs = idleFixture(await readFile("tests/fixtures/ci-idle-rss.txt", "utf8")).map(r => r.idleMb);
  const budget = (r: number[]) => median(r) + b.IDLE_SPREAD_SDS * b.upperSpreadMb(r);
  const plain = (r: number[]) => { const m = r.reduce((n, x) => n + x, 0) / r.length; return median(r) + b.IDLE_SPREAD_SDS * Math.sqrt(r.reduce((n, x) => n + (x - m) ** 2, 0) / r.length); };
  // As many more settled runs, each 40-60 MB under the median. Adding them moves the median down a little, which is all
  // the one-sided budget sees; the plain-SD rule takes the whole tail as noise to absorb.
  const settled = (share: number) => [...xs, ...Array.from({ length: Math.round(xs.length * share) }, (_, i) => median(xs) - 40 - (i % 21))];
  const tenth = settled(0.1);
  assert.ok(budget(tenth) - budget(xs) <= 1, `10 % more settled runs: budget ${budget(xs).toFixed(1)} -> ${budget(tenth).toFixed(1)}`);
  assert.ok(plain(tenth) - plain(xs) >= 10, `the plain-SD rule would loosen it: ${plain(xs).toFixed(1)} -> ${plain(tenth).toFixed(1)}`);
  // The drift limits: a known image's is sized on its robust spread, which 10 % more settled runs move under 1 MB
  // (2026-12-10: 3.7 -> 4.5, its limit 3.6 -> 4.3; fewer readings than the old pooled fixture, so the MAD moves more).
  const fixture = idleFixture(await readFile("tests/fixtures/ci-idle-rss.txt", "utf8"));
  for (const image of Object.keys(b.CI_IDLE_IMAGES)) {
    const ys = fixture.filter(r => r.image === image).map(r => r.idleMb);
    const more = [...ys, ...Array.from({ length: Math.round(ys.length * 0.1) }, (_, i) => median(ys) - 40 - (i % 21))];
    assert.ok(b.robustSdMb(more) - b.robustSdMb(ys) <= 1, `${image}: the drift limit's spread holds: ${b.robustSdMb(ys).toFixed(2)} -> ${b.robustSdMb(more).toFixed(2)}`);
  }
  const quarter = settled(0.25);
  assert.ok(budget(quarter) - budget(xs) <= 5 && plain(quarter) - plain(xs) >= 25, `a quarter: ${(budget(quarter) - budget(xs)).toFixed(1)} vs the plain rule's ${(plain(quarter) - plain(xs)).toFixed(1)}`);
  // The high side still counts: readings spread wider above the median make a wider budget.
  const wider = xs.map(x => x >= median(xs) ? x + (x - median(xs)) : x);
  assert.ok(budget(wider) > budget(xs) + 5, "a wider high side widens the budget");
  assert.equal(b.imageDriftLimitMb(3.7), Math.round(3 * 1.25 * 3.7 / Math.sqrt(b.DRIFT_WINDOW) * 10) / 10, "an image's limit: 3 standard errors of a window's median, from its robust spread");
  assert.equal(b.DRIFT_LIMIT_MB, Math.round((b.CI_IDLE_IMAGE_GAP_MB + b.CI_IDLE_MIX_WINDOW_SD_MB) * 10) / 10, "the pooled limit: the two-image gap plus the mix's window spread");
});

/**
 * idle-budget-follows-main (2026-12-02): the idle budget was derived once (2026-11-25, median 217), then main's level
 * stepped to 222 (2026-11-28, the scale seed's Progress runs) and 230 (2026-11-30, agent cards), each step under the
 * noise of one PR's run, so each passed. Main then sat one standard deviation under the budget and PRs that changed no
 * runtime code failed it by chance (#424 237, #435 238, #462 236). A budget whose median no longer describes main is
 * stale: idleDriftVerdict judges main's latest DRIFT_WINDOW readings (CI's scale-drift job, on every push to main),
 * so a step fails loudly on main the day it lands, where its commits are, and is fixed or re-derived there.
 */
test("scale budget: the idle budget's median must describe main's latest readings", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  const rows = idleFixture(await readFile("tests/fixtures/ci-idle-rss.txt", "utf8")); const now = rows.map(r => r.idleMb);
  // 2026-11-25's fixture: main's 36 readings behind the 217 budget.
  const before = [213, 220, 223, 219, 215, 221, 216, 215, 211, 220, 214, 217, 212, 225, 218, 211, 217, 216, 215, 217, 211, 214, 221, 221, 219, 211, 215, 219, 221, 216, 223, 217, 217, 214, 217, 199];
  const stale = b.idleDriftVerdict(now, { p50Mb: 217 });
  assert.equal(stale.over, true, `main at ${stale.medianMb} against a 217 budget is drift: ${JSON.stringify(stale)}`);
  assert.equal(stale.shiftMb, stale.medianMb - 217);
  assert.equal(b.idleDriftVerdict(before, { p50Mb: 217 }).over, false, "the readings a budget came from never drift from it");
  // Noise never trips it: every run of DRIFT_WINDOW consecutive readings of the fixture, every verdict, today's constants.
  for (let i = 0; i + b.DRIFT_WINDOW <= rows.length; i++)
    for (const v of b.idleDriftVerdicts(rows.slice(0, i + b.DRIFT_WINDOW)))
      assert.equal(v.over, false, `readings ${i}..${i + b.DRIFT_WINDOW}: ${JSON.stringify(v)}`);
  assert.equal(b.idleDriftVerdict(now.slice(0, b.DRIFT_WINDOW - 1).map(x => x + 30)).over, false, "fewer than a window's readings judge nothing");
  assert.ok(b.DRIFT_LIMIT_MB < b.REALISTIC_IDLE_BUDGET_MB - b.CI_IDLE_P50_MB, "drift is caught before main reaches the budget");
});

/**
 * idle-is-judged-per-runner-image (2026-12-10): scale-drift failed at -10 on main with no code step. CI's pool runs two
 * images ~10 MB apart at idle (v24.22.3 on 7.0.0-1020-azure ~236.5, every other image ~228), and main's 15 latest runs
 * drew the lower one often enough to pull the mix's median to 228. Paired probes read every tree alike. A known image
 * (MIN_READINGS in the fixture) is judged against its own level at its own limit; the pooled window, every image
 * together, at a limit sized from the two-image gap. An image with too few readings has no verdict of its own.
 */
test("scale budget: idle drift is judged per runner image, so which image main draws never fails it", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  const rows = idleFixture(await readFile("tests/fixtures/ci-idle-rss.txt", "utf8"));
  const [known] = Object.keys(b.CI_IDLE_IMAGES);
  const knownRows = rows.filter(r => r.image === known); const others = rows.filter(r => r.image !== known);
  const over = (rs: { idleMb: number; image: string | null }[]) => b.idleDriftVerdicts(rs).filter(v => v.over).map(v => v.image ?? "pooled");
  assert.deepEqual(b.runnerImage({ node: "v24.22.3", kernel: "7.0.0-1020-azure" }), "v24.22.3 7.0.0-1020-azure");
  assert.equal(b.runnerImage({ node: "v24.22.3" }), null, "no kernel, no image");
  // A window drawn wholly from the lower images: the mix's median moves, no verdict fires.
  assert.deepEqual(over([...rows, ...others.slice(-b.DRIFT_WINDOW)]), [], "every reading on the lower images");
  assert.deepEqual(over([...rows, ...knownRows.slice(-b.DRIFT_WINDOW)]), [], "every reading on the known image");
  // A new image rolling out starts quiet: its readings count only in the pooled window.
  const third = others.slice(-b.DRIFT_WINDOW).map(r => ({ idleMb: r.idleMb, image: "v26.0.0 8.0.0-1001-azure" }));
  assert.deepEqual(over([...rows, ...third]), [], "a third image with the lower images' level");
  // A step on the known image trips its own verdict at its own limit, which the mix's would hide.
  const step = (rs: typeof rows, mb: number) => rs.map(r => ({ ...r, idleMb: r.idleMb + mb }));
  const limit = b.imageDriftLimitMb(b.CI_IDLE_IMAGES[known].robustSdMb);
  assert.ok(limit < b.DRIFT_LIMIT_MB, `the known image's limit (${limit}) is tighter than the pooled one (${b.DRIFT_LIMIT_MB})`);
  assert.deepEqual(over([...rows, ...step(knownRows.slice(-b.DRIFT_WINDOW), 6)]), [known], "+6 MB on the known image");
  assert.deepEqual(over([...rows, ...step(knownRows.slice(-b.DRIFT_WINDOW), -6)]), [known], "-6 MB on the known image");
  // A step on every image trips the pooled window too.
  assert.ok(over([...rows, ...step(rows.slice(-2 * b.DRIFT_WINDOW), 12)]).includes("pooled"), "+12 MB on every image");
  assert.ok(over([...rows, ...step(rows.slice(-2 * b.DRIFT_WINDOW), -12)]).includes("pooled"), "-12 MB on every image");
});

test("scale budget: CI's scale-diag lines read back as readings, in log order", async () => {
  const b = await import("../scripts/scale-budget.mjs");
  const diag = (idle: number, peak: number) => `2026-12-01T18:51:32.4098836Z scale-diag ${JSON.stringify({ peakMb: 471, coldPeaksMb: [peak], judgedPeakMb: peak, idleMedianMb: idle, runner: { model: "AMD EPYC 7763 64-Core Processor", arenas: 2 } })}`;
  const log = ["2026-12-01T18:44:00.0266148Z ✔ scale budget: something", diag(228, 317), "2026-12-01T18:51:33Z     idleMedianRssMb: 228,", "scale-diag {not json", diag(231, 320)].join("\n");
  assert.deepEqual(b.scaleDiagReadings(log), [{ idleMb: 228, peakMb: 317, cpu: "AMD EPYC 7763 64-Core Processor", image: null }, { idleMb: 231, peakMb: 320, cpu: "AMD EPYC 7763 64-Core Processor", image: null }]);
  const imaged = `scale-diag ${JSON.stringify({ judgedPeakMb: 330, idleMedianMb: 229, runner: { model: "Some CPU", node: "v24.23.0", kernel: "7.0.0-1024-azure" } })}`;
  assert.equal(b.scaleDiagReadings(imaged)[0]?.image, "v24.23.0 7.0.0-1024-azure", "each reading names its runner image");
  assert.deepEqual(b.scaleDiagReadings(""), []);
});

/** CI's scale-drift job runs the drift check on every push to main, after verify, with read access to Actions logs only. */
test("ci.yml checks main's idle drift after every push to main", async () => {
  const { readFile } = await import("node:fs/promises");
  const job = (await readFile(".github/workflows/ci.yml", "utf8")).split(/^  scale-drift:$/m)[1]?.split(/^  \S/m)[0] ?? "";
  assert.match(job, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
  assert.match(job, /needs: verify/);
  assert.match(job, /actions: read/);
  assert.match(job, /- run: node scripts\/scale-readings\.mjs --drift$/m);
});

test("scale budget: the realistic peak budget is computed from its named terms, which match CI's readings", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  assert.equal(b.REALISTIC_PEAK_BUDGET_MB, b.CI_PEAK_P50_MB + b.SPREAD_SDS * b.CI_PEAK_MEDIAN_SD_MB, "the total is the sum of its terms");
  assert.match(await readFile("scripts/scale-budget.mjs", "utf8"), /REALISTIC_PEAK_BUDGET_MB = CI_PEAK_P50_MB \+ SPREAD_SDS \* CI_PEAK_MEDIAN_SD_MB;/, "computed, not typed in");
  assert.equal(b.peakBudgetMb("realistic"), b.REALISTIC_PEAK_BUDGET_MB);
  assert.equal(b.peakBudgetMb("300"), 300); assert.equal(b.peakBudgetMb(undefined), 0);
  assert.throws(() => b.peakBudgetMb("roomy"), /Unknown peak budget/);
  const xs = (await readFile("tests/fixtures/ci-peak-rss.txt", "utf8")).split("\n").filter(Boolean).map(Number).sort((x, y) => x - y);
  assert.ok(xs.length >= b.MIN_READINGS && xs.every(Number.isFinite), `at least ${b.MIN_READINGS} CI readings, numbers only`);
  const mean = xs.reduce((n, x) => n + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((n, x) => n + (x - mean) ** 2, 0) / xs.length);
  assert.ok(Math.abs(median(xs) - b.CI_PEAK_P50_MB) <= 1, `CI_PEAK_P50_MB ${b.CI_PEAK_P50_MB} vs the readings' median ${median(xs)}`);
  assert.ok(Math.abs(sd - b.CI_PEAK_SD_MB) <= 1, `CI_PEAK_SD_MB ${b.CI_PEAK_SD_MB} vs the readings' ${sd.toFixed(2)}`);
  // ONE_START_PEAK_MB judges only scale-check --title-index's one start. 2026-12-10: one first start of 505 read 355,
  // 0.2 MB over it (the first start's tail is the heaviest); more than one in 500 would mean the limit no longer fits.
  const overOne = xs.filter(x => x > b.ONE_START_PEAK_MB);
  assert.ok(overOne.length <= Math.max(1, Math.floor(xs.length / 500)), `at most one start in 500 over one start's limit (${b.ONE_START_PEAK_MB}): ${overOne.join(", ")}`);
  assert.ok(Math.abs(b.medianSpreadMb(xs, 1) - sd) < 0.01, "one start's spread is the readings' own");
  // Independent starts are a lower bound: starts in one run share their runner, so CI's judged medians spread wider
  // (CI_PEAK_MEDIAN_SD_MB is read from them, tests/fixtures/ci-judged-peak.txt; checked in the test below).
  assert.ok(b.medianSpreadMb(xs, b.PEAK_COLD_STARTS) <= b.CI_PEAK_MEDIAN_SD_MB, `CI_PEAK_MEDIAN_SD_MB ${b.CI_PEAK_MEDIAN_SD_MB} under independent starts' ${b.medianSpreadMb(xs, b.PEAK_COLD_STARTS).toFixed(2)}`);
  const rate = (step: number) => b.stepFailRate(xs, step, b.PEAK_COLD_STARTS, b.REALISTIC_PEAK_BUDGET_MB);
  const once = (step: number) => b.stepFailRate(xs, step, 1, b.CI_PEAK_P50_MB + b.SPREAD_SDS * b.CI_PEAK_SD_MB);
  assert.ok(rate(0) < 0.001, `the readings themselves (nearly) never fail: ${rate(0)}`);
  assert.ok(rate(18) > 0.95 && rate(20) > 0.99, `a +18-20 MB step fails (nearly) every run: ${rate(18).toFixed(2)}, ${rate(20).toFixed(2)}`);
  // More than twice as often, or (nearly) every run where one start already caught most (2026-12-06: +18 fails 100 % on five, 65 % on one).
  for (const step of [12, 15, 18]) assert.ok(rate(step) > 2 * once(step) || rate(step) > 0.99, `+${step} MB fails more than twice as often as one start did (${rate(step).toFixed(2)} vs ${once(step).toFixed(2)})`);
});

/**
 * peak-is-judged-on-several-cold-starts (2026-11-30): CI's peak gate judged one start's VmHWM, and one start is allocator
 * luck (one run's five starts read 314-324 MB). It never failed at a steady level, but caught a real +13 MB step in 7 of
 * 58 runs, so a regression looked like a flake and passed on rerun. The median of five starts: one bad start decides
 * nothing, a step moves every start.
 */
test("scale budget: the peak is the median of several cold starts, so one start decides nothing and a step fails", async () => {
  const b = await import("../scripts/scale-budget.mjs");
  const budget = b.REALISTIC_PEAK_BUDGET_MB;
  assert.ok(b.PEAK_COLD_STARTS >= 5 && b.PEAK_COLD_STARTS % 2 === 1, "an odd count, at least five");
  const steady = [334, 336, 335, 336, 335]; // main's own five starts, 2026-12-10
  assert.equal(b.peakVerdict(steady, budget).over, false);
  assert.equal(b.peakVerdict([334, 336, 355, 336, 335], budget).over, false, "one outlier start passes (CI's highest first start, 355, is over ONE_START_PEAK_MB)");
  assert.equal(b.peakVerdict([334, 350, 355, 336, 335], budget).over, false, "two outliers still pass");
  const step = steady.map(x => x + 15);
  assert.equal(b.peakVerdict(step, budget).over, true, "a +15 MB step moves every start and fails");
  assert.deepEqual(b.peakVerdict(step, budget).peaksMb, step, "every start is reported");
  assert.equal(b.peakVerdict(step, 0).over, false, "budget 0 reports only");
  // The script judges coldPeaks, never the lifetime VmHWM alone.
  const src = await (await import("node:fs/promises")).readFile("scripts/scale-check.mjs", "utf8");
  assert.match(src, /worker\?\.coldPeaks\.over/);
  assert.doesNotMatch(src, /lifetimePeakRssMb > budget\.rssMb/);
});

/** seed-dates-are-ages (2026-11-30): fixed dates in the seed aged a day per day, so the measured cold start moved with the calendar. */
test("scale seed: every date is an age from the run, none is a fixed day", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const f of ["scripts/scale-check.mjs", "scripts/scale-github.mjs", "scripts/scale-seed.ts", "scripts/scale-progress.mjs"]) {
    const code = (await readFile(f, "utf8")).split("\n").filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.doesNotMatch(code, /["'`]20\d\d-\d\d-\d\d/, `${f} seeds a fixed date`);
  }
});

test("the idle window starts drained: no awake agent running and no timeline read for a tick plus a margin", async () => {
  const { DRAIN_BOUND_MS, DRAIN_QUIET_MS, drainState, ENGINE_TICK_MS } = await import("../scripts/scale-budget.mjs");
  const { TICK_MS } = await import("../shared/poll");
  assert.equal(ENGINE_TICK_MS, TICK_MS, "the script's copy of the engine tick");
  assert.ok(DRAIN_QUIET_MS > TICK_MS, "a whole tick's rescan fits in the quiet span");
  const at = (s: number, running: number, reads: number) => ({ atMs: s * 1000, running, reads });
  // 2026-11-14: turns still running and their reads landing in the idle window scattered CI's idle rate 5.3–8.7/min.
  assert.deepEqual(drainState([at(2, 2, 10), at(4, 1, 12), at(6, 0, 13)]), { settled: false, expired: false }, "reads just moved");
  const quiet = [at(2, 0, 13), at(10, 0, 13), at(20, 0, 14), at(30, 0, 14), at(40, 0, 14)];
  assert.deepEqual(drainState(quiet), { settled: true, expired: false, atMs: 40_000 }, "quiet from the last read at 20 s");
  assert.equal(drainState([at(2, 1, 1), at(30, 1, 1)]).settled, false, "a running agent is never drained, however quiet");
  assert.deepEqual(drainState([at(2, 1, 1), at(DRAIN_BOUND_MS / 1000 + 2, 1, 1)]), { settled: false, expired: true, atMs: DRAIN_BOUND_MS + 2_000 }, "bounded");
  // The busy window's dirty directory re-read (6 requests, 4 a minute in a 90 s window) lands before the idle window.
  const relist = (s: number, relisted: boolean) => ({ ...at(s, 0, 13), relisted });
  assert.equal(drainState([relist(2, false), relist(30, false), relist(50, false)]).settled, false, "quiet, but the due re-read hasn't happened");
  assert.deepEqual(drainState([relist(2, false), relist(30, false), relist(62, true)]), { settled: true, expired: false, atMs: 62_000 });
});

test("plain test:scale drains after its send phase too: nothing running, no timeline read and no directory re-read for a re-read's whole wait", async () => {
  const { DIRTY_REFRESH_MS: script, DRAIN_BOUND_MS, DRAIN_QUIET_MS, ENGINE_TICK_MS, SEND_DRAIN_QUIET_MS, drainPlan, drainState } = await import("../scripts/scale-budget.mjs");
  const { DIRTY_REFRESH_MS } = await import("../server/directory");
  assert.equal(script, DIRTY_REFRESH_MS, "the script's copy of the directory's dirty re-read wait");
  // 2026-11-16 (#211, local): a 7th send late in the send phase; its turn, turn-end reads and the directory re-read after
  // them landed in the idle window: 5.3 requests a minute against 2. Only --busy drained before the idle window.
  assert.deepEqual(drainPlan({ busyMs: 180_000 }), { quietMs: DRAIN_QUIET_MS, awaitRelist: true }, "the busy window keeps its drain");
  assert.deepEqual(drainPlan({ busyMs: 0 }), { quietMs: SEND_DRAIN_QUIET_MS, awaitRelist: false }, "the send phase drains too");
  // Without the busy window's known re-read, quiet must outlast one: a dirty directory re-reads within DIRTY_REFRESH_MS
  // of its last read, on the next tick.
  assert.ok(SEND_DRAIN_QUIET_MS >= DIRTY_REFRESH_MS + ENGINE_TICK_MS, "quiet outlasts a due re-read");
  assert.ok(SEND_DRAIN_QUIET_MS < DRAIN_BOUND_MS, "and fits inside the bound");
  const q = SEND_DRAIN_QUIET_MS / 1000;
  const at = (s: number, running: number, reads: number, lists: number) => ({ atMs: s * 1000, running, reads, lists });
  assert.deepEqual(drainState([at(2, 0, 5, 3), at(q + 2, 0, 5, 3)], drainPlan({ busyMs: 0 })), { settled: true, expired: false, atMs: (q + 2) * 1000 }, "quiet from the start");
  assert.equal(drainState([at(2, 0, 5, 3), at(60, 0, 5, 4), at(q + 2, 0, 5, 4)], drainPlan({ busyMs: 0 })).settled, false, "a directory re-read is activity: quiet restarts from it");
  assert.equal(drainState([at(2, 0, 5, 3), at(60, 0, 5, 4), at(q + 60, 0, 5, 4)], drainPlan({ busyMs: 0 })).settled, true);
  const src = await (await import("node:fs/promises")).readFile("scripts/scale-check.mjs", "utf8");
  assert.ok(!/if \(BUSY_MS > 0\) \{\s*const from = Date\.now\(\); const polls/.test(src), "scale-check drains whether or not it ran a busy window");
  assert.match(src, /drainPlan\(\{ busyMs: BUSY_MS \}\)/, "with the plan for the phase it ran");
});

/**
 * scale-runner-facts (2026-11-23): the peak gate failed on runner noise (#284, #285, #286, #287, then the 2.4.0-beta.3
 * publish twice at 345 and 330 MB) while local runs of the same trees read ~300. The difference was glibc's malloc
 * arenas: CI ran the daemon without the live host's MALLOC_* lines, local runs inherited them from Paseo's env. On ten
 * CI runners, back to back on each, plain read 312-335 MB (9-12 arenas), the live env 299-312 (1-6 arenas).
 * test:scale now always runs the daemon with the live env, and its budgets come from readings taken with it.
 */
test("scale-runner-facts: test:scale runs the daemon with the live host's allocator env, whatever the caller's shell has", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs") as Record<string, unknown>;
  assert.deepEqual(b.LIVE_MALLOC_ENV, { MALLOC_ARENA_MAX: "2", MALLOC_MMAP_THRESHOLD_: "131072", MALLOC_TRIM_THRESHOLD_: "131072" }, "the three lines in Paseo's env file on the live host");
  const src = await readFile("scripts/scale-check.mjs", "utf8");
  assert.match(src, /const env = harnessEnv\(root, \{[^\n]*set: \{ \.\.\.LIVE_MALLOC_ENV,/, "the daemon's env sets them (set wins over the inherited shell)");
  const { resolve } = await import("node:path");
  const { harnessEnv } = await import(resolve("scripts/harness-env.mjs"));
  const env = harnessEnv("/tmp/scale-env-check", { set: { ...(b.LIVE_MALLOC_ENV as object) }, base: { PATH: "/usr/bin", MALLOC_ARENA_MAX: "8" } });
  assert.equal(env.MALLOC_ARENA_MAX, "2", "a shell's own value doesn't leak into the measured worker");
  // The run says what it ran on: the runner, the worker's arenas and the peak's anonymous/file split.
  assert.match(src, /console\.log\(`scale-diag \$\{JSON\.stringify\(/);
  assert.match(src, /arenas/);
  assert.match(src, /peakSplit/);
});

test("scale-runner-facts: --retain-mb holds a synthetic regression in the plugin process only, half heap and half native", async () => {
  const { execFileSync } = await import("node:child_process");
  const run = (argv: string) => JSON.parse(execFileSync(process.execPath, ["--require", "./scripts/scale-retain.cjs", "-e",
    "console.log(JSON.stringify({ held: (globalThis.__scaleRetained || []).length, heapMb: process.memoryUsage().heapUsed / 1048576 }))", argv],
    { env: { ...process.env, SCALE_RETAIN_MB: "20", NODE_OPTIONS: "" }, encoding: "utf8" }));
  const plugin = run("plugin-process"); const other = run("daemon");
  assert.equal(plugin.held, 20, "20 one-MB blocks"); assert.ok(plugin.heapMb >= 10, `half on V8's heap: ${plugin.heapMb}`);
  assert.equal(other.held, 0, "the daemon and agents hold nothing extra");
});

test("pagedReplyVerdict: a panel read over its page budget is named; under it passes", async () => {
  const { pagedReplyVerdict, PAGED_REPLY_BUDGET_BYTES } = await import("../scripts/scale-budget.mjs");
  const ok = pagedReplyVerdict([{ method: "follow.get", label: "big", bytes: 1000 }, { method: "follow.activity", label: "p1", bytes: 20_000 }]);
  assert.deepEqual(ok.over, []);
  const bad = pagedReplyVerdict([{ method: "follow.get", label: "big", bytes: PAGED_REPLY_BUDGET_BYTES["follow.get"] + 1 }]);
  assert.equal(bad.over.length, 1);
  assert.match(bad.over[0], /follow\.get big/);
});

test("the scale check holds workspace_status to the agent tools' own TOOL_BUDGET", async () => {
  const { PAGED_REPLY_BUDGET_BYTES } = await import("../scripts/scale-budget.mjs");
  const { TOOL_BUDGET } = await import("../shared/paged");
  assert.equal(PAGED_REPLY_BUDGET_BYTES["follow.agent-status"], TOOL_BUDGET);
});

test("read-stamps-never-count: the idle feed budget passes a stamps push a minute and fails whole-workspace churn", async () => {
  const { feedIdleVerdict, FEED_IDLE_BUDGET_KB } = await import("../scripts/scale-budget.mjs");
  // After the fix, live-sized seed: one stamps-only push (~40 KB) a minute.
  const quiet = feedIdleVerdict([{ bytes: 40_000, full: false }, { bytes: 40_000, full: false }], 90_000);
  assert.equal(quiet.over, false, `${quiet.kbPerMin} KB a minute`);
  // 2026-11-27 before it: 342 KB every ~15 s plus 2 MB about once a minute.
  const churn = feedIdleVerdict([...Array.from({ length: 6 }, () => ({ bytes: 342_000, full: false })), { bytes: 2_000_000, full: false }], 90_000);
  assert.equal(churn.over, true); assert.ok(churn.kbPerMin > 10 * FEED_IDLE_BUDGET_KB);
  assert.equal(feedIdleVerdict([{ bytes: 2_000_000, full: true }], 90_000).over, false, "a full answer (a resubscribe) isn't idle churn");
});

test("read-stamps-never-count: on a host without plugin subscriptions the list poll's first full answer counts as answered, its stamps apart", async () => {
  const { feedIdleVerdict, listPollEvent } = await import("../scripts/scale-budget.mjs");
  const entry = { id: "w1", title: "One", prs: [] };
  const stamps = { w1: { "example/app#1": ["2026-11-27T12:00:00.000Z"] } };
  // 2026-11-27 CI (Paseo 0.15.2): the window's first poll is the full list, then diffs carrying stamps alone.
  const polls = [{ revision: 1, full: true, workspaces: [entry], removed: [], reads: stamps }, ...Array.from({ length: 5 }, (_, i) => ({ revision: 1, full: false, workspaces: [], removed: [], reads: i ? {} : stamps }))].map(listPollEvent);
  assert.deepEqual(polls[0]!.full, true); assert.ok(polls[1]!.readsBytes > 2, "stamps are reported apart");
  const quiet = feedIdleVerdict(polls, 90_000);
  assert.equal(quiet.fullPushes, 1, "the first full answer is an answer"); assert.equal(quiet.pushes, 5); assert.equal(quiet.over, false);
  assert.ok(quiet.kbPerMin < 1, `stamps never count as resent entries (${quiet.kbPerMin} KB a minute)`);
  // A poll that resends the 153-PR workspace every 15 s is churn.
  const big = { ...entry, prs: Array.from({ length: 153 }, (_, i) => ({ key: `example/app#${i}`, snapshot: { title: "x".repeat(1000) } })) };
  const churn = feedIdleVerdict([polls[0]!, ...Array.from({ length: 6 }, () => listPollEvent({ full: false, workspaces: [big], removed: [] }))], 90_000);
  assert.equal(churn.over, true);
  assert.equal(feedIdleVerdict([], 90_000).fullPushes, 0, "no answer at all is still caught");
});

/**
 * readings-count-every-attempt (2026-12-04): the fixture a budget is derived from read only each run's latest attempt,
 * so a re-run that passed hid the attempt that failed (#492: 248 failed, its re-run read 236). Every attempt counts,
 * and probe/* branches (deliberate regressions) never do.
 */
test("scale budget: CI readings count every attempt of a run, never probe branches", async () => {
  const b = await import("../scripts/scale-budget.mjs");
  assert.deepEqual(b.runAttempts({ run_attempt: 3 }), [1, 2, 3], "a re-run's earlier attempts are read too");
  assert.deepEqual(b.runAttempts({ run_attempt: 1 }), [1]);
  assert.deepEqual(b.runAttempts({}), [1]);
  assert.equal(b.isProbeBranch("probe/scale-retain-20"), true);
  assert.equal(b.isProbeBranch("main"), false);
  assert.equal(b.isProbeBranch("fix/probe-names"), false);
  const src = await (await import("node:fs/promises")).readFile("scripts/scale-readings.mjs", "utf8");
  assert.match(src, /runAttempts\(run\)/, "scale-readings reads every attempt");
  assert.doesNotMatch(src, /attempts\/\$\{run\.run_attempt\}/, "not only the latest attempt");
});

/** idle-reading-names-its-settles: the scale-diag line says where the worker's settles fell around the idle window. */
test("scale budget: settles around the idle window, in seconds from its start", async () => {
  const b = await import("../scripts/scale-budget.mjs");
  const window = { from: 100_000, to: 190_000 };
  const settles = [{ at: 280_000, beforeMb: 233, afterMb: 193 }, { at: 40_000, beforeMb: 250, afterMb: 205 }, { at: 160_400, beforeMb: 231, afterMb: 192 }];
  assert.deepEqual(b.settlesAround(settles, window), [{ s: -60, dropMb: 45 }, { s: 60, dropMb: 39 }], "after the window is left out; before is negative");
  assert.deepEqual(b.settlesAround(undefined, window), []);
  assert.deepEqual(b.settlesAround(settles, null), []);
});

/**
 * gates-never-fail-their-own-readings (2026-12-09): two runs that changed nothing failed on noise in one day. The
 * v2.7.4 publish read idle CPU 3.2 % against a typed-in 3 % (608 CI readings 2026-12-04 to 12-09: median 2.0, SD 0.36,
 * flat by day: no creep), and #636 judged its peak 337 MB against 336.4, then 326 on the same commit. The peak budget
 * took the judged median's spread from one start's (medianSpreadMb, starts taken as independent: 2.1), but starts in one
 * run share their runner: CI's judged medians spread 3.0 (151 runs from 2026-12-08), so 336.4 sat 2.5 SD over main and
 * failed ~1 run in 150. Each budget's spread is the spread of the very statistic it judges, read from CI.
 */
test("scale budget: CI's own steady readings never fail their gates: the judged peak and idle CPU", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  const read = async (f: string) => (await readFile(`tests/fixtures/${f}`, "utf8")).split("\n").filter(Boolean).map(Number);
  const sd = (xs: number[]) => { const m = xs.reduce((n, x) => n + x, 0) / xs.length; return Math.sqrt(xs.reduce((n, x) => n + (x - m) ** 2, 0) / xs.length); };
  const judged = await read("ci-judged-peak.txt");
  assert.ok(judged.length >= b.MIN_READINGS, "enough judged peaks");
  assert.ok(Math.abs(sd(judged) - b.CI_PEAK_MEDIAN_SD_MB) <= 0.3, `CI_PEAK_MEDIAN_SD_MB ${b.CI_PEAK_MEDIAN_SD_MB} is the judged medians' own spread, ${sd(judged).toFixed(2)}`);
  assert.ok(Math.abs(median(judged) - b.CI_PEAK_P50_MB) <= 1, `CI_PEAK_P50_MB ${b.CI_PEAK_P50_MB} vs the judged medians' ${median(judged)}`);
  assert.deepEqual(judged.filter(x => b.peakVerdict([x], b.REALISTIC_PEAK_BUDGET_MB).over), [], "no judged peak CI read fails the peak budget");
  const cpu = await read("ci-idle-cpu.txt");
  assert.ok(cpu.length >= b.MIN_READINGS && cpu.every(Number.isFinite), "enough idle CPU readings");
  assert.equal(b.REALISTIC_CPU_BUDGET_PCT, b.CI_CPU_P50_PCT + b.SPREAD_SDS * b.CI_CPU_SD_PCT, "computed, not typed in");
  assert.ok(Math.abs(median(cpu) - b.CI_CPU_P50_PCT) <= 0.1 && Math.abs(sd(cpu) - b.CI_CPU_SD_PCT) <= 0.05, `CI_CPU_* vs the readings' median ${median(cpu)}, SD ${sd(cpu).toFixed(3)}`);
  assert.deepEqual(cpu.filter(x => x > b.REALISTIC_CPU_BUDGET_PCT), [], "no idle CPU CI read fails the CPU budget");
  assert.equal(b.cpuBudgetPct("realistic"), b.REALISTIC_CPU_BUDGET_PCT);
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  assert.match(pkg.scripts["test:scale"], /--cpu-budget realistic/, "test:scale judges the derived CPU budget, not a typed-in one");
});

/**
 * peak-follows-main (2026-12-09): with the peak's spread honest, small steps hide under one run's noise, as idle's did.
 * Main's judged peak stepped 328 → 333 on 2026-12-06 and nobody saw it until runs failed at 339. peakDriftVerdict judges
 * main's latest DRIFT_WINDOW judged peaks against CI_PEAK_P50_MB, in the scale-drift job, like idleDriftVerdict.
 */
test("scale budget: the peak budget's median must describe main's latest judged peaks", async () => {
  const b = await import("../scripts/scale-budget.mjs");
  const steady = [329, 327, 331, 328, 330, 326, 329, 332, 328, 330, 327, 329, 331, 328, 329].map(x => x - 329 + b.CI_PEAK_P50_MB);
  assert.equal(b.peakDriftVerdict(steady).over, false);
  assert.equal(b.peakDriftVerdict(steady.map(x => x + 5)).over, true, "a +5 MB step on main fails the drift check");
  assert.equal(b.peakDriftVerdict(steady.slice(0, 5).map(x => x + 9)).over, false, "too few readings judge nothing");
  const { readFile } = await import("node:fs/promises");
  const src = await readFile("scripts/scale-readings.mjs", "utf8");
  assert.match(src, /peakDriftVerdict\(/, "scale-readings --drift checks the peak too");
  assert.deepEqual(b.scaleDiagReadings(`x scale-diag ${JSON.stringify({ judgedPeakMb: 330, idleMedianMb: 231, cpuPct: 2.1 })}`), [{ idleMb: 231, peakMb: 330, cpu: null, image: null, cpuPct: 2.1 }], "the scale-diag line carries idle CPU");
});

/**
 * budgets-are-constants (2026-12-09, lead's check before #645): a budget read from rolling CI history at run time would
 * rise with a slow creep and never fail it. The budgets are numbers in the repo, computed from named constants only,
 * and only a PR moves them (with this pin and the fixtures). scale-budget.mjs imports nothing and reads nothing.
 */
test("scale budget: the gates' budgets are repo constants, never read from CI at run time", async () => {
  const { readFile } = await import("node:fs/promises");
  const b = await import("../scripts/scale-budget.mjs");
  assert.equal(b.REALISTIC_PEAK_BUDGET_MB, 348);
  assert.equal(b.REALISTIC_CPU_BUDGET_PCT, 3.44);
  assert.equal(b.REALISTIC_IDLE_BUDGET_MB, 248.8);
  assert.equal(b.peakBudgetMb("realistic"), 348); assert.equal(b.cpuBudgetPct("realistic"), 3.44);
  const src = await readFile("scripts/scale-budget.mjs", "utf8");
  assert.doesNotMatch(src, /^\s*import\b|\bimport\(|\brequire\(|readFile|execFile|fetch\(/m, "scale-budget.mjs is pure: no imports, no reads, no network");
  const check = await readFile("scripts/scale-check.mjs", "utf8");
  assert.doesNotMatch(check, /scale-readings|ci-(judged-peak|idle-cpu|idle-rss|peak-rss)\.txt/, "scale-check never reads CI history or the fixtures");
});

/**
 * peak-follows-main, what someone sees (2026-12-09): main's 328 → 333 step went unnoticed because nothing judged main's
 * level. When peakDriftVerdict trips, scale-readings --drift exits 1 with an ::error:: annotation, and CI's scale-drift
 * job (every push to main, no continue-on-error) goes red on main's commit. Run on recorded readings (--from).
 */
test("scale drift: a peak step on main fails the scale-drift job (exit 1, ::error::); a steady main passes", async () => {
  const { writeFile, mkdtemp, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { CI_IDLE_P50_MB, CI_PEAK_P50_MB } = await import("../scripts/scale-budget.mjs");
  const dir = await mkdtemp(join(tmpdir(), "drift-"));
  const run = async (peak: (i: number) => number) => {
    const f = join(dir, `r${Math.random()}.jsonl`);
    await writeFile(f, Array.from({ length: 20 }, (_, i) => JSON.stringify({ at: `2026-12-07T${String(i).padStart(2, "0")}:00:00Z`, sha: `c0ffee${String(i).padStart(2, "0")}`, idleMb: CI_IDLE_P50_MB, peakMb: peak(i) })).join("\n") + "\n");
    return spawnSync(process.execPath, ["scripts/scale-readings.mjs", "--drift", "--from", f], { encoding: "utf8", timeout: 20_000, env: { ...process.env, GH_TOKEN: "" } });
  };
  const steady = await run(i => CI_PEAK_P50_MB - 2 + (i % 5));
  assert.equal(steady.status, 0, steady.stderr);
  assert.match(steady.stdout, new RegExp(`judged peaks: median ${CI_PEAK_P50_MB} MB`));
  const step = await run(i => i < 8 ? CI_PEAK_P50_MB - 1 + (i % 3) : CI_PEAK_P50_MB + 4 + (i % 3));
  assert.equal(step.status, 1, "the job fails");
  assert.match(step.stderr, /::error::main's test:scale judged peak moved up \d+ MB/);
  const job = (await readFile(".github/workflows/ci.yml", "utf8")).split(/^  scale-drift:$/m)[1]?.split(/^  \S/m)[0] ?? "";
  assert.doesNotMatch(job, /continue-on-error/, "a failing drift check is a red job on main, not a warning");
});

/**
 * idle-is-judged-per-runner-image, what someone sees (2026-12-10): a red idle drift named no runner, so a -10 that was
 * the runner mix read like a code step. scale-readings --drift prints each judged reading with its image, one verdict
 * line per known image plus the pooled one, and a note for an image too new for its own entry. Run on recorded readings.
 */
test("scale drift: the job log names each reading's runner image, and a red idle verdict names the image that moved", async () => {
  const { writeFile, mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const b = await import("../scripts/scale-budget.mjs");
  const [known] = Object.keys(b.CI_IDLE_IMAGES); const level = b.CI_IDLE_IMAGES[known].p50Mb;
  const dir = await mkdtemp(join(tmpdir(), "drift-image-"));
  const run = async (reading: (i: number) => { idleMb: number; image: string }) => {
    const f = join(dir, `r${Math.random()}.jsonl`);
    await writeFile(f, Array.from({ length: 40 }, (_, i) => JSON.stringify({ at: `2026-12-07T${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}:00Z`, sha: `c0ffee${String(i).padStart(2, "0")}`, peakMb: b.CI_PEAK_P50_MB, ...reading(i) })).join("\n") + "\n");
    return spawnSync(process.execPath, ["scripts/scale-readings.mjs", "--drift", "--from", f], { encoding: "utf8", timeout: 20_000, env: { ...process.env, GH_TOKEN: "" } });
  };
  // Main draws the lower image for every other run: the mix moves, nothing fires, and the log says which image read what.
  const newcomer = "v26.0.0 8.0.0-1001-azure";
  const mixed = await run(i => i % 2 ? { idleMb: level - 9, image: newcomer } : { idleMb: level + (i % 3) - 1, image: known });
  assert.equal(mixed.status, 0, mixed.stderr);
  assert.match(mixed.stdout, new RegExp(`idle ${level - 9} MB \\[${newcomer}\\]`), "each reading names its image");
  assert.match(mixed.stdout, new RegExp(`runner image ${newcomer}: \\d+ of the last ${b.DRIFT_WINDOW}; fewer than MIN_READINGS`), "a new image is judged only in the pooled window, and the log says so");
  assert.match(mixed.stdout, new RegExp(`idle medians on runner image ${known}: median ${level} MB`));
  assert.match(mixed.stdout, /idle medians pooled \(every runner image\)/);
  // A step on the known image alone: red, and the error names it.
  const step = await run(i => ({ idleMb: level + (i < 20 ? 0 : 6) + (i % 3) - 1, image: known }));
  assert.equal(step.status, 1, "the job fails");
  assert.match(step.stderr, new RegExp(`::error::main's test:scale idle level on runner image ${known} moved up \\d+ MB`));
});
