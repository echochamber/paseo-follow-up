import { z } from "zod";

/**
 * What another plugin needs the developer for (`follow.attention-set`, invariant 262
 * `another-plugin-s-ask-is-one-needs-you-row`): a plugin hands Follow-up the few things only a person can fix (a guard
 * that couldn't resume, a disk nearly full), and each shows as one Needs-you row with one button that runs the owning
 * plugin's own RPC. Follow-up never names a caller: a plugin is its id, and the row says what the plugin wrote.
 *
 * - Each call replaces that source's whole set; `[]` clears it. Source plus key dedupes.
 * - Every item expires `ttlMs` after the call unless the source sends it again, so a plugin that stops can't leave a
 *   row behind.
 * - An item about a workspace Follow-up tracks is that workspace's Needs-you item (`Workspace.alerts`); any other (no
 *   workspace, or one Follow-up doesn't track) is a Home-level row at the head of Needs you, never a made-up workspace.
 * - The button calls `action.plugin`/`action.rpc` with `action.input` from Follow-up's server, only when the plugin is
 *   the source. A failed call shows on the row; the row stays until the source clears it.
 *
 * Pure: the worker (server/alerts.ts) holds the sets, and every surface reads these helpers.
 */

export const ALERT_TTL = { min: 60_000, max: 3_600_000, default: 900_000 } as const;
export const ALERT_ITEMS_MAX = 20;
/** Most sources Follow-up keeps at once; a new source past it replaces the one heard from longest ago. */
export const ALERT_SOURCES_MAX = 32;
const ACTION_INPUT_BYTES = 4096;

export const pluginIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const words = (max: number) => z.string().trim().min(1).max(max);

const actionSchema = z.strictObject({
  label: words(40), plugin: pluginIdSchema, rpc: z.string().trim().min(1).max(120),
  input: z.unknown().optional(),
}).refine(a => a.input === undefined || jsonBytes(a.input) <= ACTION_INPUT_BYTES, `action.input must be JSON of at most ${ACTION_INPUT_BYTES} bytes`);

const jsonBytes = (value: unknown): number => {
  try {
    const s = JSON.stringify(value);
    if (s === undefined) return Infinity;
    // UTF-8 length without Buffer (shared code also runs in the app).
    let n = 0;
    for (const ch of s) { const c = ch.codePointAt(0)!; n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; }
    return n;
  } catch { return Infinity; }
};

export const alertItemSchema = z.strictObject({
  key: words(120),
  workspaceId: z.string().min(1).max(200).optional(),
  agentId: z.string().min(1).max(200).optional(),
  title: words(120),
  detail: z.string().trim().max(240).optional(),
  severity: z.enum(["warning", "critical"]),
  action: actionSchema.optional(),
});

/** The contract (~/attention-contract.md): fixed; adopters code against it. */
export const attentionSetInput = z.strictObject({
  source: pluginIdSchema,
  ttlMs: z.number().int().min(ALERT_TTL.min).max(ALERT_TTL.max).optional(),
  items: z.array(alertItemSchema).max(ALERT_ITEMS_MAX),
}).refine(i => new Set(i.items.map(x => x.key)).size === i.items.length, "Each item's key must be unique within the set.")
  .refine(i => i.items.every(x => !x.action || x.action.plugin === i.source), "An item's action must call the plugin that sends it (action.plugin equals source).");
export type AttentionSetInput = z.infer<typeof attentionSetInput>;
export const attentionSetOutput = z.object({ accepted: z.number().int(), expiresAt: z.string() });

/** One item as Follow-up keeps it. `since` is when it first came (a resend keeps it); `failed`, the button's last failure. */
export const alertSchema = z.object({
  source: pluginIdSchema, key: z.string().max(120),
  workspaceId: z.string().max(200).nullable(), agentId: z.string().max(200).nullable(),
  title: z.string().max(120), detail: z.string().max(240).nullable(),
  severity: z.enum(["warning", "critical"]),
  action: z.object({ label: z.string().max(40), plugin: pluginIdSchema, rpc: z.string().max(120), input: z.unknown().optional() }).nullable(),
  since: z.string(), expiresAt: z.string(),
  failed: z.object({ at: z.string(), text: z.string().max(300) }).nullable().default(null),
});
export type Alert = z.infer<typeof alertSchema>;

/** An alert's id across sources: `<source>/<key>`. */
export const alertId = (a: Pick<Alert, "source" | "key">) => `${a.source}/${a.key}`;
/** The Needs-you item key for a workspace's alert (`dismiss_item`, `Workspace.dismissed`). */
export const alertNeedKey = (a: Pick<Alert, "source" | "key">) => `alert:${alertId(a)}`;
/** Parses `alert:<source>/<key>` or `<source>/<key>`. */
export function parseAlertId(id: string): { source: string; key: string } | null {
  const m = /^(?:alert:)?([a-z0-9][a-z0-9-]{0,63})\/(.+)$/.exec(id);
  return m ? { source: m[1]!, key: m[2]! } : null;
}

/** Live: not past its expiry at `now`. */
export const alertLive = (a: Pick<Alert, "expiresAt">, now: number) => Date.parse(a.expiresAt) > now;

/** Critical first, then the oldest: the order rows and the agent's list read. */
export const alertOrder = (a: Alert, b: Alert) =>
  Number(b.severity === "critical") - Number(a.severity === "critical") || a.since.localeCompare(b.since) || alertId(a).localeCompare(alertId(b));

/**
 * One source's call applied to what is held: every item of that source goes, the call's items come in with
 * `expiresAt = now + ttl`. An item sent again (same source and key) keeps its `since`, and its `failed` while it reads
 * the same (a new title is a new fact, so the old failure no longer describes it). Other sources' items are untouched.
 */
export function applySet(held: readonly Alert[], input: AttentionSetInput, now: number): Alert[] {
  const ttl = input.ttlMs ?? ALERT_TTL.default;
  const expiresAt = new Date(now + ttl).toISOString();
  const before = new Map(held.filter(a => a.source === input.source).map(a => [a.key, a]));
  const next = input.items.map((i): Alert => {
    const was = before.get(i.key);
    const same = !!was && was.title === i.title && was.severity === i.severity;
    return {
      source: input.source, key: i.key, workspaceId: i.workspaceId ?? null, agentId: i.agentId ?? null,
      title: i.title, detail: i.detail?.trim() || null, severity: i.severity,
      action: i.action ? { label: i.action.label, plugin: i.action.plugin, rpc: i.action.rpc, ...(i.action.input !== undefined ? { input: i.action.input } : {}) } : null,
      since: was?.since ?? new Date(now).toISOString(), expiresAt,
      failed: same ? was!.failed : null,
    };
  });
  return [...held.filter(a => a.source !== input.source), ...next];
}

/**
 * What a Home-level row says. Its title is what the plugin wrote; the line is its detail, the workspace it names when
 * Follow-up doesn't track it, and a failed button's reason. The plugin's id stays in the screen-reader label only.
 */
export function alertRowWords(a: Alert, workspaceTitle?: string | null): { title: string; line: string | null; failed: string | null; label: string } {
  const where = a.workspaceId ? (workspaceTitle ? `In ${workspaceTitle}` : null) : null;
  const line = [a.detail, where].filter(Boolean).join(" · ") || null;
  const failed = a.failed ? `Didn't work: ${a.failed.text}` : null;
  const label = [a.severity === "critical" ? `Urgent: ${a.title}` : a.title, line, failed, a.source === "follow-up" ? null : `From the ${a.source} plugin`].filter(Boolean).join(". ");
  return { title: a.title, line, failed, label };
}

/** A failed call's reason, as one short sentence for the row. */
export function actionFailure(result: { status: "absent"; reason: string } | { status: "unknown"; reason: string; message: string }, plugin: string): string {
  if (result.status === "absent") return result.reason === "no-method" ? `${plugin} is too old for this button. Open it to fix this there.` : `${plugin} isn't running. Open it to fix this there.`;
  if (result.reason === "timeout") return `${plugin} didn't answer in time.`;
  const m = result.message.replace(/\s+/g, " ").trim();
  return (m.length > 200 ? `${m.slice(0, 199)}…` : m) || `${plugin} couldn't do it.`;
}
