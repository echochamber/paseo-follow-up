import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * shared-browser-storage-is-written-per-entry (AGENTS.md). Paseo evaluates each host's client bundle on its own, so with
 * two hosts on one page there are two copies of every Follow-up module, each with its own memory, over one
 * localStorage and one per-plugin device document. A module that writes its whole in-memory map to one fixed key
 * drops what the other host's copy wrote. These tests load each storage-backed module twice against one storage.
 * Every id and word here is invented.
 */

const root = join(import.meta.dirname, "..");
type Mem = Map<string, string>;
const fakeStorage = (data: Mem) => ({
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => { data.set(k, String(v)); },
  removeItem: (k: string) => { data.delete(k); },
  key: (i: number) => [...data.keys()][i] ?? null,
  get length() { return data.size; },
});
let copies = 0;
/** A fresh copy of the module, as a second host's bundle evaluates it. */
const loadCopy = async <T>(file: string): Promise<T> => await import(`${join(root, file)}?copy=${++copies}`) as T;
type Pending = typeof import("../client/pending-answers");

test("two hosts' copies of pending answers keep each other's answers in flight (B2)", async () => {
  const data: Mem = new Map();
  (globalThis as { localStorage?: unknown }).localStorage = fakeStorage(data);
  try {
    const hostA = await loadCopy<Pending>("client/pending-answers.ts");
    const hostB = await loadCopy<Pending>("client/pending-answers.ts");
    hostB.setPendingAnswer("wks_beta01", "q-7", { choice: "B" });
    hostA.setPendingAnswer("wks_alpha01", "q-3", { choice: "A" });
    hostA.failPendingAnswer("wks_alpha01", "q-3", "Host unreachable");
    // A reload: one more copy reads what both left.
    const reloaded = await loadCopy<Pending>("client/pending-answers.ts");
    assert.equal(reloaded.pendingAnswer("wks_beta01", "q-7")?.choice, "B", "host B's answer survived host A's writes");
    assert.equal(reloaded.pendingAnswer("wks_alpha01", "q-3")?.error, "Host unreachable", "and host A's own");
    // Host B's copy settles its answer (the server has it); host A's copy, which never saw it, can't bring it back.
    hostB.settlePendingAnswers([hostB.pendingKey("wks_beta01", "q-7")]);
    reloaded.expireReloaded(Date.now() + 60_000);
    const after = await loadCopy<Pending>("client/pending-answers.ts");
    assert.equal(after.pendingAnswer("wks_beta01", "q-7"), undefined, "an answer one host settled stays settled");
  } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
});

test("pending answers kept by the one-key build are read back after the update", async () => {
  const data: Mem = new Map([["follow-up:pending-answers", JSON.stringify({ "wks_gamma01/q-2": { choice: "C", at: Date.now(), error: "Offline" } })]]);
  (globalThis as { localStorage?: unknown }).localStorage = fakeStorage(data);
  try {
    const copy = await loadCopy<Pending>("client/pending-answers.ts");
    assert.equal(copy.pendingAnswer("wks_gamma01", "q-2")?.error, "Offline");
    assert.equal(data.has("follow-up:pending-answers"), false, "the old key is moved, not kept beside the new ones");
  } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
});

test("two hosts' copies of the device view document keep each other's writes (B2)", async () => {
  type ViewStore = typeof import("../client/view-store");
  const { documentSync } = await loadCopy<ViewStore>("client/view-store.ts");
  // One device document, as Paseo keeps it per plugin id: a save on a stale revision is refused.
  let doc = { values: { migrated: true, entries: { "follow-up.fold.done": "closed" } as Record<string, string> }, revision: "r1" };
  let n = 1;
  const settings = () => ({
    status: "ready", values: doc.values, revision: doc.revision,
    async save(values: typeof doc.values, revision: string) { if (revision !== doc.revision) return false; doc = { values, revision: `r${++n}` }; return true; },
    async reload() { /* the fake's `current()` always reads the latest */ },
  });
  const hostA = documentSync(settings);
  const hostB = documentSync(settings);
  hostA.backend.set("follow-up.fold.quiet", "open");
  await hostA.settled();
  hostB.backend.set("follow-up.settings.category", "reviewers");
  await hostB.settled();
  assert.deepEqual(doc.values.entries, { "follow-up.fold.done": "closed", "follow-up.fold.quiet": "open", "follow-up.settings.category": "reviewers" }, "neither host's save drops the other's key");
  hostA.refresh();
  assert.equal(hostA.backend.get("follow-up.settings.category"), "reviewers", "and each host reads the other's write");
});

test("no client module writes a whole map to one fixed browser-storage key", async () => {
  // A fixed key (an UPPER_CASE constant) holding everything a module knows is what two hosts' copies clobber. Keys are
  // per entry (a prefix plus the entry's id) or one value each.
  const offenders: string[] = [];
  for (const dir of ["client", "shared"]) {
    for (const file of await readdir(join(root, dir))) {
      if (!/\.tsx?$/.test(file)) continue;
      const text = await readFile(join(root, dir, file), "utf8");
      for (const m of text.matchAll(/\.setItem\(\s*([A-Z][A-Z0-9_]*)\s*,/g)) offenders.push(`${dir}/${file}: setItem(${m[1]}, …)`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the one-key map stays until every answer in it has its own key (a failed write loses nothing)", async () => {
  const at = Date.now();
  const legacy = { "wks_delta01/q-1": { choice: "A", at, error: "Offline" }, "wks_delta01/q-2": { choice: "B", at, error: "Offline" }, "wks_delta01/q-3": { choice: "C", at, error: "Offline" } };
  const data: Mem = new Map([["follow-up:pending-answers", JSON.stringify(legacy)]]);
  const store = fakeStorage(data);
  // The second answer's write fails (a full storage).
  (globalThis as { localStorage?: unknown }).localStorage = { ...store, get length() { return data.size; }, setItem: (k: string, v: string) => { if (k.endsWith("q-2")) throw new Error("full"); store.setItem(k, v); } };
  try {
    const copy = await loadCopy<Pending>("client/pending-answers.ts");
    for (const q of ["q-1", "q-2", "q-3"]) assert.ok(copy.pendingAnswer("wks_delta01", q), `${q} is restored`);
    assert.equal(data.has("follow-up:pending-answers"), true, "the old map is kept for the next load");
  } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
});

test("a reload removes the kept answers it drops (expired, confirmed, unreadable) and keeps the rest", async () => {
  const now = Date.now();
  const data: Mem = new Map([
    ["follow-up:pending-answer:wks_eps01/q-old", JSON.stringify({ choice: "A", at: now - 2 * 24 * 3_600_000, error: "Offline" })],
    ["follow-up:pending-answer:wks_eps01/q-done", JSON.stringify({ choice: "B", at: now, confirmed: true })],
    ["follow-up:pending-answer:wks_eps01/q-bad", "{not json"],
    ["follow-up:pending-answer:wks_eps01/q-live", JSON.stringify({ choice: "C", at: now })],
  ]);
  (globalThis as { localStorage?: unknown }).localStorage = fakeStorage(data);
  try {
    const copy = await loadCopy<Pending>("client/pending-answers.ts");
    assert.deepEqual([...data.keys()], ["follow-up:pending-answer:wks_eps01/q-live"]);
    assert.equal(copy.pendingAnswer("wks_eps01", "q-live")?.choice, "C");
  } finally { delete (globalThis as { localStorage?: unknown }).localStorage; }
});

test("a refused seed is rechecked: another copy's migration wins over the stale cache, a user write still lands", async () => {
  type ViewStore = typeof import("../client/view-store");
  const { documentSync } = await loadCopy<ViewStore>("client/view-store.ts");
  let doc = { values: { migrated: false, entries: {} as Record<string, string> }, revision: "r1" };
  let n = 1;
  const settings = () => ({
    status: "ready", values: doc.values, revision: doc.revision,
    async save(values: typeof doc.values, revision: string) { if (revision !== doc.revision) return false; doc = { values, revision: `r${++n}` }; return true; },
    async reload() { /* the fake's `current()` always reads the latest */ },
  });
  // Host A read the unmigrated document; before its seed lands, host B migrates it and the user picks a category there.
  const hostA = documentSync(settings);
  doc = { values: { migrated: true, entries: { "follow-up.settings.category": "reviewers" } }, revision: "r2" }; n = 2;
  hostA.seed({ migrated: true, entries: { "follow-up.settings.category": "general", "follow-up.fold.quiet": "open" } });
  await hostA.settled();
  assert.deepEqual(doc.values.entries, { "follow-up.settings.category": "reviewers" }, "the stale seed doesn't undo host B's newer value");
  assert.equal(hostA.backend.get("follow-up.settings.category"), "reviewers", "and host A reads the document's value");
  hostA.backend.set("follow-up.settings.category", "sounds");
  await hostA.settled();
  assert.equal(doc.values.entries["follow-up.settings.category"], "sounds", "a user write overrides the document");

  // Still unmigrated when the seed lands: the document's entries win over the cache, the cache fills the rest.
  doc = { values: { migrated: false, entries: { "follow-up.fold.done": "closed" } }, revision: "r9" }; n = 9;
  const hostC = documentSync(settings);
  hostC.seed({ migrated: true, entries: { "follow-up.fold.done": "open", "follow-up.fold.quiet": "open" } });
  await hostC.settled();
  assert.deepEqual(doc.values, { migrated: true, entries: { "follow-up.fold.done": "closed", "follow-up.fold.quiet": "open" } });
});
