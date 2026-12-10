// A thumbnail follows its source (client/text-image.tsx, docs/client.md#images-in-agent-text). The PR pane draws a
// description's image as its link first and swaps in the loaded data URL (useDescription); 2026-12-10 (the prs-review
// renders): the thumbnail kept the link's outcome (a chip) after the data arrived, so no description image ever showed
// as a picture in the pane, and its boxes (invariant 386) had nothing to sit on. Invented data only.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any> };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => { root: { findAll(f: (n: Node) => boolean): Node[] }; update(el: unknown): void }; act: (f: () => Promise<void> | void) => Promise<void> };
const { TextImage } = await import("../client/text-image");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINK = "https://github.com/user-attachments/assets/0f1e2d3c-aaaa";
const DATA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const el = (src: string) => ce(TextImage as never, { alt: "Delivery log with retries", src } as never);
const images = (r: { root: { findAll(f: (n: Node) => boolean): Node[] } }) => r.root.findAll(n => typeof n.type === "string" && n.props?.source?.uri !== undefined).map(n => n.props.source.uri);

test("a thumbnail drawn from a link shows the picture once its data URL arrives, and goes back to the chip when it leaves", async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(el(LINK)); });
  assert.deepEqual(images(r), [], "a remote link is a chip, never loaded in place");
  await act(async () => { r.update(el(DATA)); });
  assert.deepEqual(images(r), [DATA], "the data URL draws");
  await act(async () => { r.update(el(LINK)); });
  assert.deepEqual(images(r), []);
});
