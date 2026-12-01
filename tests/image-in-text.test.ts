// an-image-in-text-is-never-its-link (AGENTS.md invariant 185). 2026-11-29, after #409: a developer message that carried
// an attached image showed `![Image](file:///tmp/paseo-attachments-<random>/<hash>.png)` as raw text in the Chat
// section, because shared/markdown.ts had no image syntax: the link rule refused the file:// source and left it all
// literal, and plain RichText printed it raw too. These check the parser, RichText (markdown mode and not) under the
// phone's rules, and the one read that draws an attachment's thumbnail: follow.attachment-image refuses every other path.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register } from "node:module";
import { createElement as ce } from "react";
import { hasImage, imagesAsWords, markdownPlain, parseInline, parseMarkdown } from "../shared/markdown";
import { attachmentImagePath, NOT_AN_ATTACHMENT } from "../shared/images";
import { readAttachmentImage } from "../server/image-store";
import { rm } from "./support/store-temp-dir";

const HASH = "a".repeat(64);
// Paseo's own forms (packages/server/src/server/agent/providers/provider-image-output.test.ts).
const PASEO_FORMS = [
  `/tmp/paseo-attachments/${HASH}.png`,
  `/tmp/paseo-attachments-a1B2c3/${HASH}.png`,
  `/tmp/paseo-attachments/user-1000/${HASH}.png`,
  `/var/folders/x/paseo-attachments/${HASH}.webp`,
  `file:///tmp/paseo-attachments-xY12zq/${HASH}.png`,
  `file:///C:/Users/me/AppData/Local/Temp/paseo-attachments/${HASH}.png`,
  `C:\\Users\\me\\AppData\\Local\\Temp\\paseo-attachments\\${HASH}.png`,
];

// ---------- the parser ----------

test("an image is a span for any source: its alt with the source, never the raw link", () => {
  const msg = `Here is the bug ![Image](file:///tmp/paseo-attachments-xY12zq/${HASH}.png) on checkout.`;
  assert.deepEqual(parseInline(msg), [{ text: "Here is the bug " }, { text: "Image", image: `file:///tmp/paseo-attachments-xY12zq/${HASH}.png` }, { text: " on checkout." }]);
  assert.deepEqual(parseInline("![](https://example.com/a(1).png \"t\")"), [{ text: "Image", image: "https://example.com/a(1).png" }], "no alt reads Image; a title is dropped");
  // Paseo escapes a Windows path's backslashes and a ) in the source.
  assert.deepEqual(parseInline(`![shot](C:\\\\Temp\\\\paseo-attachments\\\\${HASH}.png)`), [{ text: "shot", image: `C:\\Temp\\paseo-attachments\\${HASH}.png` }]);
  assert.deepEqual(parseInline("\\![not](an-image.png)"), [{ text: "![not](an-image.png)" }], "an escaped ! stays text");
  assert.equal(markdownPlain(parseMarkdown(msg)), "Here is the bug Image on checkout.");
  assert.equal(imagesAsWords(msg), "Here is the bug Image on checkout.");
  assert.ok(hasImage(msg) && !hasImage("a ![b] c") && !hasImage("\\![x](y)"));
  const [list] = parseMarkdown("- see ![Image](/tmp/x.png)\n  and more") as { kind: "list"; items: { spans: { image?: string }[] }[] }[];
  assert.ok(list!.items[0]!.spans.some(s => s.image === "/tmp/x.png"), "a wrapped list item keeps its image");
});

test("the attachment shape: Paseo's forms only", () => {
  for (const f of PASEO_FORMS) assert.ok(attachmentImagePath(f), f);
  for (const bad of [
    "/etc/passwd", "/home/user/.ssh/id_rsa", `/tmp/paseo-attachments/${HASH}.svg`, `/tmp/paseo-attachments/notes.png`,
    `/tmp/paseo-attachments/../../etc/${HASH}.png`, `/tmp/paseo-attachments/a/b/${HASH}.png`, `/tmp/paseo-attachments/cache/${HASH}.png`, `./paseo-attachments/${HASH}.png`,
    `/tmp/not-paseo-attachments/${HASH}.png`, `file://host/share/paseo-attachments/${HASH}.png`, `https://example.com/paseo-attachments/${HASH}.png`,
    `/tmp/paseo-attachments/${HASH}.png\0.txt`, `file:///tmp/paseo-attachments/%2e%2e/${HASH}.png`,
  ]) assert.equal(attachmentImagePath(bad), null, bad);
});

// ---------- follow.attachment-image: the read ----------

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");

// Each case gets its own temp root (`readAttachmentImage`'s `tempRoot`, the OS temp dir in production).
async function inTemp(run: (temp: string, folder: string) => Promise<void>) {
  const temp = await mkdtemp(join(tmpdir(), "fu-temp-"));
  try { const folder = join(temp, "paseo-attachments-t3st01"); await mkdir(folder); await run(temp, folder); }
  finally { await rm(temp, { recursive: true, force: true }); }
}

test("follow.attachment-image reads Paseo's attachment forms in the temp dir: a file URI, a path, the user-<uid> folder", async () => {
  await inTemp(async (temp, folder) => {
    const good = join(folder, `${HASH}.png`); await writeFile(good, PNG);
    for (const src of [`file://${good}`, good]) {
      const out = await readAttachmentImage(src, temp);
      assert.equal(out.mimeType, "image/png");
      assert.equal(Buffer.from(out.data, "base64").compare(PNG), 0);
    }
    await mkdir(join(temp, "paseo-attachments", "user-1000"), { recursive: true });
    const user = join(temp, "paseo-attachments", "user-1000", `${HASH}.png`); await writeFile(user, PNG);
    assert.equal((await readAttachmentImage(user, temp)).mimeType, "image/png");
  });
});

test("refused: traversal", async () => {
  await inTemp(async (temp, folder) => {
    await writeFile(join(temp, `${HASH}.png`), PNG);
    await assert.rejects(readAttachmentImage(`${folder}/../${HASH}.png`, temp), { message: NOT_AN_ATTACHMENT });
    await assert.rejects(readAttachmentImage(`file://${folder}/%2e%2e/${HASH}.png`, temp), { message: NOT_AN_ATTACHMENT });
  });
});

test("refused: a symlink that resolves outside an attachment folder (the file or the folder)", async () => {
  await inTemp(async (temp, folder) => {
    const outside = await mkdtemp(join(tmpdir(), "fu-out-"));
    try {
      const secret = join(outside, `${HASH}.png`); await writeFile(secret, PNG);
      await symlink(secret, join(folder, `${"d".repeat(64)}.png`));
      await assert.rejects(readAttachmentImage(join(folder, `${"d".repeat(64)}.png`), temp), { message: NOT_AN_ATTACHMENT });
      await symlink(outside, join(temp, "paseo-attachments-linked"));
      await assert.rejects(readAttachmentImage(join(temp, "paseo-attachments-linked", `${HASH}.png`), temp), { message: NOT_AN_ATTACHMENT });
    } finally { await rm(outside, { recursive: true, force: true }); }
  });
});

test("refused: the wrong folder (outside the temp dir, nested deeper, another subfolder, another name)", async () => {
  await inTemp(async (temp) => {
    for (const dir of [join(temp, "deeper", "paseo-attachments-x1"), join(temp, "paseo-attachments", "cache"), join(temp, "not-paseo-attachments")]) {
      await mkdir(dir, { recursive: true });
      const f = join(dir, `${HASH}.png`); await writeFile(f, PNG);
      await assert.rejects(readAttachmentImage(f, temp), { message: NOT_AN_ATTACHMENT }, dir);
    }
    const other = await mkdtemp(join(tmpdir(), "fu-elsewhere-"));
    try {
      await mkdir(join(other, "paseo-attachments-x2"));
      const f = join(other, "paseo-attachments-x2", `${HASH}.png`); await writeFile(f, PNG);
      await assert.rejects(readAttachmentImage(f, temp), { message: NOT_AN_ATTACHMENT }, "a Paseo-shaped folder outside the temp dir");
    } finally { await rm(other, { recursive: true, force: true }); }
    await assert.rejects(readAttachmentImage("/etc/passwd", temp), { message: NOT_AN_ATTACHMENT });
  });
});

test("refused: the wrong extension (not an image type, or not the bytes' type)", async () => {
  await inTemp(async (temp, folder) => {
    for (const name of [`${HASH}.svg`, `${HASH}.txt`, `${HASH}`]) {
      await writeFile(join(folder, name), PNG);
      await assert.rejects(readAttachmentImage(join(folder, name), temp), { message: NOT_AN_ATTACHMENT }, name);
    }
    await writeFile(join(folder, `${HASH}.gif`), PNG);
    await assert.rejects(readAttachmentImage(join(folder, `${HASH}.gif`), temp), { message: NOT_AN_ATTACHMENT }, "PNG bytes named .gif");
  });
});

test("refused: bytes that aren't an image", async () => {
  await inTemp(async (temp, folder) => {
    await writeFile(join(folder, `${HASH}.png`), "#!/bin/sh\necho not an image\n");
    await assert.rejects(readAttachmentImage(join(folder, `${HASH}.png`), temp), /Only PNG, JPEG, GIF and WebP images/);
  });
});

test("refused: over 5 MB", async () => {
  await inTemp(async (temp, folder) => {
    await writeFile(join(folder, `${HASH}.png`), Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]));
    await assert.rejects(readAttachmentImage(join(folder, `${HASH}.png`), temp), /the most is 5 MB/);
  });
});

test("a cleared attachment says it's gone", async () => {
  await inTemp(async (temp, folder) => {
    await assert.rejects(readAttachmentImage(join(folder, `${"e".repeat(64)}.png`), temp), /gone/);
  });
});

test("follow.attachment-image is wired: a contract, a handler, a parity exemption", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = (f: string) => readFile(join(import.meta.dirname, "..", f), "utf8");
  assert.match(await src("shared/contracts.ts"), /attachmentImageRpc = defineRpc\(\{ name: "follow.attachment-image"/);
  assert.match(await src("index.server.ts"), /handle\(rpc\.attachmentImageRpc, async \(\{ src \}\) => readAttachmentImage\(src\)\)/);
  assert.match(await src("server/agent-parity.ts"), /"follow.attachment-image": \{ exempt:/);
});

// ---------- RichText, under the phone's rules ----------

register("./support/native/hooks.mjs", import.meta.url);
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));
type Node = { type: unknown; props: Record<string, unknown>; children: (Node | string)[] };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] }; toJSON(): unknown }; act: (f: () => Promise<void>) => Promise<void> };
const { RichText } = await import("../client/rich-text");
const { rpc, rpcCalls } = await import("./support/native/plugin-client.mjs" as string) as { rpc: { reply: (name: string, input: unknown) => unknown }; rpcCalls: { name: string; input: unknown }[] };
const colors = new Proxy({}, { get: () => "#888888" }) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(text: string, props: Record<string, unknown> = {}) {
  let r: ReturnType<typeof create> | undefined; let error: unknown = null;
  const orig = console.error; console.error = () => {};
  try { await act(async () => { r = create(createElement(RichText, props, text)); }); await act(async () => { await new Promise(res => setTimeout(res, 0)); }); } catch (e) { error = e; } finally { console.error = orig; }
  assert.equal(error, null, `crashed: ${(error as Error)?.message}`);
  const strings: string[] = [];
  const walk = (j: unknown) => { if (typeof j === "string") strings.push(j); else if (j && typeof j === "object") { const n = j as { children?: unknown[] }; for (const c of n.children ?? []) walk(c); if (Array.isArray(j)) for (const c of j) walk(c); } };
  walk(r!.toJSON());
  return { r: r!, text: strings.join("") };
}
const msg = `The checkout bug: ![Image](file:///tmp/paseo-attachments-xY12zq/${HASH}.png) see?`;
const images = (r: Awaited<ReturnType<typeof render>>["r"]) => r.root.findAll(n => n.type === "Image");

test("every RichText draws an attachment as a thumbnail through the read, never the raw link", async () => {
  rpc.reply = (name, input) => name === "follow.attachment-image" ? { mimeType: "image/png", data: PNG.toString("base64"), input } : {};
  for (const props of [{ markdown: colors }, {}]) {
    rpcCalls.length = 0;
    const { r, text } = await render(msg, props);
    assert.ok(!text.includes("paseo-attachments") && !text.includes("!["), `${JSON.stringify(Object.keys(props))}: no raw link: ${text}`);
    assert.ok(text.includes("The checkout bug:") && text.includes("see?"), "the words around it stay");
    assert.deepEqual(rpcCalls.map(c => c.name), ["follow.attachment-image"].slice(0, rpcCalls.length), "only the attachment read");
    const imgs = images(r);
    assert.equal(imgs.length, 1, "one thumbnail");
    assert.match(String((imgs[0]!.props.source as { uri: string }).uri), /^data:image\/png;base64,/);
    assert.ok(r.root.findAll(n => n.props.accessibilityLabel === "View image" && typeof n.props.onPress === "function").length, "a thumbnail opens the viewer");
  }
});

test("a clamped or inert line, a failed read, a remote image and another path are a quiet chip", async () => {
  rpc.reply = () => { throw new Error("That image is gone."); };
  for (const [name, text, props] of [
    ["a failed read", msg.replace(HASH, "f".repeat(64)), { markdown: colors }],
    ["a two-line clamp", msg, { markdown: colors, numberOfLines: 2 }],
    ["inert", msg, { plain: true }],
    ["another local path", "see ![Image](/home/user/shot.png)", {}],
  ] as const) {
    const out = await render(text, props);
    assert.ok(!out.text.includes("![") && !out.text.includes("/home/user") && !out.text.includes("paseo-attachments"), `${name}: ${out.text}`);
    assert.ok(out.text.includes("Image"), `${name}: the chip says Image`);
    assert.equal(images(out.r).length, 0, `${name}: no thumbnail`);
  }
  rpcCalls.length = 0;
  const remote = await render("Logo: ![the new logo](https://example.com/logo.png)", { markdown: colors });
  assert.ok(remote.text.includes("the new logo") && !remote.text.includes("example.com"), "the alt text, not the URL");
  assert.equal(images(remote.r).length, 0, "a remote image is never loaded in place");
  assert.equal(rpcCalls.length, 0, "and never read through the host");
  assert.ok(remote.r.root.findAll(n => n.props.accessibilityRole === "link" && n.props.accessibilityLabel === "Open image: the new logo").length, "its chip opens it in the browser");
});

test("a clamped message with an image shows it whole, with no '…' or Show more that only stands for the image", async () => {
  const { overflows } = await import("../shared/turn-clamp");
  const short = `Here it is.\n\n![Image](file:///tmp/paseo-attachments-xY12zq/${"9".repeat(64)}.png)`;
  assert.equal(overflows(short, 4), false, "the path never counts as lines (Show more stays away)");
  rpc.reply = () => ({ mimeType: "image/png", data: PNG.toString("base64") });
  const { r, text } = await render(short, { markdown: colors, numberOfLines: 4 });
  assert.equal(images(r).length, 1, "the thumbnail is drawn");
  assert.ok(!text.includes("…"), `no cut mark: ${text}`);
});

test("an inert chip says why it shows no picture; a remote chip says it opens the browser", async () => {
  rpc.reply = () => { throw new Error("gone"); };
  const gone = await render(`Cleared: ![Image](file:///tmp/paseo-attachments-xY12zq/${"8".repeat(64)}.png)`, { markdown: colors });
  assert.ok(gone.r.root.findAll(n => typeof n.props.accessibilityLabel === "string" && /This image is no longer on this machine/.test(n.props.accessibilityLabel as string)).length, "the attachment's reason");
  const other = await render("See ![Image](/home/user/shot.png)", {});
  assert.ok(other.r.root.findAll(n => typeof n.props.accessibilityLabel === "string" && /Can't show this image here/.test(n.props.accessibilityLabel as string)).length, "another path's reason");
  const remote = await render("Logo: ![the new logo](https://example.com/logo.png)", { markdown: colors });
  assert.ok(remote.r.root.findAll(n => n.props.accessibilityHint === "Opens in your browser").length);
});
