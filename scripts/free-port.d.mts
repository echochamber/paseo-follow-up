/** Types for scripts/free-port.mjs, for tests that import it. */
export type PortRange = { low: number; high: number };
export function ephemeralRange(read?: () => string): PortRange;
export function pickRange(range?: PortRange): PortRange;
export function freePort(o?: { host?: string; range?: PortRange; attempts?: number }): Promise<number>;
