import { monitorEventLoopDelay, performance, type ELDHistogram } from "node:perf_hooks";

/**
 * Which RPCs are slow, and whether the worker's event loop was the reason (2026-11-11: Paseo's daemon logs a slow
 * `plugin.rpc.invoke.request` without naming the plugin or method). Every handler runs through `timed`; one that takes
 * longer than `slowMs` (the ack budget; it was 1 s, which hid most of the desktop app's slow calls) logs one line to the plugin's output (daemon.log "Plugin output"):
 *
 *   [follow-up] slow rpc follow.brief-action(sign_off) 31204 ms (event loop since last: p99 21 ms, max 48 ms)
 *
 * An RPC that dispatches by a `tool` or `action` field names it in brackets (`rpcLabel`): 2026-11-29, all 27 slow lines
 * in 15 h read `follow.agent-act`, the stdio bridge's one RPC for every action tool, so none said which tool was slow.
 *
 * A long duration with a small event-loop delay means the handler awaited something (Paseo, GitHub, a file); a large
 * delay means synchronous work blocked every RPC. Nothing runs between calls: no timer, no polling.
 */
/** The ack budget every client RPC is held to (tests/rpc-ack.test.ts): a call slower than it is the one to fix. */
export const RPC_SLOW_MS = 500;

/** The RPC's name, plus the tool or action it dispatches to when its input names one (`follow.agent-act(link_item)`). */
export function rpcLabel(name: string, input: unknown): string {
  if (!input || typeof input !== "object") return name;
  const { tool, action } = input as { tool?: unknown; action?: unknown };
  const what = typeof tool === "string" ? tool : typeof action === "string" ? action : null;
  return what && /^[\w.-]{1,60}$/.test(what) ? `${name}(${what})` : name;
}

export class RpcTiming {
  private loop: ELDHistogram | null = null;
  constructor(private slowMs = RPC_SLOW_MS, private log: (line: string) => void = line => console.warn(line)) {}
  start(): void { if (!this.loop) { this.loop = monitorEventLoopDelay({ resolution: 20 }); this.loop.enable(); } }
  stop(): void { this.loop?.disable(); this.loop = null; }
  timed<A extends unknown[], R>(name: string, run: (...args: A) => R | Promise<R>): (...args: A) => Promise<R> {
    return async (...args: A) => {
      const start = performance.now();
      try { return await run(...args); }
      finally { this.note(rpcLabel(name, args[0]), performance.now() - start); }
    };
  }
  private note(name: string, ms: number): void {
    if (ms < this.slowMs) return;
    const loop = this.loop;
    const delay = loop && loop.count ? ` (event loop since last: p99 ${Math.round(loop.percentile(99) / 1e6)} ms, max ${Math.round(loop.max / 1e6)} ms)` : "";
    loop?.reset();
    this.log(`[follow-up] slow rpc ${name} ${Math.round(ms)} ms${delay}`);
  }
}
