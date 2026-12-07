// The screenshot seed's clock only moves forward (docs/testing.md, seed-clock-only-moves-forward).
//
// Why: the seed sets the harness daemon's fake clock to each workspace's `minute` before creating it, and the worker
// ages its caches on that clock (`now - cache.at`). A clock moved back makes every such age negative, so the cache
// never expires until the clock passes it again, which at the seed's crawl (1 ms a real second) is never. 2026-12-07:
// the Catch up set seeded ny-action (minute 186), then ny-person (180), then pn-one (176); the inbox's list of Paseo's
// agents, taken at 186, never refreshed, pn-one's new agent never got a row, and the seed timed out on its flag.

/** Specs in the order the seed creates them: by `minute`, keeping the listed order for equal minutes. */
export function seedOrder(specs) {
  return specs.map((spec, i) => ({ spec, i })).sort((a, b) => a.spec.minute - b.spec.minute || a.i - b.i).map(x => x.spec);
}

/**
 * The seed's clock: `set` never moves it back. A spec whose time is behind the clock (two specs on the same minute: the
 * first one's settle step already moved a minute on) is seeded at the clock as it stands, and the move is logged.
 */
export function seedClock(setDaemonClock, log = console.log) {
  let at = -Infinity;
  return {
    get at() { return at; },
    async set(ms, what) {
      if (ms < at) { log(`[shots] seed: ${what} keeps the clock at ${new Date(at).toISOString()}, ${Math.round((at - ms) / 1000)} s past its own time (the seed clock never moves back)`); ms = at; }
      at = ms;
      await setDaemonClock(ms);
    },
  };
}
