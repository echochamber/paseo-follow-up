// one-link-opener (AGENTS.md invariant 160). Links open in the system browser, which is right, except a page served on
// the daemon host's loopback (`http://localhost:8787` in an Action's text): only Paseo's own browser reaches it, by
// tunnelling through the daemon. Paseo 0.18's desktop app gives screens and panels `navigation.openBrowser`; a loopback
// link opens there, in the workspace it belongs to. One opener decides it for every link in Follow-up.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isLoopbackUrl, linkTarget } from "../shared/link-open";

register("./support/native/hooks.mjs", import.meta.url);
const { openLink, registerBrowser } = await import("../client/open-link");
const { opened } = await import("./support/native/plugin-client.mjs" as string) as { opened: string[] };

test("loopback is localhost, *.localhost, 127.0.0.0/8, [::1] and 0.0.0.0, over http(s)", () => {
  for (const url of ["http://localhost:8787", "http://localhost", "https://LOCALHOST:3000/a?b=1", "http://app.localhost:5173/", "http://127.0.0.1:8787/x", "http://127.4.5.6", "http://[::1]:8080/", "http://0.0.0.0:3000", "http://localhost.:8787"])
    assert.equal(isLoopbackUrl(url), true, url);
  for (const url of ["https://github.com/example/app/pull/1", "http://localhost.example.com", "http://mylocalhost:80", "http://128.0.0.1", "http://10.0.0.5:8787", "http://127.0.0.256", "ftp://localhost/x", "file:///home/user/x.html", "localhost:8787", "not a url", "http://[::2]/"])
    assert.equal(isLoopbackUrl(url), false, url);
});

test("Paseo's browser only for a loopback link with a workspace on a host that has one", () => {
  assert.equal(linkTarget("http://localhost:8787", { workspaceId: "ws1", paseoBrowser: true }), "paseo");
  assert.equal(linkTarget("http://localhost:8787", { workspaceId: null, paseoBrowser: true }), "system", "no workspace");
  assert.equal(linkTarget("http://localhost:8787", { workspaceId: "ws1", paseoBrowser: false }), "system", "phone, web or an older host");
  assert.equal(linkTarget("https://github.com/example/app/pull/1", { workspaceId: "ws1", paseoBrowser: true }), "system", "not loopback");
});

test("openLink: a registered browser takes loopback links in their workspace; everything else goes to the system browser", async () => {
  const calls: unknown[] = [];
  opened.length = 0;
  // A phone's navigation has no openBrowser: nothing registers, every link opens as before.
  const none = registerBrowser({ openAgent() {}, openWorkspace() {} }, "host-a");
  await openLink("http://localhost:8787", { workspaceId: "ws1" });
  assert.deepEqual(opened, ["http://localhost:8787"]);
  none();
  const off = registerBrowser({ openAgent() {}, openWorkspace() {}, openBrowser: (input: unknown) => calls.push(input) }, "host-a");
  await openLink("http://localhost:8787/report", { workspaceId: "ws1" });
  await openLink("http://localhost:8787/report");
  await openLink("https://github.com/example/app/pull/7", { workspaceId: "ws1" });
  assert.deepEqual(calls, [{ url: "http://localhost:8787/report", workspaceId: "ws1", serverId: "host-a" }]);
  assert.deepEqual(opened, ["http://localhost:8787", "http://localhost:8787/report", "https://github.com/example/app/pull/7"]);
  off();
  await openLink("http://localhost:8787/report", { workspaceId: "ws1" });
  assert.equal(calls.length, 1, "unregistered when the surface unmounts");
});

// The class fix: nothing else opens a URL, so a new link can't skip the rule.
const OPENERS = /\bopenExternalUrl\b|Linking\.openURL|window\.open\s*\(|\bopenBrowser\b/;
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.(tsx?|mjs)$/.test(e.name) ? [join(dir, e.name)] : []);
}
test("one-link-opener: only client/open-link.ts opens a URL", () => {
  const root = join(import.meta.dirname, "..");
  const offenders = [...files(join(root, "client")), join(root, "index.client.tsx")]
    .filter(f => !f.endsWith(join("client", "open-link.ts")))
    .filter(f => readFileSync(f, "utf8").split("\n").some(line => !/^\s*(\/\/|\*)/.test(line) && OPENERS.test(line)))
    .map(f => f.slice(root.length + 1));
  assert.deepEqual(offenders, [], "open links through openLink / useOpenLink (client/open-link.ts)");
});
