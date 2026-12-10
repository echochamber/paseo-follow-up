import { z } from "zod";
import { forgeOf, gitlabParts } from "./forge";

/**
 * People's pictures (invariant 393, `every-person-draws-one-face`, docs/prs.md#faces). Every place that draws a
 * person (PR rows, reviewers, the pane's People and threads, the stats page) draws `Disc` (client/pr-detail.tsx), and
 * Disc asks for the person's forge picture by an avatar key: the forge's host and the login. The worker reads the
 * picture from the forge itself (GitHub's avatar host, the GitLab host's own user record) and hands back a `data:` URL,
 * so the client never loads a remote image on render. Initials stay under it while it loads and whenever it fails.
 */
export const GITHUB_AVATAR_HOST = "github.com";
/** Most keys per `follow.avatars` read; a page asks in batches this size. */
export const AVATARS_PER_READ = 100;
/** The picture size asked for: twice the largest disc (22 px), for sharp edges on high-density screens. */
export const AVATAR_PX = 64;
/** A picture's bytes cap: avatars at 64 px are a few KB; anything larger isn't one. */
export const MAX_AVATAR_BYTES = 256 * 1024;

const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(\[bot\])?$/;
const HOST = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;

/** The avatar key for a login on a repository's forge, or null for a team (`@org/team`), a ghost or a malformed login. */
export function avatarKey(repo: string | null | undefined, login: string | null | undefined): string | null {
  if (!login || login === "ghost" || !LOGIN.test(login)) return null;
  const host = repo && forgeOf(repo) === "gitlab" ? gitlabParts(repo).host.toLowerCase() : GITHUB_AVATAR_HOST;
  return `${host}/${login}`;
}

/** A key's parts, or null when it isn't one `avatarKey` makes. */
export function parseAvatarKey(key: string): { host: string; login: string } | null {
  const at = key.lastIndexOf("/");
  if (at <= 0) return null;
  const host = key.slice(0, at), login = key.slice(at + 1);
  return HOST.test(host) && LOGIN.test(login) ? { host, login } : null;
}

export const avatarKeySchema = z.string().max(400).refine(k => parseAvatarKey(k) !== null, "Not an avatar key (host/login).");

/**
 * The client's one loader: every face on screen asks it for its key, and it reads what isn't known yet in batches of
 * `AVATARS_PER_READ` per `delayMs` window, never once per draw. A picture read once (or a null) is kept for the
 * session; a failed read leaves the keys unknown for `RETRY_MS`, then asks again on the next draw.
 */
export const AVATAR_BATCH_MS = 30;
export const AVATAR_RETRY_MS = 5 * 60_000;
export class AvatarLoader {
  private known = new Map<string, string | null>();
  private failed = new Map<string, number>();
  private pending = new Set<string>();
  private asked = new Set<string>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private read: (keys: string[]) => Promise<Record<string, string | null>>, private now: () => number = Date.now, private delayMs = AVATAR_BATCH_MS) {}
  setReader(read: (keys: string[]) => Promise<Record<string, string | null>>) { this.read = read; }
  /** The key's picture, null when there is none (or not yet), asking for it once. */
  get(key: string | null): string | null {
    if (!key) return null;
    if (this.known.has(key)) return this.known.get(key)!;
    if (this.asked.has(key) || (this.failed.get(key) ?? 0) > this.now()) return null;
    this.asked.add(key); this.pending.add(key);
    this.timer ??= setTimeout(() => { this.timer = null; void this.flush(); }, this.delayMs);
    return null;
  }
  /** Drops a picture that wouldn't draw, so the face keeps its initials. */
  broken(key: string) { if (this.known.get(key)) { this.known.set(key, null); this.emit(); } }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  async flush(): Promise<void> {
    const keys = [...this.pending]; this.pending.clear();
    for (let i = 0; i < keys.length; i += AVATARS_PER_READ) {
      const batch = keys.slice(i, i + AVATARS_PER_READ);
      try {
        const got = await this.read(batch);
        for (const k of batch) this.known.set(k, typeof got[k] === "string" ? got[k]! : null);
      } catch {
        for (const k of batch) { this.asked.delete(k); this.failed.set(k, this.now() + AVATAR_RETRY_MS); }
      }
    }
    this.emit();
  }
  private emit() { for (const l of this.listeners) l(); }
}
