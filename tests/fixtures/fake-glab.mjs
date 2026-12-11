#!/usr/bin/env node
// A fake glab for tests (FOLLOW_UP_GLAB_BIN): no GitLab account or instance is ever reached. It behaves like glab
// 1.132.0 where Follow-up relies on it: `glab api [--hostname <host>] <path>` (the host from GITLAB_HOST without
// --hostname; --hostname refuses a host with a port), and `glab auth status --hostname <host>` (exit 0 for a host in
// the fixture, else 1). Answers come from FAKE_GLAB_FIXTURE, a JSON map of "<host> <path>" to a response, or
// {"$status": 404, "message": "..."} for an HTTP error: glab prints the error body on stdout, `glab: <message> (HTTP
// <status>)` on stderr, and exits 1. A list page past the first that the fixture doesn't name is empty. Each call is
// appended to FAKE_GLAB_LOG, one line each. While the file FAKE_GLAB_RATE_LIMIT names exists, every api call is refused
// the way glab 1.132.0 shows GitLab.com's rate limit: `glab: HTTP 429` on stderr (no message, no Retry-After), exit 1.
// A `glab api --method …` write the fixture doesn't name succeeds with `{}`, except `PUT …/merge`, which answers the way
// GitLab does: the MR waiting with auto-merge on when the call asked for it (`-F auto_merge=true`), else merged.
// A "<host> <METHOD> <path>" entry answers that method only (a POST to a list path, say), before the plain one. A
// `--input <file>` body is logged on the next line as `  input: <body>`, and a `--form file=@<path>` as
// `  form: <name> <bytes> bytes <first 120 chars>`, so tests read exactly what was sent. {"$file": "<path>"} answers with
// that file's raw bytes (an upload GitLab serves as it was stored, not JSON); {"$next": "id"} answers {"id": n}, n counting
// up from 1 across calls (kept beside FAKE_GLAB_LOG), as GitLab numbers each draft note it makes.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
// glab 1.132.0 warns on stderr, ahead of anything else, when the deprecated NO_PROMPT is set.
if (process.env.NO_PROMPT) process.stderr.write("DEPRECATION WARNING: The environment variable NO_PROMPT has been deprecated and will be removed in future releases. Use GLAB_NO_PROMPT instead.\n");
const fixture = JSON.parse(readFileSync(process.env.FAKE_GLAB_FIXTURE ?? "", "utf8"));
if (process.env.FAKE_GLAB_LOG) appendFileSync(process.env.FAKE_GLAB_LOG, `${args.join(" ")}${process.env.GITLAB_HOST ? ` [GITLAB_HOST=${process.env.GITLAB_HOST}]` : ""}\n`);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (process.env.FAKE_GLAB_LOG && flag("--input")) appendFileSync(process.env.FAKE_GLAB_LOG, `  input: ${readFileSync(flag("--input"), "utf8")}\n`);
if (process.env.FAKE_GLAB_LOG && flag("--form")?.startsWith("file=@")) {
  const file = flag("--form").slice(6); const bytes = readFileSync(file);
  appendFileSync(process.env.FAKE_GLAB_LOG, `  form: ${file.split("/").at(-1)} ${bytes.length} bytes ${bytes.toString("utf8", 0, 120).replace(/\n/g, " ")}\n`);
}
const at = args.indexOf("--hostname");
const host = at >= 0 ? args[at + 1] : process.env.GITLAB_HOST || "gitlab.com";
if (args[0] === "auth" && args[1] === "status") process.exit(Object.keys(fixture).some(k => k.startsWith(`${host} `)) ? 0 : 1);
// FAKE_GLAB_HANG (ms): sleep that long before answering, for a write's timeout.
if (process.env.FAKE_GLAB_HANG) await new Promise(r => setTimeout(r, Number(process.env.FAKE_GLAB_HANG)));
// The rate limit refuses writes (`mr update`, `api --method …`) the same way as reads.
if (args[0] !== "auth" && process.env.FAKE_GLAB_RATE_LIMIT && existsSync(process.env.FAKE_GLAB_RATE_LIMIT)) { process.stdout.write("Retry later\n"); process.stderr.write("glab: HTTP 429\n"); process.exit(1); }
// Writes: `glab mr merge|update <iid> --repo <project URL> …`. The fixture's "<host> mr <merge|update> <iid>" entry is
// the answer ({"$status": n, "message"} refuses it, the way glab 1.132.0 prints a refusal); without one it succeeds.
if (args[0] === "mr" && (args[1] === "merge" || args[1] === "update")) {
  const repoUrl = args[args.indexOf("--repo") + 1] ?? "";
  const mrHost = /^https?:\/\/([^/]+)\//.exec(repoUrl)?.[1] ?? host;
  const answer = fixture[`${mrHost} mr ${args[1]} ${args[2]}`];
  if (answer && typeof answer === "object" && "$status" in answer) { const message = answer.message ?? `${answer.$status} Error`; process.stdout.write(JSON.stringify({ message })); process.stderr.write(`glab: ${message} (HTTP ${answer.$status})\n`); process.exit(1); }
  process.stdout.write(typeof answer === "string" ? answer : `${args[1] === "merge" ? "✓ Merged" : "- Updated"} !${args[2]}\n`);
  process.exit(0);
}
if (args[0] !== "api") { process.stderr.write(`fake glab: unknown command ${args[0]}\n`); process.exit(2); }
if (at >= 0 && host.includes(":")) { process.stderr.write("\n   ERROR  \n\n  error parsing --hostname: invalid hostname.\n\n"); process.exit(1); }
const path = args.at(-1);
const bare = path.replace(/[?&](?:per_page|page)=\d+/g, "").replace(/^([^?]*)&/, "$1?");
const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
const method = flag("--method");
const hit = (method ? fixture[`${host} ${method} ${path}`] : undefined) ?? fixture[`${host} ${path}`] ?? (page === 1 ? fixture[`${host} ${bare}`] : undefined) ?? (page > 1 ? [] : undefined);
// `-i` (glab api --include): the status line and headers first, then a blank line. FAKE_GLAB_RATE names a JSON file
// {limit, remaining, reset} sent as RateLimit-Limit/-Remaining/-Reset (gitlab.com's shape); without it, no RateLimit
// headers (a self-managed host that sends none).
const include = args.includes("-i") || args.includes("--include");
const head = status => {
  if (!include) return "";
  const rate = process.env.FAKE_GLAB_RATE && existsSync(process.env.FAKE_GLAB_RATE) ? JSON.parse(readFileSync(process.env.FAKE_GLAB_RATE, "utf8")) : null;
  const lines = [`HTTP/2.0 ${status} ${status === 200 ? "OK" : "Error"}`, "Content-Type: application/json"];
  if (rate) lines.push("Ratelimit-Name: burst_traffic_per_user", `Ratelimit-Limit: ${rate.limit}`, `Ratelimit-Observed: ${rate.limit - rate.remaining}`, `Ratelimit-Remaining: ${rate.remaining}`, `Ratelimit-Reset: ${rate.reset}`);
  return lines.join("\r\n") + "\r\n\r\n";
};
const fail = (status, message) => { process.stdout.write(head(status) + JSON.stringify({ message })); process.stderr.write(`glab: ${message} (HTTP ${status})\n`); process.exit(1); };
if (hit === undefined && args.includes("--method") && args[args.indexOf("--method") + 1] === "PUT" && /\/merge$/.test(path)) {
  const auto = args.includes("auto_merge=true");
  process.stdout.write(JSON.stringify({ state: auto ? "opened" : "merged", merge_when_pipeline_succeeds: auto, auto_merge_enabled: auto }));
  process.exit(0);
}
if (hit === undefined && args.includes("--method")) { process.stdout.write("{}"); process.exit(0); }
if (hit === undefined) fail(404, "404 Not Found");
if (hit && typeof hit === "object" && "$status" in hit) fail(hit.$status, hit.message ?? `${hit.$status} Error`);
if (hit && typeof hit === "object" && "$next" in hit) {
  const seq = `${process.env.FAKE_GLAB_LOG ?? "/tmp/fake-glab"}.seq`;
  const n = (existsSync(seq) ? Number(readFileSync(seq, "utf8")) : 0) + 1; writeFileSync(seq, String(n));
  process.stdout.write(head(200) + JSON.stringify({ [hit.$next]: n })); process.exit(0);
}
if (hit && typeof hit === "object" && "$file" in hit) { process.stdout.write(Buffer.concat([Buffer.from(head(200)), readFileSync(hit.$file)])); process.exit(0); }
process.stdout.write(head(200) + JSON.stringify(hit, null, 2));
