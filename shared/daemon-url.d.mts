/** Shared by the worker, the generated standalone bridge and the update watchdog. */
export function daemonUrl(config: { daemon?: { listen?: string } }, override?: string): string;
export function daemonSocketPath(url: string, home?: string): string | null;
export function daemonSocketFactory(WebSocket: new (url: string, protocols?: string | string[], options?: Record<string, unknown>) => unknown, home?: string): (url: string, options?: { protocols?: string | string[]; headers?: Record<string, string> }) => unknown;
export function daemonFailure(url: string, error: unknown): string;
