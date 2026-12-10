// tests/test-run-ends.test.ts runs this under tests/hermetic-env.mjs with HERMETIC_PROBE=ps: it says it's ready, then
// lives a few of the launcher watch's 1 s ticks and ends on its own, unless the watch stops it first.
process.stdout.write("ready\n");
setTimeout(() => { process.stdout.write("survived\n"); process.exit(0); }, 4_000);
