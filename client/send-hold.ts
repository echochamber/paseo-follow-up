import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { usageRpc } from "../shared/contracts";
import { autoSendHold } from "../shared/sending";
import { USAGE_POLL_MS } from "../shared/usage";
import type { Resources } from "../shared/resources";
import { sharedRead, USAGE_SHARED_MS } from "./shared-read";
import { appVisible, onVisible } from "./visibility";

/**
 * The machine-wide auto-send hold for the workspace view (invariant 295): the same words Home's Sending group shows
 * (shared/sending.ts autoSendHold). Read only while a surface on screen has a queued fix (`active`), through Home's
 * shared read of follow.usage, once a minute while the app is visible: one reading for every surface, none while
 * nothing is queued, so an idle client adds no request (invariant 18).
 */
let resources: Resources | null = null;
let users = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let offVisible: (() => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function start(read: () => Promise<{ resources?: Resources | null }>) {
  const run = async () => {
    timer = null;
    if (!users) return;
    try {
      const next = (await sharedRead("follow.usage", read, USAGE_SHARED_MS)).resources ?? null;
      if (JSON.stringify(next) !== JSON.stringify(resources)) { resources = next; emit(); }
    } catch { /* keep the last reading */ }
    if (users && appVisible()) timer = setTimeout(() => void run(), USAGE_POLL_MS);
  };
  offVisible = onVisible(() => { if (users && !timer) void run(); });
  void run();
}

function stop() {
  if (timer) clearTimeout(timer);
  timer = null; offVisible?.(); offVisible = null;
}

export function useAutoSendHold(active: boolean): string | null {
  const usage = useRef(useRpc(usageRpc));
  useEffect(() => {
    if (!active) return;
    if (users++ === 0) start(() => usage.current({}) as Promise<{ resources?: Resources | null }>);
    return () => { if (--users === 0) stop(); };
  }, [active]);
  const r = useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => resources, () => null);
  return active ? autoSendHold(r, Date.now()) : null;
}
