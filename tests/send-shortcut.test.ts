import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PASEO_APP_SETTINGS_KEY, messageEnter, parseSendShortcut, readSendShortcut } from "../shared/send-shortcut";

// The developer: Enter in Follow-up's reply boxes should behave like Paseo's composer. Paseo 0.17+ keeps the choice as
// the app setting `sendShortcut` ("enter" | "mod-enter") in `@paseo:app-settings`; plugins can't read it through the
// API, so Follow-up reads that stored value read-only and falls back to "enter", Paseo's default.

const storage = (raw: string | null) => ({ getItem: (k: string) => k === PASEO_APP_SETTINGS_KEY ? raw : null });

test("Paseo's stored Send with setting is read; missing, unreadable or unknown means Enter", () => {
  assert.equal(readSendShortcut(storage(JSON.stringify({ sendShortcut: "mod-enter", theme: "dark" }))), "mod-enter");
  assert.equal(readSendShortcut(storage(JSON.stringify({ sendShortcut: "enter" }))), "enter");
  assert.equal(readSendShortcut(storage(JSON.stringify({ theme: "dark" }))), "enter", "an older Paseo has no field");
  assert.equal(readSendShortcut(storage(null)), "enter", "no settings stored yet");
  assert.equal(readSendShortcut(storage("{not json")), "enter");
  assert.equal(readSendShortcut(storage(JSON.stringify({ sendShortcut: "shift-enter" }))), "enter", "an unknown value is Paseo's .catch default");
  assert.equal(readSendShortcut(storage("null")), "enter");
  assert.equal(readSendShortcut(null), "enter", "no localStorage (native)");
  assert.equal(readSendShortcut({ getItem: () => { throw new Error("SecurityError"); } }), "enter", "storage that throws");
  assert.equal(parseSendShortcut(undefined), "enter");
});

test("Enter sends in a message box only on desktop web with the setting on Enter, as Paseo's composer", () => {
  assert.equal(messageEnter(true, false, "enter"), "enter");
  assert.equal(messageEnter(true, false, "mod-enter"), "mod-enter");
  assert.equal(messageEnter(true, true, "enter"), "mod-enter", "phones and narrow windows keep Enter as a new line");
  assert.equal(messageEnter(false, false, "enter"), "mod-enter", "native keyboards send through the button");
});

// kit.tsx imports react-native, so submitKey is checked through a copy of its source (as in keyboard-send.test.ts).
async function submitKeyFn() {
  const src = await readFile(join(import.meta.dirname, "..", "client", "kit.tsx"), "utf8");
  const body = /export function submitKey\(([\s\S]*?)\): boolean \{([\s\S]*?)\n\}/.exec(src);
  assert.ok(body, "submitKey is exported from client/kit.tsx");
  const params = body[1].replace(/:\s*Pick<[^>]*>/, "").replace(/:\s*\{[^}]*\}/, "").replace(/:\s*boolean/, "");
  return new Function(...params.split(",").map(p => p.trim()), body[2]) as (e: object, target: object, mac: boolean) => boolean;
}
const key = (over: Record<string, unknown> = {}) => ({ key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...over });
const field = (send?: "enter" | "mod-enter") => ({ tag: "TEXTAREA", send });

test("setting on Enter: plain Enter in a message field sends, Shift+Enter is a new line, Cmd/Ctrl+Enter still sends", async () => {
  const submitKey = await submitKeyFn();
  assert.equal(submitKey(key(), field("enter"), true), true);
  assert.equal(submitKey(key({ shiftKey: true }), field("enter"), true), false, "Shift+Enter adds a line");
  assert.equal(submitKey(key({ metaKey: true }), field("enter"), true), true);
  assert.equal(submitKey(key({ ctrlKey: true }), field("enter"), false), true);
  assert.equal(submitKey(key({ altKey: true }), field("enter"), true), false);
});

test("setting on Cmd+Enter (or a phone): plain Enter is a new line and only Cmd/Ctrl+Enter sends", async () => {
  const submitKey = await submitKeyFn();
  assert.equal(submitKey(key(), field("mod-enter"), true), false);
  assert.equal(submitKey(key({ metaKey: true }), field("mod-enter"), true), true);
  assert.equal(submitKey(key({ ctrlKey: true }), field("mod-enter"), false), true);
  assert.equal(submitKey(key(), field(undefined), true), false, "a field outside a message box keeps Enter (Report an issue, notes)");
});

test("IME composition and auto-repeat never send, whatever the setting", async () => {
  const submitKey = await submitKeyFn();
  assert.equal(submitKey(key({ isComposing: true }), field("enter"), true), false);
  assert.equal(submitKey(key({ keyCode: 229 }), field("enter"), true), false, "Safari reports a composition Enter as keyCode 229");
  assert.equal(submitKey(key({ isComposing: true, metaKey: true }), field("enter"), true), false);
  assert.equal(submitKey(key({ repeat: true }), field("enter"), true), false);
});

// ---------- one shared behaviour: every message box opts in through SubmitScope `message` ----------

test("every box that sends a message uses SubmitScope's message rule, and none handles Enter itself", async () => {
  const read = (f: string) => readFile(join(import.meta.dirname, "..", "client", f), "utf8");
  const boxes: [string, RegExp][] = [
    ["reply-box.tsx", /export function ReplyBox[\s\S]*?<SubmitScope message compact=\{compact\}/], // Recent steps, the Overseer
    ["your-questions.tsx", /<SubmitScope message compact=\{compact\}[^>]*>\s*<View \{\.\.\.PRIMARY_FORM\}[^>]*>\s*<AgentField[^>]*label="Your reply"/],
    ["your-questions.tsx", /<SubmitScope message compact=\{compact\}[^>]*>\s*<View \{\.\.\.PRIMARY_FORM\}[^>]*>\s*<AgentField[^>]*label="Ask the main agent"/],
    ["questions.tsx", /<SubmitScope message compact=\{compact\}/], // Something else and every answer field
    ["brief.tsx", /<SubmitScope message compact=\{compact\}/], // the chat's brief card answers
  ];
  for (const [file, shape] of boxes) assert.match(await read(file), shape, file);
  const box = await read("reply-box.tsx");
  const reply = box.slice(box.indexOf("export function ReplyBox"), box.indexOf("export const IMAGES_STAY_HERE"));
  assert.doesNotMatch(reply, /onKeyPress/, "the reply box has no key handler of its own");
  assert.doesNotMatch(await read("questions.tsx"), /<SubmitScope (?!message)/, "every question form is a message box");
});
