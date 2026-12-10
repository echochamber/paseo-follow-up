// The scale check's verdicts, kept pure so tests can feed them synthetic runs (tests/scale-budget.test.ts).
//
// Budgets judge the typical cost; one sample decides nothing, the peak included (the median of several cold starts). The idle window's RSS is a GC
// sawtooth (main alone swung 17 MB between runs, and CI once peaked at 279 MB on an idle median near 215), so the idle
// budget reads the window's median. Growth that lasts moves the median and still fails. The idle peak is reported.

/** The middle of a sample series (the mean of the middle two for an even count). */
export function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * The allocator env test:scale runs the daemon with: the live host's (Paseo's env file, ~/.config/paseo/env, which every
 * plugin process inherits since 2026-11-15). Without it glibc gives each allocating thread its own arena (up to 8 per
 * core), and how many the worker's ~2 s cold-start tick opens is a race: 2026-11-23, ten CI runners each ran test:scale
 * both ways, back to back. Plain: 9-12 arenas, peak 312-335 MB (8 of 10 over the budget), idle median 234-253. With
 * these: 1-6 arenas, peak 299-312, idle 213-227, on the same runners (AMD EPYC 7763 and 9V74, Intel 8573C alike). The
 * heap was the same both ways; the difference was anonymous native memory. Local runs always had it (agent shells
 * inherit Paseo's env) and CI never did, so the two disagreed. scale-runner-facts: scale-check prints the runner, the
 * worker's arenas and the peak's anonymous/file split on its scale-diag line.
 */
export const LIVE_MALLOC_ENV = Object.freeze({ MALLOC_ARENA_MAX: "2", MALLOC_MMAP_THRESHOLD_: "131072", MALLOC_TRIM_THRESHOLD_: "131072" });

/**
 * test:scale's idle budget (realistic seed), derived from CI's own distribution: test:scale runs on CI's runner, so its
 * budget comes from what that runner reads, not from harness terms. 2026-12-10 evening (idle-is-judged-per-runner-image):
 * 102 readings of main and PRs, every attempt, probe/* excluded, 2026-12-10 08:33 to 18:45 UTC (tests/fixtures/
 * ci-idle-rss.txt, each with its runner image): median 235, spread above it 4.6, budget 248.8 (unchanged). Main alone had
 * 29 since the step, under MIN_READINGS, and the probes below show the tree doesn't move these readings, so PR runs count.
 *   Why re-derived: scale-drift failed at -10 (main's last 15 read 228 against 238). Not the code: CI's pool runs a
 *   second image (v24.23.0 on 7.0.0-1024-azure and -1021-aws, v24.22.3 on 7.0.0-1018-aws) that reads ~10 MB under
 *   v24.22.3 on 7.0.0-1020-azure at idle, at the same settle positions, ~20 % of runs every hour with no trend; main
 *   drew them 7 times in 15. Paired probes that evening (six test:scale jobs per tree) read the same on every tree.
 *   So the drift check now judges each known image on its own (CI_IDLE_IMAGES) and the mix at DRIFT_LIMIT_MB.
 * Before: 2026-12-10 morning, main's 43 CI readings of test:scale's
 * idle median under LIVE_MALLOC_ENV from 2026-12-09 10:18 to 2026-12-10 08:40 UTC (tests/fixtures/ci-idle-rss.txt, in
 * CI's order, every attempt), read with `node scripts/scale-readings.mjs --since <date> --write`. Main only: PR runs
 * carry other code (an older base read 228 for 15 readings in a row) and scale-drift judges main.
 *   Why re-derived (idle-budget-follows-main): main crept 230.5 (12-01 to 12-04, SD 4.3) to 234 (to 12-09) to 238, and
 *   scale-drift failed at +6. Not the code: paired probes on the same day's runners read the 12-04 tree (where 231 was
 *   derived) the same as main, 233 vs 233.5 with test:scale alone and 236 vs 236 after the suite as in verify (12
 *   readings each), while the peak followed the code (321, 330.5, 335). Node, glibc and the kernels didn't change.
 *   What did move is the low tail: a HeapSettler settle in or just before the window drops a reading 40-60 MB
 *   (idleSettles), and those runs read 204-224, so the plain SD grew 5.7 to 7.6 while the half above the median
 *   tightened (4.6 to 3.6). The plain-SD rule would have made the budget 261: a +20 MB step would fail 1 run in 10.
 *   Earlier: 2026-12-04, 179 readings of main and PRs, median 231, SD 5.7, budget 248.1; 2026-12-02, 75 readings,
 *   median 230, SD 5.0, budget 245.
 *   History, from CI's 784 readings 2026-11-23 to 12-01 (idle-budget-follows-main): main read 217 to 2026-11-28, 222
 *   after #395 (the scale seed's Progress runs: 70 seeded run files the worker reads and holds, an intended test load)
 *   and 230 after #366 (agent cards; its own PR runs read 226 while main read 219), on the same Node, glibc and runners.
 *   The worker's live heap grew (local, idle: old space +5 MB, code +2 MB), no state retained twice. Neither step was
 *   noticed: each was under one run's noise. The fixture before (2026-11-25, 36 of main, median 217, SD 4.6) no longer
 *   described main, which sat 1 SD under its 235.4 budget, so PRs that changed nothing failed by chance (236-238).
 *   CI_IDLE_P50_MB: the median of those readings. CI_IDLE_UPPER_SD_MB: their spread above the median
 *   (`upperSpreadMb`, the RMS distance of the readings at or over it). The gate fails only high readings and a settle
 *   only pulls one down, so the budget measures the side it guards (idle-budget-measures-the-side-it-guards); the low
 *   tail can't loosen it.
 *   IDLE_SPREAD_SDS: how many of those the budget absorbs (3 × 3.6 = 10.8 MB). The idle budget used SPREAD_SDS (4)
 *   until idleDriftVerdict kept its median honest: its margin no longer has to absorb drift.
 * What it catches (stepFailRate over the fixture): +20 MB (scale-retain.cjs's synthetic regression) fails 77 % of runs,
 * +25 MB 91 %; the readings themselves never fail (the highest, 246, is 2.8 MB under).
 * tests/scale-budget.test.ts checks these constants against the fixture.
 */
export const CI_IDLE_P50_MB = 235;
export const CI_IDLE_UPPER_SD_MB = 4.6;
export const SPREAD_SDS = 4;
export const IDLE_SPREAD_SDS = 3;
/** The fewest CI readings a budget is derived from: a standard deviation from a couple of dozen understates the tail. */
export const MIN_READINGS = 30;
/** The RMS distance from the median of the readings at or above it: the spread on the side a one-sided gate guards. */
export function upperSpreadMb(xs) {
  const m = median(xs); const up = xs.filter(x => x >= m);
  return up.length ? Math.sqrt(up.reduce((n, x) => n + (x - m) ** 2, 0) / up.length) : 0;
}
/** 1.4826 × the median absolute deviation: a standard deviation's estimate that a tail doesn't move. */
export function robustSdMb(xs) {
  const m = median(xs);
  return 1.4826 * median(xs.map(x => Math.abs(x - m)));
}
export const REALISTIC_IDLE_BUDGET_MB = CI_IDLE_P50_MB + IDLE_SPREAD_SDS * CI_IDLE_UPPER_SD_MB;
/**
 * idle-budget-follows-main: main's latest DRIFT_WINDOW test:scale readings, their median against the budget's. Over the
 * limit either way, the budget no longer describes main: a step up (find what grew, or re-derive when it is an intended
 * cost) or down (a loose budget hides the next regression). Judged per runner image (idleDriftVerdicts, below): each
 * known image at 3 standard errors of its own 15-reading median, and the pooled window at DRIFT_LIMIT_MB.
 * CI's scale-drift job runs it on every push to main (scripts/scale-readings.mjs --drift).
 */
export const DRIFT_WINDOW = 15;
/**
 * The pooled window's limit, from the two-image spread (idle-is-judged-per-runner-image). CI_IDLE_IMAGE_GAP_MB: how far
 * a window drawn wholly from one image group sits from the pooled median, the larger of |known image's median - pooled|
 * and |every other image's median - pooled| (2026-12-10: 236.5 and 228 against 235, so 7). CI_IDLE_MIX_WINDOW_SD_MB:
 * the pooled readings' DRIFT_WINDOW-median spread (medianSpreadMb, 2.1). Their sum, 9.1 MB: which image main draws
 * never trips it alone (the fixture's own windows read 228-239), and a step on every image, or on one too new for its
 * own entry, still does. Steps on a known image are its own verdict's, at its tighter limit.
 */
export const CI_IDLE_IMAGE_GAP_MB = 7;
export const CI_IDLE_MIX_WINDOW_SD_MB = 2.1;
export const DRIFT_LIMIT_MB = Math.round((CI_IDLE_IMAGE_GAP_MB + CI_IDLE_MIX_WINDOW_SD_MB) * 10) / 10;
/**
 * Runner images with at least MIN_READINGS readings in the fixture (its second column), each with its own idle median
 * and robust spread (1.4826 × MAD, `robustSdMb`), judged at imageDriftLimitMb (3.6 MB for 3.7). 2026-12-10: 76 of the
 * fixture's 102 readings ran on v24.22.3 7.0.0-1020-azure; the other 26 (v24.23.0 on 7.0.0-1024-azure and -1021-aws,
 * v24.22.3 on 7.0.0-1018-aws) read 228 and have no entry: they count in the pooled window only.
 */
export const CI_IDLE_IMAGES = Object.freeze({
  "v24.22.3 7.0.0-1020-azure": Object.freeze({ p50Mb: 236.5, robustSdMb: 3.7 }),
});
export function idleDriftVerdict(readingsMb, { p50Mb = CI_IDLE_P50_MB, window = DRIFT_WINDOW, limitMb = DRIFT_LIMIT_MB } = {}) {
  const last = readingsMb.slice(-window);
  const medianMb = median(last); const shiftMb = medianMb - p50Mb;
  return { readings: last.length, medianMb, p50Mb, shiftMb, limitMb, over: last.length >= window && Math.abs(shiftMb) > limitMb };
}
/**
 * idle-is-judged-per-runner-image (2026-12-10): the runner a reading came from, as scale-diag records it: Node and kernel.
 * CI's pool runs two images that read ~10 MB apart at idle (v24.22.3 on 7.0.0-1020-azure ~237; v24.23.0 and the aws
 * kernels ~226), on the same trees. A 15-reading median of the mix moves ~7 MB on which image main happened to draw.
 */
export const runnerImage = runner => (runner?.node && runner?.kernel ? `${runner.node} ${runner.kernel}` : null);
/** The drift limit for one image: 3 standard errors of a DRIFT_WINDOW median, 1.25 × its robust SD / √window each. */
export const imageDriftLimitMb = robustSd => Math.round(3 * 1.25 * robustSd / Math.sqrt(DRIFT_WINDOW) * 10) / 10;
/**
 * Main's idle level, judged per runner image: each image in CI_IDLE_IMAGES (one with at least MIN_READINGS readings in
 * the fixture) against its own median and limit, plus the pooled window, every image together, against CI_IDLE_P50_MB
 * with DRIFT_LIMIT_MB (sized from the mix's own window spread). An image with too few readings has no verdict of its
 * own: it counts only in the pooled window, so a new image rolling out starts quiet instead of red.
 * `readings`: { idleMb, image } in CI's order. Returns the pooled verdict first (image null), then one per known image.
 */
export function idleDriftVerdicts(readings, { images = CI_IDLE_IMAGES, p50Mb = CI_IDLE_P50_MB, limitMb = DRIFT_LIMIT_MB, window = DRIFT_WINDOW } = {}) {
  const out = [{ image: null, ...idleDriftVerdict(readings.map(r => r.idleMb), { p50Mb, limitMb, window }) }];
  for (const [image, c] of Object.entries(images))
    out.push({ image, ...idleDriftVerdict(readings.filter(r => r.image === image).map(r => r.idleMb), { p50Mb: c.p50Mb, limitMb: imageDriftLimitMb(c.robustSdMb), window }) });
  return out;
}
/** The readings in a CI log: one per `scale-diag` line (scale-check prints it once per run), in log order. */
export function scaleDiagReadings(logText) {
  const out = [];
  for (const line of logText.split("\n")) {
    const i = line.indexOf("scale-diag {"); if (i < 0) continue;
    let d; try { d = JSON.parse(line.slice(i + "scale-diag ".length)); } catch { continue; }
    if (typeof d.idleMedianMb !== "number") continue;
    out.push({ idleMb: d.idleMedianMb, peakMb: d.judgedPeakMb ?? null, cpu: d.runner?.model ?? null, image: runnerImage(d.runner), ...(typeof d.cpuPct === "number" ? { cpuPct: d.cpuPct } : {}) });
  }
  return out;
}
/**
 * Every attempt of a CI run (readings-count-every-attempt): a re-run replaces the attempt GitHub shows, so reading only
 * the latest drops exactly the attempts that failed the gate. 2026-12-04: #492's first attempt read 248 and failed, its
 * re-run read 236, and the derived fixture held only the 236, so the spread a budget took never saw its own failures.
 */
export function runAttempts(run) {
  const n = Math.max(1, Number(run?.run_attempt) || 1);
  return Array.from({ length: n }, (_, i) => i + 1);
}
/** Branches whose readings describe the gate's level: every run except probes (probe/*: deliberate regressions, such as --retain-mb). */
export const isProbeBranch = branch => /^probe\//.test(branch ?? "");
/**
 * The worker's settles around the idle window (idle-reading-names-its-settles), each { s: seconds from the window's
 * start (negative: before it), dropMb }, oldest first. A settle drops RSS ~40 MB (harness 2026-12-04: 233 → 193 MB, 180 s
 * into a 240 s window), so a reading with one before or inside its window sits lower than one without.
 */
export function settlesAround(settles, window) {
  if (!window) return [];
  return (settles ?? []).filter(x => Number.isFinite(x?.at) && x.at <= window.to)
    .map(x => ({ s: Math.round((x.at - window.from) / 1000), dropMb: Math.round((x.beforeMb ?? 0) - (x.afterMb ?? 0)) }))
    .sort((a, b) => a.s - b.s);
}
/**
 * A named budget for scale-check's --idle-rss-budget: `realistic` (test:scale) or a number of MB. Names keep the
 * derived values in this file, so package.json never carries a typed-in total.
 */
export const IDLE_BUDGETS = { realistic: REALISTIC_IDLE_BUDGET_MB };
export function idleBudgetMb(value) {
  if (value === undefined || value === null || value === "" || value === "0") return 0;
  if (Object.hasOwn(IDLE_BUDGETS, value)) return IDLE_BUDGETS[value];
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Unknown idle budget "${value}": a number of MB or one of ${Object.keys(IDLE_BUDGETS).join(", ")}`);
  return n;
}

/**
 * test:scale's worker peak budget (realistic seed), derived from CI's own distribution the same way. 2026-12-10: the
 * judged peaks and their cold starts of the same 101 runs as the idle fixture, 2026-12-10 08:33 to 18:29 UTC
 * (tests/fixtures/ci-judged-peak.txt, ci-peak-rss.txt): judged median 336 (SD 2.9), starts median 335 (SD 4.2), the
 * same on both runner images. CI moved, not the code: main read 328 on e108ef55 and 337 from 09200f50 (#686) on, and
 * paired probes on the same evening's runners (each tree with a workflow that runs only test:scale, six jobs) read
 * e108ef55's tree 333.5, #686's 332.5 and main's 333, so no merge stepped it. CI_PEAK_SD_MB (4.7) and
 * CI_PEAK_MEDIAN_SD_MB (3.0) still describe these readings within the fixture tests' tolerances and stay. One first
 * start read 355, 0.2 MB over ONE_START_PEAK_MB (354.8); that limit judges only scale-check --title-index's one start.
 * Before: 2026-12-06: 210
 * one-start readings at main's level (tests/fixtures/ci-peak-rss.txt): every cold start of the 42 verify runs of main
 * and PRs from 2026-12-05 20:25 UTC (2.7.0-beta.11) to 2026-12-06 03:05, every attempt, probe/* runs excluded. This is
 * 2.7.0's intended code cost, not CI moving: paired probes on the same day's runners (each old tree committed on top of
 * main, test:scale four times) read the 11-30 tree 313, beta.0 316.5, beta.4 321, beta.8 321.5, beta.11 329.5, main
 * 324.5, so the old code still reads its own fixture's level. What grew is code: the worker bundle 2.41 → 2.73 MB
 * (+13 %) and the retained heap +5 MB, all code (source string, compiled code, native), no single merge.
 * Earlier: 2026-11-30 (34 readings, median 318.5, SD 4.9, budget 330.5, after CI moved without the code), 2026-11-25
 * (median 304, SD 4.7, 322.8), 2026-11-23 (median 302.5, SD 3.7, 317.3) and 2026-11-16 (median 278, SD 10.8, 321.2,
 * before the allocator env). The peak is the ~2 s cold-start tick.
 *   CI_PEAK_P50_MB: the median of those readings. CI_PEAK_SD_MB: one start's standard deviation. SPREAD_SDS as above.
 * #283's pre-fix head (28881bc4), the last large regression, read 412-413; 2026-11-28's #386 (+13 MB) is the small one.
 * tests/scale-budget.test.ts checks these constants against the fixture (drift over 1 MB fails).
 */
export const CI_PEAK_P50_MB = 336;
export const CI_PEAK_SD_MB = 4.7;
/**
 * CI_PEAK_MEDIAN_SD_MB: the spread of the judged peak, the median of PEAK_COLD_STARTS starts, read from CI's judged
 * medians (2026-12-09: 3.0; below). The budget is SPREAD_SDS of it over the median (341), so noise never fails. What one
 * run catches (the judged fixture shifted by a step): +10 MB fails 15 % of runs, +12 41 %, +15 80 %, +18 94 %. The
 * 2026-12-06 budget (336.4) claimed +12 → 94 % from independent starts, and paid for it with ~1 run in 150 failing on
 * noise. A step smaller than one run's noise is peakDriftVerdict's: main's level, judged after every push to main.
 * 2026-11-28's real regression (+13 MB, one git spawn per project) failed 7 of 58 runs on one start.
 */
/*
 * 2026-12-09 re-derivation (gates-never-fail-their-own-readings): the judged median's spread is read from CI's judged
 * medians themselves, not from one start's (tests/fixtures/ci-judged-peak.txt: 151 runs of main and PRs, every attempt,
 * 2026-12-08 00:42 to 12-09 01:46 UTC; ci-peak-rss.txt: their 755 starts, median 329, SD 4.7). Starts in one run share
 * their runner: within a run they spread 3.7, and the runs' own levels spread 2.3 on top, which more starts can't
 * average away. So the judged medians spread 3.0, not medianSpreadMb's 2.4 (which takes starts as independent), and
 * 336.4 sat 2.5 SD over main: #636's verify read 337 and then 326 on the same commit (2113d5f3). Not a regression: main
 * read 322-331 those days, under the 2026-12-06 median. Main did step 328 → 333 on 2026-12-06 and back by 12-08,
 * unnoticed until runs failed at 339: peakDriftVerdict now watches main's level, as idleDriftVerdict does.
 * Earlier (2026-12-06): 210 starts, median 328, SD 4.1, judged spread 2.1 (medianSpreadMb), budget 336.4.
 */
export const CI_PEAK_MEDIAN_SD_MB = 3.0;
export const REALISTIC_PEAK_BUDGET_MB = CI_PEAK_P50_MB + SPREAD_SDS * CI_PEAK_MEDIAN_SD_MB;
/** One start's limit, for a probe that can read only one (scale-check --title-index): 4 sd of one start, 344.4. */
export const ONE_START_PEAK_MB = CI_PEAK_P50_MB + SPREAD_SDS * CI_PEAK_SD_MB;
/**
 * The peak is judged on several cold starts (peak-is-judged-on-several-cold-starts): test:scale starts the worker
 * PEAK_COLD_STARTS times on the same seed and judges the median of their peaks, each read COLD_START_WINDOW_MS after the
 * worker appears (the cold-start tick peaks 1-3 s in). One start's peak is allocator luck: 2026-11-30, one CI run's five
 * starts read 314-324 MB, as wide as the spread between runs, so the noise is per start and a median of five halves it.
 */
export const PEAK_COLD_STARTS = 5;
export const COLD_START_WINDOW_MS = 30_000;
/** The peak verdict: the cold starts' peaks and their median, judged against `budgetMb` (0: report only). */
export function peakVerdict(peaksMb, budgetMb) {
  const medianMb = Math.round(median(peaksMb));
  return { peaksMb: [...peaksMb], medianMb, over: !!budgetMb && peaksMb.length > 0 && medianMb > budgetMb };
}
/**
 * The standard deviation of the median of `k` (odd) independent cold starts, each drawn from `readings` (one start per
 * reading): exact, from the readings' own distribution (P(median <= x) = P(at least (k+1)/2 of k draws <= x)).
 */
export function medianSpreadMb(readings, k) {
  const xs = [...readings].sort((a, b) => a - b); const n = xs.length; const need = (k + 1) / 2;
  const choose = (a, b) => { let r = 1; for (let i = 1; i <= b; i++) r = r * (a - b + i) / i; return r; };
  const atMost = f => { let p = 0; for (let j = need; j <= k; j++) p += choose(k, j) * f ** j * (1 - f) ** (k - j); return p; };
  const values = [...new Set(xs)]; let prev = 0; const mass = values.map(v => { const c = atMost(xs.filter(x => x <= v).length / n); const m = c - prev; prev = c; return m; });
  const mean = values.reduce((t, v, i) => t + v * mass[i], 0);
  return Math.sqrt(values.reduce((t, v, i) => t + mass[i] * (v - mean) ** 2, 0));
}
/** How often a step of `stepMb` fails the gate: P(the median of `k` starts, each a reading plus the step, > `budgetMb`). */
export function stepFailRate(readings, stepMb, k, budgetMb) {
  const f = readings.filter(x => x + stepMb <= budgetMb).length / readings.length; const need = (k + 1) / 2;
  const choose = (a, b) => { let r = 1; for (let i = 1; i <= b; i++) r = r * (a - b + i) / i; return r; };
  let pass = 0; for (let j = need; j <= k; j++) pass += choose(k, j) * f ** j * (1 - f) ** (k - j);
  return 1 - pass;
}
/** peak-follows-main: main's latest DRIFT_WINDOW judged peaks against CI_PEAK_P50_MB (SE of their median ~1 MB: 1.25 × 3.0 / √15). */
export const PEAK_DRIFT_LIMIT_MB = 4;
export function peakDriftVerdict(judgedMb, { p50Mb = CI_PEAK_P50_MB, window = DRIFT_WINDOW, limitMb = PEAK_DRIFT_LIMIT_MB } = {}) {
  return idleDriftVerdict(judgedMb, { p50Mb, window, limitMb });
}
/**
 * test:scale's idle CPU budget (realistic seed), derived from CI's own distribution like the RSS budgets. It was a
 * typed-in 3 %. 2026-12-09: 608 CI readings of the idle window's CPU, 2026-12-04 00:25 to 12-09 01:46 UTC
 * (tests/fixtures/ci-idle-cpu.txt): every verify and publish run of main and PRs, every attempt. Median 2.0 %, SD 0.36,
 * flat by day (daily medians 1.8-2.0) and by runner (1.8-2.1): no creep. 3 % sat 2.8 SD over it, so the v2.7.4
 * publish failed on 3.2, the only reading over 3 of the 608. A settle inside the window is not the cause (runs with one:
 * mean 2.01 %, without: 1.92). SPREAD_SDS over the median: 3.44 %. What it catches (the fixture shifted): +1 point (half
 * again the idle work) fails 11 % of runs, +1.5 57 %, +2 (double) 94 %; 3 % caught +1 in half, bought by failing ~1 run
 * in 600 that changed nothing. A per-run CPU gate is coarse at either level: the readings follow main in CI's log.
 */
export const CI_CPU_P50_PCT = 2.0;
export const CI_CPU_SD_PCT = 0.36;
export const REALISTIC_CPU_BUDGET_PCT = CI_CPU_P50_PCT + SPREAD_SDS * CI_CPU_SD_PCT;
export const CPU_BUDGETS = { realistic: REALISTIC_CPU_BUDGET_PCT };
export function cpuBudgetPct(value) {
  if (value === undefined || value === null || value === "" || value === "0") return 0;
  if (Object.hasOwn(CPU_BUDGETS, value)) return CPU_BUDGETS[value];
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Unknown CPU budget "${value}": a percent or one of ${Object.keys(CPU_BUDGETS).join(", ")}`);
  return n;
}
/** A named budget for scale-check's --rss-budget: `realistic` (test:scale) or a number of MB. */
export const PEAK_BUDGETS = { realistic: REALISTIC_PEAK_BUDGET_MB };
export function peakBudgetMb(value) {
  if (value === undefined || value === null || value === "" || value === "0") return 0;
  if (Object.hasOwn(PEAK_BUDGETS, value)) return PEAK_BUDGETS[value];
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Unknown peak budget "${value}": a number of MB or one of ${Object.keys(PEAK_BUDGETS).join(", ")}`);
  return n;
}

/**
 * The busy window (test:scale --busy <s>): live's load while agents work, before the idle window. 2026-11-13 live
 * (2.0.1-beta.4, 153-PR workspace): RSS stepped 315 → 405 MB while agents were busy and never came back, with an idle
 * check passing. Each awake agent ends BUSY_TURNS_PER_MIN turns a minute between them, each with BUSY_TURN_ITEMS
 * timeline items of BUSY_ITEM_BYTES (a real turn's tool output), so the worker's turn hooks, inbox mutations and tail
 * reads run at live's rate.
 */
export const BUSY_TURNS_PER_MIN = 20;
export const BUSY_TURN_ITEMS = 30;
export const BUSY_ITEM_BYTES = 8000;
/**
 * How far the busy window's RSS may climb, last fifth's median over first fifth's. Not derived yet: test:scale:live
 * reports it (--budgets-report-only). Measured 2026-11-13 on the harness: beta.4 39, main 51, the memory fix 28–42 MB.
 * The budget PR sets it to the final build's observed growth plus the run-to-run spread, named here.
 */
export const BUSY_GROWTH_BUDGET_MB = 25;
/** The busy verdict: growth across the window (medians of its first and last fifths, so one GC spike decides nothing). */
export function busyVerdict(samplesMb, budgetMb) {
  const n = Math.max(1, Math.floor(samplesMb.length / 5));
  const firstMb = Math.round(median(samplesMb.slice(0, n))); const lastMb = Math.round(median(samplesMb.slice(-n)));
  const growthMb = lastMb - firstMb; const peakMb = Math.round(samplesMb.length ? Math.max(...samplesMb) : 0);
  return { firstMb, lastMb, growthMb, peakMb, over: !!budgetMb && growthMb > budgetMb };
}

/**
 * Memory returns after a burst (memory-returns-after-a-burst, server/memory.ts): test:scale:live's --cycles end each
 * burst (agent turns, an open app's reads, PR and check updates, an ask) with a gap, and the last gap must come back
 * to where this run's worker stood before the bursts. Enforced even with --budgets-report-only: derived, not pending.
 *
 * Judged relative to the run's own baseline, never an absolute level (`burst-return-is-judged-against-the-run`): the
 * baseline is the worker's settled RSS before the first burst (the last settle `after` its heartbeat reports, the
 * HeapSettler's own floor), and the gap is read at its lower quartile (`floorMb`), the level it settles to: about a
 * third of a gap is the minute before the settle, so its median moved with when the settle landed. 74 CI runs of
 * scale-live (2026-11-23 to 27, tests/fixtures/ci-burst-return.txt, every runner CPU): the last gap's median read
 * 219-271 MB on the same server code and failed a client-only PR at 270 against the old absolute 260; the floor over
 * the baseline read 26-58 MB (mean 37.7, sd 5.9). Harness 2026-11-16: 2.1.0-beta.2 without the settler held its gaps
 * at 320-369 MB over a ~190 MB settled floor, +130 or more. BURST_RETURN_GROWTH_MB sits between them: 17 MB over the
 * worst CI run (~3 sd) and 55 under the bug. Without a baseline (no settle reported before the bursts) the floor is
 * judged against BURST_RETURN_BUDGET_MB, the old level, now read at the floor (CI's floors: 214-257).
 */
export const BURST_RETURN_GROWTH_MB = 75;
export const BURST_RETURN_BUDGET_MB = 260;
const quantile = (xs, p) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor(p * (a.length - 1))] : 0; };
/** The pre-burst baseline: the last settle before the first burst (`s` < 0, seconds from the first burst). */
export function burstBaselineMb(settles) {
  const before = (settles ?? []).filter(x => x.s < 0 && Number.isFinite(x.after)).sort((a, b) => a.s - b.s);
  return before.length ? before[before.length - 1].after : null;
}
/**
 * The burst-return verdict: each gap's median (reported) and the last gap's floor (its lower quartile), judged as growth
 * over `baselineMb` when there is one, else against the absolute `budgetMb`. `opts` may be a number (the old absolute
 * budget, kept for --burst-return-budget).
 */
export function burstReturnVerdict(gapsMb, opts = {}) {
  const { baselineMb = null, growthBudgetMb = BURST_RETURN_GROWTH_MB, budgetMb = BURST_RETURN_BUDGET_MB } = typeof opts === "number" ? { budgetMb: opts } : opts;
  const medians = gapsMb.map(g => Math.round(median(g)));
  const last = gapsMb.length ? gapsMb[gapsMb.length - 1] : [];
  const lastMb = medians.length ? medians[medians.length - 1] : 0;
  const floorMb = Math.round(quantile(last, 0.25));
  const returnMb = baselineMb === null ? null : floorMb - baselineMb;
  const judged = last.length > 0 && (returnMb !== null ? !!growthBudgetMb : !!budgetMb);
  const over = judged && (returnMb !== null ? returnMb > growthBudgetMb : floorMb > budgetMb);
  return { gapMediansMb: medians, lastMb, floorMb, baselineMb, returnMb, growthBudgetMb, budgetMb, over };
}

/** The idle verdict: the window's median against the budget. The peak is reported, never judged. */
export function idleVerdict(samplesMb, budgetMb) {
  const medianMb = Math.round(median(samplesMb)); const peakMb = Math.round(samplesMb.length ? Math.max(...samplesMb) : 0);
  return { medianMb, peakMb, over: !!budgetMb && medianMb > budgetMb };
}

// The send phase's schedule, from the worker's own constants (tests/scale-budget.test.ts checks these copies against
// shared/send-decision.ts and shared/poll.ts, which this plain-node script can't import).
/** SETTLE_MS: a new message waits this long before it goes out on its own. */
export const SEND_SETTLE_MS = 60_000;
/** POLL_IDLE_MS: the worker reads an open PR at least once in this long. */
export const PR_READ_MS = 60_000;
/** NO_PROGRESS_CAP: a condition goes out at most this many times unchanged, then caps. */
export const SEND_ROUNDS = 2;
/** The check waits this long after an acknowledgment for the PR read that decides a resend: two read intervals. */
export const ACK_READ_MS = 2 * PR_READ_MS;
/** Slack over the worst-case schedule, for a loaded CI box. */
export const SETTLE_MARGIN_MS = 60_000;
/** Consecutive quiet polls (5 s apart) that count as settled. */
export const QUIET_POLLS = 2;

/**
 * The longest the realistic seed's sends can take, from the worker loading the seed: each round waits for a read that
 * sees the condition (≤ ACK_READ_MS), then the settle window, then goes out and the fixture acknowledges it at once;
 * after the last round, one more read finds nothing new. 2 × (120 + 60) + 120 = 480 s, plus the margin: 540 s.
 * The old bound was a literal 300 s from install, the length of a normal send phase, so a run passed or failed on
 * whether its second quiet poll landed before 300 s (2026-11-13: 4 of 4 local runs ended at 301 s).
 */
export const settleBoundMs = ({ rounds = SEND_ROUNDS, readMs = ACK_READ_MS, settleMs = SEND_SETTLE_MS, marginMs = SETTLE_MARGIN_MS } = {}) =>
  rounds * (readMs + settleMs) + readMs + marginMs;

/**
 * Where the send phase stands, from the polls so far (`atMs` since the worker loaded the seed, `open` conditions):
 * settled after QUIET_POLLS quiet polls in a row inside the bound; expired once a poll lands past the bound unsettled.
 */
export function settleState(polls, boundMs) {
  let quiet = 0;
  for (const p of polls) {
    if (p.atMs > boundMs) return { settled: false, expired: true };
    quiet = p.open ? 0 : quiet + 1;
    if (quiet >= QUIET_POLLS) return { settled: true, expired: false, atMs: p.atMs };
  }
  return { settled: false, expired: false };
}

// The busy window's tail. 2026-11-14: CI's idle requests scattered 5.3–8.7 a minute run to run (timeline 1.3–4), not
// from a change but from how much of the busy window ended inside the 90 s idle window: turns still running, their
// turn-end reads (TurnTimeline.after) and the next tick's discovery rescan. The idle window now starts drained.
/** TICK_MS (shared/poll.ts): the engine's timer tick. tests/scale-budget.test.ts checks this copy. */
export const ENGINE_TICK_MS = 15_000;
/**
 * Drained: no awake agent running, the worker read no timeline for a whole tick plus this margin, and the directory
 * re-read the busy window's events made it due (`DIRTY_REFRESH_MS`, a minute after its last read) has happened: in a
 * 90 s idle window that one re-read (6 requests on the live-sized seed) is 4 requests a minute, there or not by chance.
 */
export const DRAIN_QUIET_MS = ENGINE_TICK_MS + 5_000;
/** The longest the check waits to drain (a dirty re-read is due within a minute); past it the idle window starts anyway and the report says so. */
export const DRAIN_BOUND_MS = 120_000;

/**
 * Where the drain stands, from polls since the phase before the idle window ended (`atMs`, `running` agents, `reads`:
 * the worker's cumulative timeline reads, `lists`: its cumulative directory re-reads, `relisted`: it has listed
 * workspaces since the phase ended): settled once nothing runs and neither `reads` nor `lists` has moved for `quietMs`
 * (and, with `awaitRelist`, the directory has re-read); expired past the bound.
 */
export function drainState(polls, { quietMs = DRAIN_QUIET_MS, boundMs = DRAIN_BOUND_MS, awaitRelist = true } = {}) {
  let since = 0;
  for (let i = 0; i < polls.length; i++) {
    const p = polls[i];
    if (p.running > 0 || (i > 0 && (p.reads !== polls[i - 1].reads || p.lists !== polls[i - 1].lists))) since = p.atMs;
    if (p.running === 0 && (!awaitRelist || p.relisted !== false) && p.atMs - since >= quietMs) return { settled: true, expired: false, atMs: p.atMs };
    if (p.atMs > boundMs) return { settled: false, expired: true, atMs: p.atMs };
  }
  return { settled: false, expired: false };
}

/** DIRTY_REFRESH_MS (server/directory.ts): a dirty directory re-reads at most once a minute. tests/scale-budget.test.ts checks this copy. */
export const DIRTY_REFRESH_MS = 60_000;
/**
 * Plain test:scale's send phase ends when Follow-up's batches settle, not when the agents it sent to do: 2026-11-16
 * (#211, local) a late 7th send's turn, its turn-end reads and the directory re-read after them landed in the idle
 * window (5.3 requests a minute against 2). Nothing marks when that re-read is due, so the quiet span outlasts one: a
 * dirty directory re-reads within DIRTY_REFRESH_MS of its last read, on the next engine tick.
 */
export const SEND_DRAIN_QUIET_MS = DIRTY_REFRESH_MS + ENGINE_TICK_MS + 5_000;
/** The drain before the idle window: after a busy window, its known re-read plus a tick of quiet; after the send phase alone, a re-read's whole wait. */
export const drainPlan = ({ busyMs }) => busyMs > 0 ? { quietMs: DRAIN_QUIET_MS, awaitRelist: true } : { quietMs: SEND_DRAIN_QUIET_MS, awaitRelist: false };

/**
 * Every list pages (invariant pr-scale-lists-batch-not-throw): on the live-sized seed's big workspace (BIG_QUESTIONS
 * questions, BIG_BATCHES sent batches, BIG_PRS PRs) one read the panel makes stays under these bytes, however much
 * history it holds. follow.get carries live history plus the newest HISTORY_KEPT settled items of each kind
 * (shared/history.ts); follow.activity one PAGE.size page. Measured 2026-11-26 before paging: follow.get ~680 KB for
 * 175 questions and 400 batches. Enforced even with --budgets-report-only: a reply size isn't noise.
 */
// follow.agent-status is workspace_status: an agent tool's answer stays under TOOL_BUDGET (shared/paged.ts, 40,000).
export const PAGED_REPLY_BUDGET_BYTES = Object.freeze({ "follow.get": 400_000, "follow.activity": 60_000, "follow.agent-status": 40_000 });
export function pagedReplyVerdict(replies, budgets = PAGED_REPLY_BUDGET_BYTES) {
  const over = replies.filter(r => budgets[r.method] !== undefined && r.bytes > budgets[r.method]).map(r => `${r.method} ${r.label}: ${r.bytes} bytes, over ${budgets[r.method]}`);
  return { replies, over };
}

/**
 * Read stamps never count (invariant 140, read-stamps-never-count): while nothing a reader sees changes, the
 * workspaces feed sends an open client only read stamps, at most once per READS_PUSH_MS. Before the fix every GitHub
 * probe moved `observedAt` and the feed resent whole workspaces: 2026-11-27, live-sized seed, 342 KB every ~15 s and
 * 2 MB about once a minute (~3.4 MB a minute). A stamps-only push of the live-sized seed is ~40 KB (140 workspaces'
 * PRs), so the budget passes one a minute with room and fails at any whole-workspace churn. Enforced even with
 * --budgets-report-only: a byte count isn't noise. `events`: the feed's pushes in the idle window after its first
 * (full) answer, as { bytes, full }.
 */
export const FEED_IDLE_BUDGET_KB = 120;
/**
 * One answer of the client's follow.list poll (Paseo 0.15, no plugin subscriptions), as a feedIdleVerdict event: judged
 * on the entries it resends and the ids it removes; its stamps ride every poll by design, so they're counted apart.
 */
export function listPollEvent(out) {
  return { bytes: JSON.stringify([out?.workspaces ?? [], out?.removed ?? []]).length, readsBytes: JSON.stringify(out?.reads ?? {}).length, full: out?.full !== false };
}
/** `events`: every answer in the window, the first (full) one included; full answers count as answered, not as churn. */
export function feedIdleVerdict(events, windowMs, budgetKb = FEED_IDLE_BUDGET_KB) {
  const diffs = events.filter(e => !e.full);
  const kb = diffs.reduce((a, e) => a + e.bytes, 0) / 1024;
  const kbPerMin = Math.round(kb / Math.max(windowMs, 1) * 60_000 * 10) / 10;
  return { pushes: diffs.length, fullPushes: events.length - diffs.length, kbPerMin, maxPushKb: Math.round(Math.max(0, ...diffs.map(e => e.bytes)) / 1024), budgetKb, over: kbPerMin > budgetKb };
}
