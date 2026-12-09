import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { featuresRpc, featureStateSchema, setFeatureRpc } from "../shared/contracts";
import { FEATURES, featureStates } from "../shared/features.mjs";
import { isCategory } from "../shared/settings-nav";

// follow.features threw on every screen read once the registry gained a category ("following", Pull requests) that
// the contract's hand-written enum didn't list: the client parses an RPC's output, the server and the agent tools
// don't, so only the screens saw it. The contract's enum is the registry's own categories, and these hold it there.
const src = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("follow.features and follow.set-feature parse what the registry returns, for every install kind", () => {
  for (const install of ["fresh", "existing", null] as const) {
    for (const values of [{}, Object.fromEntries(FEATURES.map(f => [f.field, false]))]) {
      const view = { features: featureStates({ display: values, agents: values, install }) };
      assert.equal(featuresRpc.output.safeParse(view).success, true, JSON.stringify(featuresRpc.output.safeParse(view).error?.issues));
      assert.equal(setFeatureRpc.output.safeParse(view).success, true);
    }
  }
});

test("each feature's category is the Settings category its switch lives in", () => {
  for (const f of FEATURES) assert.ok(isCategory(f.category), `${f.id}: "${f.category}" is a Settings category`);
});

test("the contract's categories are the registry's, and so is the type", async () => {
  const registry = [...new Set(FEATURES.map(f => f.category))].sort();
  assert.deepEqual([...featureStateSchema.shape.category.options].sort(), registry);
  const typed = (await src("shared/features.d.mts")).match(/export type FeatureCategory = ([^;]+);/)?.[1].match(/"[^"]+"/g)?.map(s => s.slice(1, -1)).sort();
  assert.deepEqual(typed, registry, "shared/features.d.mts's FeatureCategory lists the same categories");
});
