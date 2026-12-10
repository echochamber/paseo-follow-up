// Invariant 393 (`every-person-draws-one-face`). 2026-12-10, the developer on the Pull requests page: "I noticed the gh
// users images don't show." Nothing read a person's picture: Disc drew initials only, and the stats page had its own
// initials circle. Now every drawing of a person is Disc, Disc asks the worker for the forge picture by login, and the
// initials stay whenever there is none. Fixture faces only: tiny invented PNG bytes, no real login or URL.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { register } from "node:module";
import { createElement as ce } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
import { AVATARS_PER_READ, AvatarLoader, MAX_AVATAR_BYTES, avatarKey, parseAvatarKey } from "../shared/avatars";
import { AVATARS_KEPT, AVATAR_KEPT_BYTES, AVATAR_MISS_MS, Avatars } from "../server/avatars";

const root = join(import.meta.dirname, "..");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3]);
const FACE = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;

test("an avatar key names the forge and the login; teams and ghosts have none", () => {
  assert.equal(avatarKey("example/app", "dana-acme"), "github.com/dana-acme");
  assert.equal(avatarKey(null, "helper-bot[bot]"), "github.com/helper-bot[bot]");
  assert.equal(avatarKey("gitlab.example.com/group/app", "rio.q"), "gitlab.example.com/rio.q");
  assert.equal(avatarKey("example/app", "@example/backend"), null);
  assert.equal(avatarKey("example/app", "ghost"), null);
  assert.equal(avatarKey("example/app", "../x"), null);
  assert.deepEqual(parseAvatarKey("gitlab.example.com/rio.q"), { host: "gitlab.example.com", login: "rio.q" });
  assert.equal(parseAvatarKey("github.com/a/../b"), null);
});

test("the worker reads each picture once, from the forge's own host, and any failure is null", async () => {
  const fetched: string[] = [];
  let now = 1_000;
  const reply: Record<string, () => Response | Promise<Response>> = {
    "dana-acme": () => new Response(PNG),
    "text-acme": () => new Response("<html>not a picture</html>"),
    "big-acme": () => new Response(new Uint8Array(MAX_AVATAR_BYTES + 1).fill(1)),
    "gone-acme": () => new Response("", { status: 404 }),
    "down-acme": () => { throw new TypeError("fetch failed"); },
  };
  const avatars = new Avatars({
    now: () => now, githubBase: "https://avatars.githubusercontent.com",
    fetch: (async (url: string) => { fetched.push(url); const login = decodeURIComponent(new URL(url).pathname.slice(1)); return (reply[login] ?? reply[new URL(url).pathname.split("/").pop()!] ?? (() => new Response(PNG)))(); }) as typeof fetch,
    gitlabAvatarUrl: async (host, login) => login === "rio.q" ? `https://${host}/uploads/user/avatar/7/rio.png` : login === "elsewhere" ? "https://tracker.example.net/x.png" : null,
  });
  const got = await avatars.read(["github.com/dana-acme", "github.com/text-acme", "github.com/big-acme", "github.com/gone-acme", "github.com/down-acme", "gitlab.example.com/rio.q", "gitlab.example.com/elsewhere", "gitlab.example.com/nobody", "not a key"]);
  assert.equal(got["github.com/dana-acme"], FACE);
  for (const k of ["github.com/text-acme", "github.com/big-acme", "github.com/gone-acme", "github.com/down-acme", "gitlab.example.com/elsewhere", "gitlab.example.com/nobody", "not a key"]) assert.equal(got[k], null, k);
  assert.match(String(got["gitlab.example.com/rio.q"]), /^data:image\/png;base64,/);
  assert.ok(fetched.every(u => u.startsWith("https://avatars.githubusercontent.com/") || u.startsWith("https://gitlab.example.com/")), "only the forge's own hosts are fetched");
  assert.ok(!fetched.some(u => u.includes("tracker.example.net")), "a GitLab avatar on another host is never fetched");
  const count = fetched.length;
  await avatars.read(["github.com/dana-acme", "github.com/down-acme"]);
  assert.equal(fetched.length, count, "a picture and a miss are kept: no fetch per draw");
  now += AVATAR_MISS_MS + 1;
  await avatars.read(["github.com/down-acme"]);
  assert.equal(fetched.length, count + 1, "a miss is asked again after its window");
});

test("the worker's cache is bounded", async () => {
  const avatars = new Avatars({ githubBase: "https://avatars.githubusercontent.com", fetch: (async () => new Response(PNG)) as typeof fetch });
  for (let i = 0; i < AVATARS_KEPT + 50; i += 50) await avatars.read(Array.from({ length: 50 }, (_, j) => `github.com/user-${i + j}`));
  assert.ok((avatars as unknown as { kept: Map<string, unknown> }).kept.size <= AVATARS_KEPT);
});

test("the worker's pictures fit a memory budget, the oldest dropped first", async () => {
  // A self-hosted GitLab may ignore `width=`: 500 full-size pictures as data: URLs would be ~170 MB in the worker.
  assert.equal(MAX_AVATAR_BYTES, 64 * 1024);
  const big = new Uint8Array(MAX_AVATAR_BYTES); big.set(PNG);
  let fetches = 0;
  const avatars = new Avatars({ githubBase: "https://avatars.githubusercontent.com", fetch: (async () => { fetches++; return new Response(big); }) as typeof fetch });
  const keys = Array.from({ length: 200 }, (_, i) => `github.com/big-${i}`);
  for (let i = 0; i < keys.length; i += 20) await avatars.read(keys.slice(i, i + 20));
  const kept = (avatars as unknown as { kept: Map<string, { value: Promise<string | null> }> }).kept;
  const held = await Promise.all([...kept.values()].map(e => e.value));
  const bytes = held.reduce((n, v) => n + (v?.length ?? 0), 0);
  assert.ok(bytes <= AVATAR_KEPT_BYTES, `${bytes} bytes kept, budget ${AVATAR_KEPT_BYTES}`);
  assert.ok(kept.size >= 64, "the budget still holds a page of faces");
  assert.ok(kept.has(keys.at(-1)!) && !kept.has(keys[0]!), "the oldest picture is dropped first");
  const count = fetches;
  await avatars.read([keys.at(-1)!]);
  assert.equal(fetches, count, "a kept picture is not fetched again");
});

test("the client asks in batches, once per key, and a failed read keeps the initials", async () => {
  const reads: string[][] = [];
  let fail = false;
  const loader = new AvatarLoader(async keys => { reads.push(keys); if (fail) throw new Error("worker away"); return Object.fromEntries(keys.map(k => [k, k.endsWith("-none") ? null : FACE])); }, () => 0, 0);
  const keys = Array.from({ length: AVATARS_PER_READ + 5 }, (_, i) => `github.com/p${i}`);
  for (const k of keys) assert.equal(loader.get(k), null);
  for (const k of keys) loader.get(k);
  await loader.flush();
  assert.deepEqual(reads.map(r => r.length), [AVATARS_PER_READ, 5], "two reads for 105 keys, each key once");
  assert.equal(loader.get("github.com/p0"), FACE);
  loader.broken("github.com/p0");
  assert.equal(loader.get("github.com/p0"), null, "a picture that won't draw falls back to the initials");
  fail = true; loader.get("github.com/later"); await loader.flush();
  assert.equal(loader.get("github.com/later"), null);
});

test("every drawing of a person is Disc, and every Disc names its login and forge", () => {
  const dir = join(root, "client");
  for (const f of readdirSync(dir).filter(f => f.endsWith(".tsx"))) {
    const src = readFileSync(join(dir, f), "utf8");
    assert.ok(!/\binitials\(/.test(src) || f === "pr-detail.tsx", `${f} draws initials of its own; draw Disc`);
    for (const m of src.matchAll(/<Disc\b[^>]*>/g)) assert.match(m[0], /\blogin=\{[^}]+\}[^>]*\brepo=\{[^}]+\}/, `${f}: ${m[0]}`);
  }
  const detail = readFileSync(join(dir, "pr-detail.tsx"), "utf8");
  assert.equal(detail.match(/\binitials\(/g)?.length, 1, "initials are drawn in Disc only");
});

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Rendered = { root: { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { rpc } = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown } };

test("Disc draws the picture over the initials, and the initials alone when it fails", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rpc.reply = (name, input) => name === "follow.avatars" ? { avatars: Object.fromEntries((input as { keys: string[] }).keys.map(k => [k, FACE])) } : null;
  const { Disc } = await import("../client/pr-detail");
  const { faces } = await import("../client/face");
  const colors = new Proxy({}, { get: () => "#888888" });
  const client = testQueryClient();
  let r!: Rendered;
  const el = (props: Record<string, unknown>) => ce(QueryClientProvider, { client }, ce(Disc as never, { theme: { colors }, name: "Dana Acme", size: 20, ...props } as never));
  await act(async () => { r = create(el({ login: "dana-acme", repo: "example/app" })); });
  await act(async () => { await faces.flush(); });
  const images = () => r.root.findAll(n => n.type === "Image");
  const initials = () => r.root.findAll(n => n.type === "Text" && n.children.includes("DA"));
  assert.equal(images().length, 1); assert.equal(images()[0]!.props.source.uri, FACE);
  assert.equal(initials().length, 1, "the initials stay under the picture");
  await act(async () => { images()[0]!.props.onError(); });
  assert.equal(images().length, 0, "a picture that fails to draw leaves the initials");
  await act(() => r.unmount());
  await act(async () => { r = create(el({ login: "@example/backend", repo: "example/app", team: true })); });
  await act(async () => { await faces.flush(); });
  assert.equal(images().length, 0, "a team never draws a picture");
  await act(() => r.unmount());
  client.clear();
});
