#!/usr/bin/env node
// A fake glab for tests (FOLLOW_UP_GLAB_BIN): no GitLab account or instance is ever reached. It answers
// `glab auth status --hostname <host>` (ok for every host in the fixture) and `glab api --hostname <host> <path>` from
// FAKE_GLAB_FIXTURE, a JSON map of "<host> <path>" to a response, or {"$status": 404} for an HTTP error. A list page
// past the first that the fixture doesn't name is empty. Each call is appended to FAKE_GLAB_LOG, one line each.
import { appendFileSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const fixture = JSON.parse(readFileSync(process.env.FAKE_GLAB_FIXTURE ?? "", "utf8"));
if (process.env.FAKE_GLAB_LOG) appendFileSync(process.env.FAKE_GLAB_LOG, `${args.join(" ")}\n`);
const host = args[args.indexOf("--hostname") + 1];
if (args[0] === "auth" && args[1] === "status") process.exit(Object.keys(fixture).some(k => k.startsWith(`${host} `)) ? 0 : 1);
if (args[0] !== "api") { process.stderr.write(`fake glab: unknown command ${args[0]}\n`); process.exit(2); }
const path = args.at(-1);
const bare = path.replace(/[?&](?:per_page|page)=\d+/g, "").replace(/^([^?]*)&/, "$1?");
const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
const hit = fixture[`${host} ${path}`] ?? (page === 1 ? fixture[`${host} ${bare}`] : undefined) ?? (page > 1 ? [] : undefined);
if (hit === undefined) { process.stderr.write("glab: 404 Not Found (HTTP 404)\n"); process.exit(1); }
if (hit && typeof hit === "object" && "$status" in hit) { process.stderr.write(`glab: request failed (HTTP ${hit.$status})\n`); process.exit(1); }
process.stdout.write(JSON.stringify(hit));
