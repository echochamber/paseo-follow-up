import { Platform } from "react-native";
import type { z } from "zod";
import type { clientDropSchema } from "../shared/contracts";

type Drop = z.infer<typeof clientDropSchema>;
/**
 * Reports a part the workspace view left out to the daemon (server/client-drops.ts, invariant 266), fire and forget.
 * index.client.tsx hands the sender in; until then, and when the call fails, nothing happens. At most REPORTS_PER_RUN
 * reports per app run, so a part that throws on every draw can't flood the host.
 */
let send: ((drop: Drop) => Promise<unknown>) | null = null;
export const setDropSender = (fn: typeof send) => { send = fn; };
export const REPORTS_PER_RUN = 20;
let sent = 0;
const seen = new Set<string>();

/** The error's message and its first stack lines, as code reports them (no data of the developer's is added). */
export function dropOf(part: Drop["part"], section: string | null, error: unknown): Drop {
  const e = error as { message?: unknown; stack?: unknown } | null;
  const message = String(e?.message ?? error ?? "Unknown error").slice(0, 300);
  const stack = typeof e?.stack === "string" ? e.stack.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith(message.slice(0, 40))).slice(0, 5).map(l => l.slice(0, 200)) : [];
  const os = String(Platform.OS ?? "unknown").toLowerCase().replace(/[^a-z]/g, "").slice(0, 20) || "unknown";
  return { part, section: section && /^[a-z-]{1,40}$/.test(section) ? section : null, message, stack, platform: os };
}

export function reportDrop(part: Drop["part"], section: string | null, error: unknown): void {
  if (!send || sent >= REPORTS_PER_RUN) return;
  const drop = dropOf(part, section, error);
  const key = `${drop.part}|${drop.section}|${drop.message}`;
  if (seen.has(key)) return;
  seen.add(key); sent++;
  try { void send(drop).catch(() => undefined); } catch { /* never throws into a render */ }
}

/** Tests: forget what was sent. */
export const resetDropReports = () => { sent = 0; seen.clear(); };
