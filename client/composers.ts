import * as pluginClient from "@getpaseo/plugin/client";
import { readsText, type HostComposer } from "../shared/composer-text";

/**
 * Paseo's composers through its public plugin API (`useComposers`, 0.16+): the reply draft's shared words
 * (client/draft-text.ts) and whether an agent's chat is beside a surface that isn't told (`useChatBeside`).
 */

/** The slice of Paseo's composer Follow-up uses (`PluginComposer`). */
export type ComposerText = HostComposer & { setPrompt(text: string): void };
export type UseComposers = (selector: { agentId: string } | { focused: true }) => readonly ComposerText[];

/** Paseo 0.16+'s `useComposers`, or null on a host without it (0.15). */
export function hostComposers(client: unknown): UseComposers | null {
  const hook = client && typeof client === "object" ? (client as { useComposers?: unknown }).useComposers : undefined;
  return typeof hook === "function" ? hook as UseComposers : null;
}
export const useHostComposers = hostComposers(pluginClient);

/**
 * The composer `selector` names, or null where Paseo can't give one: an older host, an agent Paseo's composers don't
 * cover, or a composer whose text isn't a string (the Android app, 2026-12-07). The host's hook runs on every render,
 * never inside try/catch (invariant 303): a throw caught part-way would leave this component's hook list a different
 * length on the next render. Every Paseo surface is inside the composers provider, so a throw from it is a real fault and
 * goes to the surface's boundary. Checked in Paseo v0.16.0 to v0.20.0: `PluginInstallationProvider` (installation-
 * provider.tsx) holds `PluginComposersProvider`, and it wraps screens (surface-screen.tsx), workspace panels
 * (workspace-panels/panel.tsx), timeline items (timeline/view.tsx) and settings screens; `PluginEnvironmentProvider`
 * (popover.tsx) wraps it again around header buttons, composer pills and their popovers (buttons/view.tsx,
 * composer-pill-items), sidebar header items (sidebar-items), the sidebar view (sidebar-view) and row badges
 * (workspace-row-badge-items); native sheets rebuild it (usePluginRuntimeContextBridge). Follow-up's own root, the
 * toast layer (client/toasts.tsx), never reaches this hook (tests/hooks-every-render.test.ts).
 */
export function useComposer(selector: { agentId: string } | { focused: true }, use: UseComposers | null = useHostComposers): ComposerText | null {
  if (!use) return null;
  const composer = use(selector)[0] ?? null;
  // A composer whose text Follow-up can't read is no composer (shared/composer-text.ts).
  return readsText(composer) ? composer : null;
}

/** Two reads of Paseo's composers name the same agent: Paseo hands out one handle per agent's composer state. */
export const sameComposer = (a: ComposerText | null, b: ComposerText | null): boolean => !!a && a === b;

/**
 * Whether `agentId`'s chat is the one focused beside this surface (the workspace panel beside Paseo's agent view is
 * not told which agent that is). True only when Paseo's focused composer is that agent's; false on a host without
 * composers, for another agent, or for null.
 */
export function useChatBeside(agentId: string | null, use: UseComposers | null = useHostComposers): boolean {
  const focused = useComposer({ focused: true }, use);
  const mine = useComposer({ agentId: agentId ?? "" }, use);
  return !!agentId && sameComposer(focused, mine);
}
