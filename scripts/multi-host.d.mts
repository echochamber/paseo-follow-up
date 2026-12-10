/** Types for scripts/multi-host.mjs, for tests that import it. */
export const REGISTRY_KEY: string;
export type HostInput = { serverId: string; label?: string; port: number; at?: string };
export type HostProfileEntry = {
  serverId: string; label: string; appearance: { color: string; badgeDisplay: null }; lifecycle: Record<string, never>;
  connections: { id: string; type: "directTcp"; endpoint: string }[]; preferredConnectionId: string; createdAt: string; updatedAt: string;
};
export function hostProfile(input: HostInput): HostProfileEntry;
export function registryValue(hosts: HostInput[]): string;
export function pageOrigins(port: number): string[];
export function followUpHosts(mode: string): ("a" | "b")[];
export type TextBox = { text: string; x: number; y: number; width: number; height: number };
export function titlesListed(boxes: TextBox[], titles: string[], region?: { left: number; right: number } | null): string[];
