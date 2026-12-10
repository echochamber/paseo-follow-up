import { useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { featuresRpc, setFeatureRpc } from "../shared/contracts";
import { featureById, featureOn, type FeatureId, type FeatureState } from "../shared/features.mjs";
import { displayValues } from "./display-store";
import { subscribeDisplay } from "./display-store";
import { errorText } from "./kit";

/**
 * The screens' side of the feature registry (shared/features.mjs, invariant 242 one-switch-per-big-feature).
 *
 * - `featureOnNow(id)` / `useFeatureOn(id)`: whether a feature is on, live. A Display-backed switch reads the Display
 *   feed this client already follows (`subscribeDisplay`), so a switch flipped anywhere (Settings, `set_feature`,
 *   another device) shows or hides its surfaces on the next push, with no reload and no read of its own. Unknown is on
 *   (invariant 7).
 * - `FeatureSwitch`: the one header switch every feature's settings section draws, writing through `follow.set-feature`
 *   (the RPC the usage page and the agent action `set_feature` use). `FeatureBody` mutes the section's other settings
 *   under it while it's off; they stay editable, so a feature can be set up before it's turned on.
 */
export const featuresKey = ["follow-up", "features"];

export function featureOnNow(id: FeatureId): boolean {
  const f = featureById(id);
  if (!f || f.store !== "display") return true;
  return featureOn(id, displayValues());
}
export function useFeatureOn(id: FeatureId): boolean {
  return useSyncExternalStore(subscribeDisplay, () => featureOnNow(id), () => true);
}
/** Calls `on(value)` now and on every change of a Display-backed switch; returns the unsubscribe. For registrations. */
export function followFeature(id: FeatureId, on: (value: boolean) => void): () => void {
  let last = featureOnNow(id);
  on(last);
  return subscribeDisplay(() => { const now = featureOnNow(id); if (now !== last) { last = now; on(now); } });
}

/** Every switch's state (follow.features), re-read when the Display document changes. */
export function useFeatures() {
  const read = useRpc(featuresRpc); const write = useRpc(setFeatureRpc); const cache = useQueryClient(); const toast = useToast();
  // The Display feed's version: a push re-keys the query, so a switch flipped elsewhere reads back here.
  const version = useSyncExternalStore(subscribeDisplay, () => JSON.stringify(displayValues() ?? null), () => "null");
  const query = useQuery({ queryKey: [...featuresKey, version], queryFn: () => read({}), staleTime: 30_000 });
  const change = useMutation({
    mutationFn: (input: { id: FeatureId; on: boolean }) => write(input),
    onSuccess: (value, input) => {
      cache.setQueryData([...featuresKey, version], value);
      void cache.invalidateQueries({ queryKey: featuresKey });
      const f = value.features.find(x => x.id === input.id);
      if (f) toast.show(`${f.label} ${input.on ? "on" : "off"}`, { variant: "success" });
    },
    onError: error => toast.error(errorText(error)),
  });
  return { query, change };
}

/** One feature's state from `useFeatures`, or its live Display value until that read lands. */
export function useFeature(id: FeatureId): { state: FeatureState | null; on: boolean; busy: boolean; set: (on: boolean) => void } {
  const { query, change } = useFeatures();
  const live = useFeatureOn(id);
  const state = query.data?.features?.find(f => f.id === id) ?? null;
  const pending = change.isPending && change.variables?.id === id ? change.variables.on : null;
  return { state, on: pending ?? state?.on ?? live, busy: change.isPending, set: on => change.mutate({ id, on }) };
}

/**
 * The feature's switch, first in its settings section: its name, one line (what it does while on, what off stops while
 * off) and the switch. `label` overrides the row's words where the section already names the feature.
 */
export function FeatureSwitch({ id, label }: { id: FeatureId; label?: string }) {
  const f = useFeature(id);
  const def = featureById(id)!;
  return <SettingsCard testID={`feature-switch-${id}`}>
    <SettingsSwitch label={label ?? def.label} hint={f.on ? def.does : def.off} value={f.on} disabled={f.busy} onValueChange={on => f.set(on)} />
  </SettingsCard>;
}

/** A feature's other settings, muted while it's off (still editable: they apply when it's on again). */
export function FeatureBody({ id, children }: { id: FeatureId; children: ReactNode }) {
  const on = useFeature(id).on;
  return <View testID={`feature-body-${id}`} accessibilityHint={on ? undefined : `${featureById(id)!.label} is off. These settings apply when it's on.`}
    style={on ? { gap: 18 } : { gap: 18, opacity: 0.5 }}>{children}</View>;
}
