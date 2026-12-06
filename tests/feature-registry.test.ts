// one-switch-per-big-feature (invariant 242): every big feature has one switch in the registry (shared/features.mjs),
// every gate it lists asks that switch where it says, and every guarded call (a background job, a read, an outside
// call) sits behind its gate, so a new call site that skips the switch fails here. Off stops the work and hides the
// surfaces; on again brings them back with the settings and records as they were.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { FEATURES, featureOn, featureStates, featureToolsOff, featureOfGate } from "../shared/features.mjs";
import { featuresOff } from "../shared/agent-text.mjs";
import { displayPreferences, DISPLAY_KEYS } from "../shared/display";
import { FeatureSwitches } from "../server/features";
import { DispatchService } from "../server/dispatch";
import { PARITY, RPC_TOOLS } from "../server/agent-parity";
import { actionTools } from "../server/mcp.mjs";

const src = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A gate call on the worker (`gate("x:y")`, `gated("x:y")`) or a screen's ask of the feature's switch. */
const gateCall = (gate: string) => new RegExp(`\\bgated?\\??\\.?\\(\\s*"${esc(gate)}"`);
const screenCall = (feature: string) => new RegExp(`\\b(?:useFeatureOn|featureOnNow|followFeature|useFeature)\\(\\s*"${esc(feature)}"`);

test("every feature has an id, a label, a stored field, gates and a default that upgrades keep (invariant 7)", () => {
  const ids = new Set<string>();
  for (const f of FEATURES) {
    assert.ok(!ids.has(f.id), `one row per feature: ${f.id}`); ids.add(f.id);
    assert.match(f.field, /^enable_/, "boolean settings use positive enable_ names");
    assert.ok(f.gates.length, `${f.id} gates something`);
    for (const g of f.gates) assert.equal(featureOfGate(g.id)?.id, f.id, `${g.id} is named after its feature`);
    if (f.store === "display") assert.ok(DISPLAY_KEYS.includes(f.field), `${f.field} is a Display field, so set_display and the Display feed carry it`);
    // Unknown is on: a document saved before the switch existed reads on.
    assert.equal(featureOn(f.id, {}, "existing"), true, f.id);
    assert.equal(featureOn(f.id, null, null), true, f.id);
    assert.equal(featureOn(f.id, { [f.field]: false }), false, f.id);
  }
  const values = displayPreferences.schema.parse({});
  assert.equal(values.enable_dispatch, true);
  assert.equal(values.enable_compass, true);
  // AI priority keeps its install default (fresh-installs-start-ranker-off).
  assert.equal(featureOn("ranker", {}, "fresh"), false);
});

test("every gate asks its switch where the registry says, and every guarded call sits behind its gate", async () => {
  const all = new Map<string, string>();
  for (const f of FEATURES) for (const g of f.gates) {
    const file = all.get(g.where) ?? await src(g.where); all.set(g.where, file);
    if (g.kind === "surface") assert.match(file, screenCall(f.id), `${g.id}: ${g.where} asks the ${f.label} switch`);
    else assert.match(file, gateCall(g.id), `${g.id}: ${g.where} calls gate("${g.id}")`);
    // A guarded call anywhere in its file has its gate within the 8 lines above (or on its line).
    const lines = file.split("\n");
    for (const guard of g.guards ?? []) {
      const at = lines.flatMap((l, i) => l.includes(guard) ? [i] : []);
      assert.ok(at.length, `${g.id}: ${guard} is still in ${g.where} (update the registry when it moves)`);
      for (const i of at) {
        const before = lines.slice(Math.max(0, i - 8), i + 1).join("\n");
        assert.ok(f.gates.some(other => gateCall(other.id).test(before)), `${g.where}:${i + 1} runs ${guard} without asking the ${f.label} switch`);
      }
    }
  }
  // Every gate called in the worker is one the registry lists, so a gate can't be invented and forgotten.
  const known = new Set(FEATURES.flatMap(f => f.gates.map(g => g.id)));
  for (const file of ["index.server.ts", "server/dispatch.ts"]) {
    for (const m of (await src(file)).matchAll(/\bgated?\??\.?\(\s*"([a-z]+:[a-z-]+)"/g)) assert.ok(known.has(m[1]), `${file} calls an unregistered gate ${m[1]}`);
  }
});

test("the switches read the stores they always had, and write through one place", async () => {
  let display: Record<string, unknown> = {}; let agents: Record<string, unknown> = {};
  const set: string[] = [];
  const features = new FeatureSwitches({
    display: async () => display, agents: async () => agents, install: async () => "existing",
    writeDisplay: async (field, value) => { display = { ...display, [field]: value }; set.push(`display.${field}`); },
    writeAgents: async (field, value) => { agents = { ...agents, [field]: value }; set.push(`agents.${field}`); },
  });
  const heard: string[] = [];
  features.onSet((id, on) => heard.push(`${id}:${on}`));
  assert.ok((await features.states()).every(f => f.on), "everything on by default");
  await features.set("compass", false);
  await features.set("wait", false);
  assert.deepEqual(set, ["display.enable_compass", "agents.enable_wait"]);
  assert.deepEqual(heard, ["compass:false", "wait:false"]);
  assert.equal(await features.gate("compass:read"), false);
  assert.equal(await features.gate("dispatch:run"), true);
  await assert.rejects(features.gate("compass:nothing"), /Unknown feature gate/);
  // A store that can't be read means on (invariant 7).
  const broken = new FeatureSwitches({ display: async () => { throw new Error("down"); }, agents: async () => { throw new Error("down"); }, install: async () => null, writeDisplay: async () => {}, writeAgents: async () => {} });
  assert.ok((await broken.states()).every(f => f.on));
  // Back on restores: the field goes back to true and nothing else changed.
  await features.set("compass", true);
  assert.deepEqual(display, { enable_compass: true });
});

test("off takes the feature's tools from agents: never offered, refused on call; on gives them back", () => {
  assert.deepEqual(featureToolsOff({}), []);
  const off = featuresOff({ enable_dispatch: false, enable_compass: false });
  for (const tool of ["dispatch", "dispatch_sources", "compass_find", "read_compass", "compass_note", "why_suggested", "sweep_queue"]) assert.ok(off.includes(tool), tool);
  // Settings stay reachable while off, so the developer (or an agent asked to) can set it up before turning it on.
  for (const tool of ["compass", "set_compass", "dispatch_actions", "set_dispatch_actions", "dispatch_settings", "set_dispatch_settings", "dispatch_records", "dispatch_undo"]) assert.ok(!off.includes(tool), tool);
  assert.deepEqual(featuresOff({ enable_dispatch: true, enable_compass: true }), []);
  for (const f of FEATURES) for (const t of f.tools) assert.ok(actionTools.some(a => a[0] === t), `${t} is a real action`);
});

test("one RPC and one agent action for every switch: Settings, the usage page and set_feature", async () => {
  assert.deepEqual(PARITY["follow.set-feature"], { tools: ["set_feature"] });
  assert.deepEqual(PARITY["follow.features"], { tools: ["features"] });
  assert.equal(RPC_TOOLS.find(t => t.name === "set_feature")?.kind, "planned", "planned and confirmed like the others");
  // Every settings switch for a feature writes through follow.set-feature, never its old field directly.
  const jobs = await src("client/job-rows.tsx");
  assert.doesNotMatch(jobs, /display\.save\(\{ \.\.\.display\.values, \[field\]/, "the job rows' switches go through set-feature");
  assert.match(jobs, /features\.change\.mutate\(\{ id: field, on: v \}\)/);
  const agents = await src("client/agents.tsx");
  assert.match(agents, /write\(\{ id: "wait", on \}\)/);
  assert.match(agents, /write\(\{ id: "progress", on \}\)/);
  for (const [file, id] of [["client/new-settings.tsx", "dispatch"], ["client/morning-brief-settings.tsx", "compass"]] as const) {
    const text = await src(file);
    assert.match(text, new RegExp(`<FeatureSwitch id="${id}" />`), `${file} leads with the switch`);
    assert.match(text, new RegExp(`<FeatureBody id="${id}">`), `${file} mutes the rest while off`);
  }
});

type Rec = Record<string, { id: string; state: string; nextTryAt: string | null; attempts: number }>;
function fakeDispatch(on: () => boolean) {
  const file: { actions: null; records: Rec; settings: object } = { actions: null, records: { d1: { id: "d1", state: "queued", nextTryAt: null, attempts: 1 } }, settings: {} };
  const kicked: string[] = [];
  const svc = new DispatchService({
    store: { read: async () => file, mutate: async (fn: (f: typeof file) => void) => { fn(file); return file; } } as never,
    featureGate: async () => on(),
    linear: { list: async () => { throw new Error("read Linear while off"); }, search: async () => { throw new Error("read Linear while off"); } } as never,
    projects: async () => [], learned: async () => ({}),
  } as never);
  (svc as unknown as { kick(id: string): void }).kick = id => { kicked.push(id); };
  return { svc, kicked };
}

test("Dispatch off: nothing starts, nothing is read, a queued dispatch waits; on again picks it up", async () => {
  let on = false;
  const { svc, kicked } = fakeDispatch(() => on);
  await assert.rejects(svc.sources(), /Dispatch is turned off/);
  await assert.rejects(svc.preview({ source: "ACME-1" }), /Dispatch is turned off/);
  await svc.retryDue();
  assert.deepEqual(kicked, [], "the queued dispatch waits");
  on = true;
  await svc.retryDue();
  assert.deepEqual(kicked, ["d1"], "on again: it goes");
  svc.stop();
});

test("Compass off: the worker's loop, inputs, notes and Nobody's-on-it rows all ask the switch", async () => {
  const server = await src("index.server.ts");
  assert.match(server, /if \(await gate\("compass:read"\)\) \{\n\s+if \(linearQueue\) void linearQueue\.tick\(\)/, "the 15 s loop starts no read");
  assert.match(server, /gate: async id => await gate\("compass:inputs"\) \? briefSources!\.gate\(id\) : \{ on: false \}/, "AI priority reads no input");
  assert.match(server, /if \(!await gate\("compass:show"\)\) return undefined;\n\s+const q = await linearQueue\?\.needs\(\)/, "no Nobody's-on-it row");
  assert.match(server, /check: !!check && await gate\("compass:read"\)/, "opening Settings asks mcpproxy nothing");
  // A saved priority's Compass reason isn't shown, on the home feed or the 15 s poll (renders: "… · Compass" stayed).
  assert.match(server, /items: await shownPriorities\(\)/);
  assert.match(server, /Promise\.all\(\[shownPriorities\(\), ranker!\.status\(\)/);
  assert.match(server, /x\.kind === "compass"\) \? \{ \.\.\.p, reason: ""/);
  // The brief pane's Since block and Settings → Compass's line follow the switch.
  assert.match(await src("client/home.tsx"), /queue=\{deps\.openQueue && compassOn \? <SinceBlock/);
  assert.match(await src("client/settings.tsx"), /brief: !compassOn \? "Off"/);
  // The panel's Why it matters reads nothing while off.
  assert.match(await src("client/why-it-matters.tsx"), /enabled: on \}\);/);
});

test("the features' states carry what each does and what off stops, for Settings and the usage page", () => {
  const states = featureStates({ display: { enable_compass: false }, agents: { enable_wait: false }, install: "existing" });
  assert.equal(states.find(s => s.id === "compass")?.on, false);
  assert.equal(states.find(s => s.id === "wait")?.on, false);
  assert.equal(states.find(s => s.id === "dispatch")?.on, true);
  for (const s of states) { assert.ok(s.does.length > 20 && s.off.startsWith("Off"), s.id); assert.ok(s.off.length <= 240, `${s.id}'s off line fits a settings hint`); }
});

test("setup asks the big features that spend model usage, through the same switch (invariants 243, 255)", async () => {
  const setup = await src("client/onboarding.tsx");
  const group = setup.slice(setup.indexOf('title="Features"'), setup.indexOf('title="On its own, with your model usage"'));
  assert.ok(group.includes("SETUP_FEATURES.map"), "the Features group sits above the model-usage group");
  for (const id of ["dispatch", "compass", "overseer"]) assert.match(setup, new RegExp(`\\{ id: "${id}", hint: "`), `${id} is asked in setup`);
  assert.match(setup, /const f = useFeature\(id\);[\s\S]{0,200}onChange=\{v => f\.set\(v\)\}/, "each row writes through follow.set-feature");
});

