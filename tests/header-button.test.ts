/**
 * Invariant 315 (`header-button-opens-what-settings-say`): the workspace header's Follow-up button opens what Display
 * `header_button_opens` says, and a second press goes back (the tab) or hides the side panel, as Paseo's own side panel
 * button does. Without Paseo 0.19's layout handle every press opens, as before.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_HEADER_BUTTON_OPENS, displayPreferences, headerButtonOpens } from "../shared/display";
import { pressHeader, type HeaderLayout } from "../shared/header-press";

const panels = { side: "follow-up", view: "follow-up-view" };

/** A small stand-in for Paseo's workspace layout: one main pane, an Explorer that shows or hides. */
function fakeLayout() {
  const tabs = [{ id: "chat", panelId: "paseo/agent", pane: "main" }];
  let focused: string | null = "chat";
  let explorer = { shown: false, active: null as string | null };
  const calls: string[] = [];
  const layout: HeaderLayout = {
    get: () => ({
      panes: [{ id: "main", kind: "main" as const, activeTabId: focused, tabIds: tabs.filter(t => t.pane === "main").map(t => t.id) }, ...(explorer.shown ? [{ id: "explorer", kind: "explorer" as const, activeTabId: explorer.active }] : [])],
      tabs: tabs.map(t => ({ id: t.id, panelId: t.panelId })),
      focusedTabId: focused,
    }),
    focus(id) { calls.push(`focus:${id}`); focused = id; },
    explorer: { hide() { calls.push("hide"); explorer = { ...explorer, shown: false }; } },
  };
  // What client.openPanel does today: the view's tab in the main area, or the side panel shown on Follow-up.
  const open = (target: "view" | "side") => {
    calls.push(`open:${target}`);
    if (target === "view") { if (!tabs.some(t => t.id === "fu-view")) tabs.push({ id: "fu-view", panelId: "follow-up/follow-up-view", pane: "main" }); focused = "fu-view"; }
    else { if (!tabs.some(t => t.id === "fu-side")) tabs.push({ id: "fu-side", panelId: "follow-up/follow-up", pane: "explorer" }); explorer = { shown: true, active: "fu-side" }; }
  };
  return { layout, open, calls, state: () => ({ focused, explorer }) };
}

const press = (f: ReturnType<typeof fakeLayout>, target: "view" | "side", previous = new Map<string, string>(), layout: HeaderLayout | null = f.layout) =>
  pressHeader("ws-1", target, { panels, layout, open: f.open, previous });

test("the setting's default is the workspace view, for unset, unknown and a fresh Display document", () => {
  assert.equal(DEFAULT_HEADER_BUTTON_OPENS, "view");
  assert.equal(headerButtonOpens(undefined), "view");
  assert.equal(headerButtonOpens({}), "view");
  assert.equal(headerButtonOpens({ header_button_opens: "sidebar" }), "view", "unknown is not off: the default (invariant 7)");
  assert.equal(headerButtonOpens({ header_button_opens: "side" }), "side");
  const parsed = displayPreferences.schema.parse({});
  assert.equal(parsed.header_button_opens, undefined, "nothing is written until the developer picks");
  assert.equal(displayPreferences.schema.safeParse({ header_button_opens: "sidebar" }).success, false, "set_display refuses a choice that doesn't exist");
});

test("Workspace view: a press opens the view's tab; a second press goes back to the tab that was in front", () => {
  const f = fakeLayout(), previous = new Map<string, string>();
  assert.equal(press(f, "view", previous), "opened");
  assert.equal(f.state().focused, "fu-view");
  assert.equal(press(f, "view", previous), "back");
  assert.equal(f.state().focused, "chat");
  assert.equal(press(f, "view", previous), "opened", "and a third press opens it again");
  assert.deepEqual(f.calls, ["open:view", "focus:chat", "open:view"]);
});

test("Workspace view: opened on the view with nothing remembered (or that tab closed), a press goes to its neighbour", () => {
  for (const previous of [new Map<string, string>(), new Map([["ws-1", "gone-tab"]])]) {
    const f = fakeLayout();
    f.open("view"); f.calls.length = 0;
    assert.equal(press(f, "view", previous), "back");
    assert.deepEqual(f.calls, ["focus:chat"]);
  }
});

test("Workspace view: the view alone in its pane, a press keeps it (never closes or reopens it)", () => {
  const f = fakeLayout();
  f.open("view"); f.calls.length = 0;
  const alone: HeaderLayout = { ...f.layout, get: () => ({ ...f.layout.get(), panes: [{ id: "main", kind: "main", activeTabId: "fu-view", tabIds: ["fu-view"] }] }) };
  assert.equal(press(f, "view", new Map(), alone), "kept");
  assert.deepEqual(f.calls, []);
});

test("Side panel: a press docks the view in the side panel; a second press hides the side panel", () => {
  const f = fakeLayout();
  assert.equal(press(f, "side"), "opened");
  assert.deepEqual(f.state().explorer, { shown: true, active: "fu-side" });
  assert.equal(f.state().focused, "chat", "the chat stays in front");
  assert.equal(press(f, "side"), "closed");
  assert.equal(f.state().explorer.shown, false);
  assert.equal(press(f, "side"), "opened");
  assert.deepEqual(f.calls, ["open:side", "hide", "open:side"]);
});

test("Side panel: with another tab in front in the side panel, a press shows Follow-up there instead of hiding it", () => {
  const f = fakeLayout();
  f.open("side");
  const layout: HeaderLayout = { ...f.layout, get: () => ({ ...f.layout.get(), panes: [{ id: "main", kind: "main", activeTabId: "chat" }, { id: "explorer", kind: "explorer", activeTabId: "files" }], tabs: [...f.layout.get().tabs, { id: "files", panelId: "paseo/files" }] }) };
  f.calls.length = 0;
  assert.equal(press(f, "side", new Map(), layout), "opened");
  assert.deepEqual(f.calls, ["open:side"]);
});

test("the choices don't mix: Side panel never touches the main area's tabs, Workspace view never hides the side panel", () => {
  const f = fakeLayout();
  press(f, "side");
  assert.equal(press(f, "view"), "opened");
  assert.equal(f.state().explorer.shown, true);
  assert.equal(press(f, "side"), "closed");
  assert.equal(f.state().focused, "fu-view");
});

test("older Paseo (no layout handle) or a layout that throws: every press opens, as before", () => {
  const f = fakeLayout();
  assert.equal(press(f, "view", new Map(), null), "opened");
  assert.equal(press(f, "view", new Map(), null), "opened");
  assert.equal(press(f, "side", new Map(), null), "opened");
  const broken: HeaderLayout = { get() { throw new Error("The workspace is not available on this client."); }, focus() { throw new Error("x"); }, explorer: { hide() { throw new Error("x"); } } };
  assert.equal(press(f, "side", new Map(), broken), "opened");
  const hideFails: HeaderLayout = { ...f.layout, explorer: { hide() { throw new Error("gone"); } } };
  f.open("side"); f.calls.length = 0;
  assert.equal(press(f, "side", new Map(), hideFails), "opened", "a hide that fails falls back to opening, never a dead press");
});

test("the header button reads the setting at press time and routes each choice to its target", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../index.client.tsx", import.meta.url), "utf8");
  assert.match(source, /pressHeader\(workspaceId, headerButtonOpens\(displayValues\(\)\)/, "the press reads Display when pressed, so a change applies without re-registering");
  assert.match(source, /target === "side" \? dockSide : openPanel/, "side docks in the side panel (explorer), view opens the main-area tab");
});
