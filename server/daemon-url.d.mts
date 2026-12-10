/** Shared by the worker, the generated standalone bridge and the update watchdog. */
import type { WebSocketConstructor, WebSocketFactory } from "./daemon-endpoint/index.mjs";
export function daemonUrl(config: { daemon?: { listen?: string } }, override?: string): string;
export function daemonSocketPath(url: string, home?: string): string | null;
export function socketBesideClient(entry: string): WebSocketConstructor | null;
export function daemonSocketFactory(WebSocket: WebSocketConstructor, home?: string): WebSocketFactory;
export function daemonFailure(url: string, error: unknown): string;
export function localCredentialFor(home: string, url: string): string | null;
export function daemonAuth(home: string | null | undefined, url: string | undefined, password?: string, fallback?: string): { password?: string; localCredential?: () => string | undefined };
