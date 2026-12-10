import { AVATAR_PX, GITHUB_AVATAR_HOST, MAX_AVATAR_BYTES, parseAvatarKey } from "../shared/avatars";
import { sniffImageType } from "../shared/images";

/**
 * People's pictures for every face the client draws (invariant 393, `every-person-draws-one-face`,
 * docs/prs.md#faces). The worker reads each one from the person's forge once and keeps it in memory, bounded:
 * at most `AVATARS_KEPT` pictures and `AVATAR_KEPT_BYTES` in all (the oldest dropped first), each kept `AVATAR_KEEP_MS` (a miss `AVATAR_MISS_MS`, so a failure isn't retried on
 * every draw), one read in flight per key, `AVATAR_TIMEOUT_MS` per read, `MAX_AVATAR_BYTES` per picture and only image
 * bytes. Any failure (the network, a non-image, too big, a timeout, an unknown login) is `null`, and the client keeps
 * the initials. Nothing is written to disk.
 *
 * - GitHub: `avatars.githubusercontent.com/<login>`, which serves people, bots and the "no picture" default alike.
 * - GitLab: the host's own user record (`users?username=`, through glab's auth) names `avatar_url`; only https on that
 *   host or Gravatar is fetched.
 */
export const AVATARS_KEPT = 500;
/** The kept pictures' total size (their data: URLs), whatever the count; the oldest go first. */
export const AVATAR_KEPT_BYTES = 8 * 1024 * 1024;
export const AVATAR_KEEP_MS = 6 * 3600_000;
export const AVATAR_MISS_MS = 15 * 60_000;
export const AVATAR_TIMEOUT_MS = 8_000;
/** Reads at once; the rest of a batch waits its turn. */
const PARALLEL = 6;
const GRAVATAR = ["www.gravatar.com", "secure.gravatar.com", "gravatar.com"];

export type AvatarDeps = {
  fetch?: typeof fetch;
  now?: () => number;
  /** GitHub's avatar base (tests); else FOLLOW_UP_AVATAR_BASE (harness), else avatars.githubusercontent.com. */
  githubBase?: string;
  /** A GitLab user's `avatar_url` on a host, or null. */
  gitlabAvatarUrl?: (host: string, login: string) => Promise<string | null>;
};

type Entry = { until: number; value: Promise<string | null>; bytes: number };

export class Avatars {
  private kept = new Map<string, Entry>();
  private keptBytes = 0;
  private running = 0;
  private waiting: (() => void)[] = [];
  constructor(private d: AvatarDeps = {}) {}
  private now() { return (this.d.now ?? Date.now)(); }

  /** Each key's picture as a `data:` URL, or null (keep the initials). Unknown keys read null. */
  async read(keys: readonly string[]): Promise<Record<string, string | null>> {
    const out: Record<string, string | null> = {};
    await Promise.all([...new Set(keys)].map(async k => { out[k] = await this.one(k); }));
    return out;
  }

  private one(key: string): Promise<string | null> {
    const at = this.now();
    const hit = this.kept.get(key);
    if (hit && hit.until > at) { this.kept.delete(key); this.kept.set(key, hit); return hit.value; }
    const entry: Entry = { until: at + AVATAR_KEEP_MS, value: Promise.resolve(null), bytes: 0 };
    entry.value = this.slot(() => this.load(key)).catch(() => null).then(v => {
      if (v === null) entry.until = this.now() + AVATAR_MISS_MS;
      else if (this.kept.get(key) === entry) { entry.bytes = v.length; this.keptBytes += v.length; this.trim(); }
      return v;
    });
    this.drop(key); this.kept.set(key, entry);
    this.trim();
    return entry.value;
  }

  /** Drop the oldest until the count and the bytes fit. */
  private trim() {
    while (this.kept.size > AVATARS_KEPT || this.keptBytes > AVATAR_KEPT_BYTES) this.drop(this.kept.keys().next().value!);
  }

  private drop(key: string) {
    const e = this.kept.get(key);
    if (!e) return;
    this.keptBytes -= e.bytes;
    this.kept.delete(key);
  }

  private async slot<T>(run: () => Promise<T>): Promise<T> {
    if (this.running >= PARALLEL) await new Promise<void>(r => this.waiting.push(r));
    this.running++;
    try { return await run(); } finally { this.running--; this.waiting.shift()?.(); }
  }

  private async load(key: string): Promise<string | null> {
    const parts = parseAvatarKey(key);
    if (!parts) return null;
    if (parts.host === GITHUB_AVATAR_HOST) {
      // FOLLOW_UP_AVATAR_BASE points harness daemons at the fake GitHub's invented faces (scripts/fake-github.mjs).
      const base = (this.d.githubBase ?? process.env.FOLLOW_UP_AVATAR_BASE ?? "https://avatars.githubusercontent.com").replace(/\/$/, "");
      return this.picture(`${base}/${encodeURIComponent(parts.login)}?s=${AVATAR_PX}`, [new URL(base).hostname], base.startsWith("http://"));
    }
    const url = await this.d.gitlabAvatarUrl?.(parts.host, parts.login).catch(() => null);
    if (!url) return null;
    let u: URL; try { u = new URL(url); } catch { return null; }
    if (u.hostname === "www.gravatar.com" || u.hostname === "secure.gravatar.com") u.searchParams.set("s", String(AVATAR_PX));
    else u.searchParams.set("width", String(AVATAR_PX));
    return this.picture(u.toString(), [parts.host.replace(/:\d+$/, ""), ...GRAVATAR]);
  }

  /** One picture: https on an allowed host (redirects too), image bytes, under the cap, inside the timeout. */
  private async picture(url: string, hosts: readonly string[], plain = false): Promise<string | null> {
    const allowed = (s: string) => { try { const u = new URL(s); return (u.protocol === "https:" || (plain && u.protocol === "http:")) && hosts.includes(u.hostname); } catch { return false; } };
    if (!allowed(url)) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), AVATAR_TIMEOUT_MS);
    try {
      const response = await (this.d.fetch ?? fetch)(url, { signal: ctl.signal, redirect: "follow" });
      if (!response.ok || (response.url && !allowed(response.url))) return null;
      if (Number(response.headers.get("content-length") ?? 0) > MAX_AVATAR_BYTES) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > MAX_AVATAR_BYTES) return null;
      const type = sniffImageType(bytes.subarray(0, 16));
      return type ? `data:${type};base64,${Buffer.from(bytes).toString("base64")}` : null;
    } catch { return null; } finally { clearTimeout(timer); }
  }
}
