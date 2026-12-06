import type { DispatchRecord } from "../shared/dispatch";
import { dispatchToast, shortTitle, type DispatchToast } from "../shared/new-view";
import { errorText } from "../shared/errors";
import { featureOnNow } from "./features";
import { dismissToast, pushToast, updateToast, type ToastAction } from "./toast-store";

/**
 * The toast that follows a dispatch once Dispatch has closed (dispatch-is-quick, docs/dispatch.md): picking an
 * action closes the sheet at once and this says "Starting <short title>…", then "Started" with Open workspace and
 * Undo, or "didn't start" with the remedy. It reads the one record a second only while that dispatch starts, and
 * stops once it settles, is queued for Paseo (the worker retries; Home's row shows it) or after FOLLOW_LIMIT_MS.
 * A failure also stays on Home's row for an hour, so a missed toast loses nothing.
 */

export type FollowDeps = {
  read: () => Promise<{ records: DispatchRecord[] }>;
  undo: (dispatchId: string) => Promise<DispatchRecord>;
  /** Absent where Paseo gave no navigation: the toast then offers no Open. */
  openWorkspace?: (workspaceId: string) => void;
  /** Reopens Dispatch on the record's source with the remedy's field open (null: Try again). */
  retry: (r: DispatchRecord, field: "agent" | "base" | null) => void;
};

export const FOLLOW_BEAT_MS = 1000;
export const FOLLOW_LIMIT_MS = 3 * 60_000;
const STARTED_MS = 10_000;
const FAILED_MS = 15_000;

/**
 * Who hears that a followed dispatch settled: Home, whose row re-reads then on a Paseo without feeds (it read when
 * Dispatch closed, which is now before the dispatch finished). One call per dispatch, never a timer.
 */
const settledListeners = new Set<() => void>();
export function onDispatchSettled(listener: () => void): () => void { settledListeners.add(listener); return () => { settledListeners.delete(listener); }; }
const settled = () => { for (const l of [...settledListeners]) { try { l(); } catch { /* a listener's error is its own */ } } };

/** Dispatches a toast follows now or did: Home's row doesn't say them again. */
const followed = new Set<string>();
export const isFollowed = (dispatchId: string) => followed.has(dispatchId);

function buttons(r: DispatchRecord, v: DispatchToast, deps: FollowDeps): ToastAction[] {
  const name = shortTitle(r);
  return v.actions.flatMap((a): ToastAction[] => {
    if (a === "open") return r.workspaceId && deps.openWorkspace ? [{ label: "Open workspace", onPress: () => deps.openWorkspace!(r.workspaceId!) }] : [];
    if (a === "undo") return [{ label: "Undo", onPress: () => { deps.undo(r.id).then(() => pushToast("success", `Undone: ${name}`), e => pushToast("error", errorText(e))); } }];
    return [{ label: v.retry?.label ?? "Try again", onPress: () => deps.retry(r, v.retry?.field ?? null) }];
  });
}

/** Starts following `first` (the record follow.dispatch answered with). Returns a stop for tests and teardown. */
export function followDispatch(first: DispatchRecord, deps: FollowDeps): () => void {
  followed.add(first.id);
  let toast = -1;
  let said = "";
  const say = (r: DispatchRecord): boolean => {
    const v = dispatchToast(r, Date.now());
    if (v.message === said && !v.done) return false;
    said = v.message;
    const acts = buttons(r, v, deps);
    const opts = !v.done ? { durationMs: FOLLOW_LIMIT_MS + 30_000, keep: true } : v.tone === "success" ? { durationMs: STARTED_MS, keep: true } : v.tone === "warning" ? { durationMs: FAILED_MS, keep: true } : {};
    // Dismissed while it ran: the outcome is still said, as a toast of its own.
    if (toast < 0 || !updateToast(toast, v.tone, v.message, acts, opts)) toast = pushToast(v.tone, v.message, acts, opts);
    return v.done;
  };
  if (say(first)) { settled(); return () => {}; }
  const since = Date.now();
  let asked = 0, shown = 0, over = false;
  // A fixed beat, not a chain: a read that fails or never answers mustn't end the follow. The newest answer wins.
  const timer = setInterval(() => {
    if (over) return;
    // Dispatch turned off while it started (invariant 242): no more reads, and its toast goes.
    if (!featureOnNow("dispatch")) { stop(); settled(); if (toast >= 0) dismissToast(toast); return; }
    if (Date.now() - since > FOLLOW_LIMIT_MS) {
      stop(); settled();
      const name = shortTitle(first);
      if (!updateToast(toast, "info", `${name} is still starting; Home shows it.`)) pushToast("info", `${name} is still starting; Home shows it.`);
      return;
    }
    const n = ++asked;
    deps.read().then(res => {
      if (over || n <= shown) return;
      const r = res.records.find(x => x.id === first.id);
      if (!r) return;
      shown = n;
      if (say(r)) { stop(); settled(); }
    }).catch(() => undefined);
  }, FOLLOW_BEAT_MS);
  const stop = () => { over = true; clearInterval(timer); };
  return stop;
}
