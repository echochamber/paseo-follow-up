import test from "node:test";
import assert from "node:assert/strict";
import { REGISTRY_KEY, followUpHosts, hostProfile, pageOrigins, registryValue, titlesListed } from "../scripts/multi-host.mjs";

// scripts/check-multi-host.mjs hands one Paseo web app two harness daemons through the app's stored host list.

test("a host entry is a direct TCP connection in the form Paseo's app reads back unchanged", () => {
  const entry = hostProfile({ serverId: "srv_a", label: " host-a ", port: 41234 });
  assert.equal(REGISTRY_KEY, "@paseo:daemon-registry");
  assert.deepEqual(entry.connections, [{ id: "direct:localhost:41234", type: "directTcp", endpoint: "localhost:41234" }]);
  assert.equal(entry.preferredConnectionId, "direct:localhost:41234");
  assert.equal(entry.label, "host-a");
  assert.deepEqual(entry.appearance, { color: "none", badgeDisplay: null });
  assert.equal(hostProfile({ serverId: "srv_b", port: 1 }).label, "srv_b", "no label falls back to the server id, as the app does");
  assert.throws(() => hostProfile({ serverId: "srv_c", port: 0 }));
  assert.throws(() => hostProfile({ serverId: "", port: 80 }));
});

test("the stored value lists the hosts in order, the page's own first", () => {
  const value = JSON.parse(registryValue([{ serverId: "srv_a", port: 1001 }, { serverId: "srv_b", port: 1002 }]));
  assert.deepEqual(value.map((h: { serverId: string }) => h.serverId), ["srv_a", "srv_b"]);
  assert.deepEqual(pageOrigins(1001), ["http://localhost:1001", "http://127.0.0.1:1001"]);
});

test("--follow-up picks which hosts install Follow-up", () => {
  assert.deepEqual(followUpHosts("both"), ["a", "b"]);
  assert.deepEqual(followUpHosts("a"), ["a"]);
  assert.deepEqual(followUpHosts("b"), ["b"]);
  assert.throws(() => followUpHosts("none"));
});

test("a surface lists a title when a visible box in its region starts with it", () => {
  const boxes = [
    { text: "Acme push defaults › agent", x: 10, y: 0, width: 200, height: 20 },
    { text: "Acme invoice PDFs", x: 600, y: 0, width: 200, height: 20 },
    { text: "Acme search filters", x: 600, y: 40, width: 0, height: 0 },
  ];
  const titles = ["Acme push defaults", "Acme invoice PDFs", "Acme search filters"];
  assert.deepEqual(titlesListed(boxes, titles), ["Acme push defaults", "Acme invoice PDFs"]);
  assert.deepEqual(titlesListed(boxes, titles, { left: 400, right: 1440 }), ["Acme invoice PDFs"]);
});
