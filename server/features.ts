import { FEATURES, featureById, featureOfGate, featureOn, featureStates, type FeatureId, type FeatureState } from "../shared/features.mjs";

/**
 * The worker's side of the feature registry (shared/features.mjs, invariant 242 one-switch-per-big-feature): every
 * gate on the worker asks `gate("<feature>:<what>")`, and `follow.set-feature` (Settings, the usage page, the agent
 * action `set_feature`) writes through `set`, into the field the switch always had. A store that can't be read means
 * on (invariant 7). Nothing is cached: each store already answers from memory (the host's settings, agents.json's
 * cache), so a switch flipped anywhere (Settings, set_display, another device) holds on the very next gate.
 */
export type Install = "fresh" | "existing" | null;
export type FeatureDeps = {
  display(): Promise<Record<string, unknown>>;
  agents(): Promise<Record<string, unknown>>;
  install(): Promise<Install>;
  writeDisplay(field: string, value: boolean): Promise<void>;
  writeAgents(field: string, value: boolean): Promise<void>;
};

export class FeatureSwitches {
  private readonly listeners = new Set<(id: FeatureId, on: boolean) => void>();
  constructor(private readonly d: FeatureDeps) {}

  private async values(store: "display" | "agents"): Promise<Record<string, unknown> | null> {
    try { return await (store === "agents" ? this.d.agents() : this.d.display()); } catch { return null; }
  }
  private async install(): Promise<Install> { try { return await this.d.install(); } catch { return null; } }

  async on(id: FeatureId): Promise<boolean> {
    const f = featureById(id);
    if (!f) return true;
    return featureOn(id, await this.values(f.store), f.default === "install" ? await this.install() : null);
  }

  /** A registered gate's answer: its feature's switch. An unknown gate is a programming error (the registry test lists them). */
  async gate(gate: string): Promise<boolean> {
    const f = featureOfGate(gate);
    if (!f || !f.gates.some(g => g.id === gate)) throw new Error(`Unknown feature gate ${gate}.`);
    return this.on(f.id);
  }

  async states(): Promise<FeatureState[]> {
    const [display, agents, install] = await Promise.all([this.values("display"), this.values("agents"), this.install()]);
    return featureStates({ display, agents, install });
  }

  /** Turns one feature on or off, in its own store; settings and records are never touched. */
  async set(id: FeatureId, on: boolean): Promise<FeatureState[]> {
    const f = featureById(id);
    if (!f) throw new Error(`No feature ${id}. Features: ${FEATURES.map(x => x.id).join(", ")}.`);
    if (f.store === "agents") await this.d.writeAgents(f.field, on); else await this.d.writeDisplay(f.field, on);
    for (const l of this.listeners) { try { l(id, on); } catch { /* a listener never fails the write */ } }
    return this.states();
  }

  /** Called after each switch this worker writes (a Display write from elsewhere arrives on the Display feed). */
  onSet(listener: (id: FeatureId, on: boolean) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
}
