// the-sidebar-step-shows-only-where-it-helps (invariant 289): setup's "Use Follow-up as your sidebar" group shows only
// on a Paseo that has sidebar views (Follow-up registered its view) and only while Follow-up isn't the sidebar already.
// Paseo 0.19 has no plugin API to switch the sidebar view or open Settings → Sidebar, so the group names the place.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SIDEBAR_SETUP_IMAGE, SIDEBAR_SETUP_PLACE, sidebarSetupShown } from "../shared/sidebar-setup";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("sidebar setup: shown only on a Paseo with sidebar views, while Follow-up isn't the sidebar", () => {
  assert.equal(sidebarSetupShown({ offered: true, chosen: false }), true);
  assert.equal(sidebarSetupShown({ offered: true, chosen: true }), false);
  assert.equal(sidebarSetupShown({ offered: false, chosen: false }), false);
});

test("sidebar setup: names the place as Paseo's settings say it, with a picture of that spot", () => {
  assert.equal(SIDEBAR_SETUP_PLACE, "Settings → Sidebar → View → Follow-up: Needs you");
  // The option's label is the view's registered title.
  assert.match(read("index.client.tsx"), /addSidebarView\(\{ id: "needs-you", title: "Follow-up: Needs you"/);
  for (const uri of [SIDEBAR_SETUP_IMAGE.light, SIDEBAR_SETUP_IMAGE.dark]) assert.match(uri, /^https:\/\/raw\.githubusercontent\.com\/tomgrin10\/paseo-follow-up\/main\/docs\/screenshots\/follow-up-sidebar-setup-(light|dark)\.png$/);
  assert.ok(SIDEBAR_SETUP_IMAGE.width > 0 && SIDEBAR_SETUP_IMAGE.height > 0 && SIDEBAR_SETUP_IMAGE.alt.length > 20);
});

test("sidebar setup: the step reads both signals, and only a registered view marks the host as offering one", () => {
  const onboarding = read("client/onboarding.tsx");
  assert.match(onboarding, /sidebarSetupShown\(\{ offered: useSidebarViewOffered\(\), chosen: useSidebarViewActive\(\) \}\)/);
  assert.match(onboarding, /Use Follow-up as your sidebar/);
  // Offered is set where the view registers, so a Paseo without addSidebarView never shows the group.
  assert.match(read("index.client.tsx"), /if \(views\) \{ markSidebarViewOffered\(\);/);
});
