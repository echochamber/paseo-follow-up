/**
 * A review on a GitLab merge request's description (invariant 410, `gitlab-review-is-draft-notes`; docs/prs.md
 * "Reviews on the description"). Loaded on demand like the rest of GitLab (invariant 335): only server/pr-review.ts's
 * GitLab path imports it, through index.server.ts's dynamic import, so a GitHub-only host never loads it.
 *
 * GitLab has what GitHub lacks: a comment outside the diff is its own resolvable discussion, and an image can be
 * uploaded. So Submit sends, all through glab argument arrays (invariant 336):
 *
 * 1. one draft note per comment, in description order (`POST …/draft_notes`, no `position`): the quote and the words,
 *    or, for a box on one of the project's uploaded images: a PNG with the box drawn into its pixels, uploaded first
 *    (`POST projects/:id/uploads`, `--form file=@…`; `drawBoxOnPng`, Node's zlib only); any other type embedded as it
 *    is, the box only in words (invariant 411);
 * 2. `POST …/draft_notes/bulk_publish` with the summary (`note`), `reviewer_state` (reviewed or requested_changes) and,
 *    on GitLab 19.7 and later, `ids`: only Follow-up's drafts. Before 19.7 GitLab publishes every draft the developer
 *    has on the merge request, so the review box says so first ("and 2 you started on GitLab");
 * 3. for Approve, `POST …/approve` pinned to the head the developer saw (`sha`, invariant 409), always sent: GitLab
 *    decides, and its refusal is shown in its own words.
 *
 * Note text goes in a JSON body (`--input <file>`), never a glab field, so nothing in it is read as a placeholder
 * (`:branch`) or a file (`@notes.txt`). A failure before the publish deletes the drafts it made and keeps every comment;
 * a publish whose answer is uncertain is judged by what GitLab still holds as drafts.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitlabMrApi, gitlabParts, gitlabProjectApi, gitlabUpload, parsePrKey, prUrl, refOf } from "../shared/forge";
import { MAX_IMAGE_BYTES, sniffImageType } from "../shared/images";
import { drawBoxOnPng } from "./png-box";
import { gitlabNote, imageIn, inDescriptionOrder, originalImage, type ReviewComment, type ReviewEvent } from "../shared/pr-review";
import { GithubWriteError } from "./github";
import { glabArgs, type Gitlab } from "./gitlab";

type Node = Record<string, any>;
export type GitlabLab = Pick<Gitlab, "readNow" | "bytesNow" | "writeOn" | "approve">;

/** The merge request as Submit reads it, once: never guessed from the list. */
export type GitlabMrForReview = {
  open: boolean; head: string; mine: boolean | undefined; body: string; url: string;
  /** The developer already approved it (Approve then sends nothing more). */
  approved: boolean;
  /** Draft notes the developer already has on it in GitLab: they go along when the host can't publish only some. */
  drafts: number;
  /** Whether bulk_publish takes `ids` (GitLab 19.7 and later). */
  only: boolean;
};

/** GitLab's reviewer_state for each verdict; Approve records its own state with the approval. */
export const REVIEWER_STATE: Record<ReviewEvent, "reviewed" | "requested_changes" | null> = { comment: "reviewed", request_changes: "requested_changes", approve: null };
/** The first GitLab whose bulk_publish takes `ids` (draft_notes.md: "introduced in GitLab 19.7"). */
export const IDS_SINCE: readonly [number, number] = [19, 7];
const VERSION_MS = 60 * 60_000;

/** "19.7.0-ee" → [19, 7]; null when it doesn't read as a version. */
export function versionOf(v: unknown): [number, number] | null {
  const m = typeof v === "string" ? /^(\d+)\.(\d+)/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2])] : null;
}
export const takesIds = (v: [number, number] | null) => !!v && (v[0] > IDS_SINCE[0] || v[0] === IDS_SINCE[0] && v[1] >= IDS_SINCE[1]);

/** `glab api --method <m> … --input <file> <path>`: a JSON body from a file, the path last. */
export function glabJsonArgs(repo: string, method: "POST" | "PUT" | "DELETE", path: string, input?: string): string[] {
  const call = glabArgs(gitlabParts(repo).host, path, {});
  return ["api", "--method", method, ...(input ? ["--input", input] : []), ...call.args.slice(1)];
}
/** `glab api --method POST --form file=@<file> projects/<id>/uploads`: a multipart upload (glab 1.132.0's --form). */
export function glabUploadArgs(repo: string, file: string): string[] {
  const call = glabArgs(gitlabParts(repo).host, gitlabProjectApi(repo, "/uploads"), {});
  return ["api", "--method", "POST", "--form", `file=@${file}`, ...call.args.slice(1)];
}

export class GitlabReview {
  private versions = new Map<string, { until: number; v: Promise<[number, number] | null> }>();
  private users = new Map<string, { until: number; login: Promise<string | null> }>();
  constructor(private lab: GitlabLab, private now = Date.now) {}

  private me(repo: string): Promise<string | null> {
    const host = gitlabParts(repo).host; const hit = this.users.get(host);
    if (hit && hit.until > this.now()) return hit.login;
    const login = this.lab.readNow(repo, "user").then(u => typeof (u as Node)?.username === "string" ? (u as Node).username as string : null, () => null);
    this.users.set(host, { until: this.now() + VERSION_MS, login });
    return login;
  }
  private version(repo: string): Promise<[number, number] | null> {
    const host = gitlabParts(repo).host; const hit = this.versions.get(host);
    if (hit && hit.until > this.now()) return hit.v;
    const v = this.lab.readNow(repo, "version").then(x => versionOf((x as Node)?.version), () => null);
    this.versions.set(host, { until: this.now() + VERSION_MS, v });
    return v;
  }

  /** The merge request, its approvals, the developer's own drafts on it, and whether the host publishes only some. */
  async read(key: string): Promise<GitlabMrForReview> {
    const ref = parsePrKey(key);
    if (!ref) throw new Error("Not a merge request key.");
    const { repo, number } = ref;
    const [mr, approvals, drafts, me, version] = await Promise.all([
      this.lab.readNow(repo, gitlabMrApi(repo, number)).catch((e: unknown) => { throw new Error(`GitLab didn't return ${refOf(repo, number)}: ${(e as Error).message}`); }) as Promise<Node>,
      this.lab.readNow(repo, gitlabMrApi(repo, number, "/approvals")).catch(() => null) as Promise<Node | null>,
      this.lab.readNow(repo, gitlabMrApi(repo, number, "/draft_notes?per_page=100")).catch(() => []) as Promise<unknown>,
      this.me(repo), this.version(repo),
    ]);
    if (!mr || typeof mr.sha !== "string") throw new Error(`GitLab didn't return ${refOf(repo, number)}.`);
    const author = typeof mr.author?.username === "string" ? mr.author.username as string : null;
    return {
      open: mr.state === "opened" || mr.state === "locked", head: mr.sha, body: typeof mr.description === "string" ? mr.description : "",
      url: typeof mr.web_url === "string" && mr.web_url ? mr.web_url : prUrl(repo, number),
      mine: me && author ? me.toLowerCase() === author.toLowerCase() : undefined,
      approved: approvals?.user_has_approved === true,
      drafts: Array.isArray(drafts) ? drafts.length : 0, only: takesIds(version),
    };
  }

  /**
   * The image comment's picture (invariant 411): for a PNG among the project's uploads, the same picture with the box
   * drawn into its pixels, uploaded (`drawn`); for any other image type the original as it is, the box only in words.
   * Null when it can't be read or uploaded (not one of the project's uploads, over 5 MB, not an image): the comment keeps
   * the original image and words, never a failure.
   */
  async boxedUpload(repo: string, c: Pick<ReviewComment, "image">): Promise<{ markdown: string; drawn: boolean } | null> {
    const img = c.image; if (!img?.box) return null;
    const up = gitlabUpload(repo, img.src); if (!up) return null;
    const bytes = await this.lab.bytesNow(gitlabParts(repo).host, up.api, MAX_IMAGE_BYTES).catch(() => null);
    if (!bytes) return null;
    const type = sniffImageType(bytes.subarray(0, 16));
    if (!type) return null;
    if (type !== "image/png") return { markdown: originalImage(img), drawn: false };
    const boxed = await drawBoxOnPng(bytes, img.box);
    if (!boxed) return { markdown: originalImage(img), drawn: false };
    const dir = await mkdtemp(join(tmpdir(), "follow-up-box-"));
    try {
      const file = join(dir, `${(img.alt || "image").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "image"}-box.png`);
      await writeFile(file, boxed, { mode: 0o600 });
      const out = await this.lab.writeOn(repo, glabUploadArgs(repo, file), "GitLab did not confirm the image upload.", "nothing was sent");
      const md = (JSON.parse(out) as Node)?.markdown;
      return typeof md === "string" && md ? { markdown: md, drawn: true } : null;
    } catch { return null; }
    finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
  }

  /**
   * Sends the review: a draft note per comment, one publish with the summary and the verdict's state, then Approve pinned
   * to `head`. Returns how many notes went (theirs too on an older host) and, when the publish went but the approval
   * didn't, why (the comments are sent either way, so nothing is kept to send twice).
   */
  async submit(key: string, mr: GitlabMrForReview, o: { comments: readonly ReviewComment[]; summary: string; event: ReviewEvent; head: string }): Promise<{ published: number; url: string; warning?: string }> {
    const { repo, number } = parsePrKey(key)!;
    const ordered = inDescriptionOrder(o.comments, mr.body);
    const made: number[] = [];
    const dir = await mkdtemp(join(tmpdir(), "follow-up-review-"));
    const body = async (name: string, value: unknown) => { const f = join(dir, name); await writeFile(f, JSON.stringify(value), { mode: 0o600 }); return f; };
    const drop = async () => { for (const id of made) await this.lab.writeOn(repo, glabJsonArgs(repo, "DELETE", gitlabMrApi(repo, number, `/draft_notes/${id}`)), "").catch(() => undefined); };
    try {
      const write = o.comments.length || o.summary.trim() || o.event !== "approve";
      if (write) {
        for (const [i, c] of ordered.entries()) {
          const uploaded = c.image?.box ? await this.boxedUpload(repo, c) : null;
          const note = gitlabNote(c, c.image ? imageIn(mr.body, c.image)?.index : undefined, uploaded?.markdown, uploaded?.drawn);
          try {
            const out = await this.lab.writeOn(repo, glabJsonArgs(repo, "POST", gitlabMrApi(repo, number, "/draft_notes"), await body(`note-${i}.json`, { note })),
              "GitLab did not confirm a comment of the review.", "nothing was sent");
            const id = Number((JSON.parse(out) as Node)?.id);
            if (!Number.isInteger(id)) throw new GithubWriteError("GitLab didn't say which draft it made, so nothing was sent.", false);
            made.push(id);
          } catch (e) { await drop(); throw e; }
        }
        const state = REVIEWER_STATE[o.event];
        const publish = { ...(o.summary.trim() ? { note: o.summary.trim() } : {}), ...(state ? { reviewer_state: state } : {}), ...(mr.only ? { ids: made } : {}) };
        try {
          await this.lab.writeOn(repo, glabJsonArgs(repo, "POST", gitlabMrApi(repo, number, "/draft_notes/bulk_publish"), await body("publish.json", publish)),
            "GitLab did not confirm publishing the review.", "nothing was sent");
        } catch (e) {
          // Uncertain: GitLab decides. Every draft of ours gone means it published; else take ours back.
          const left = e instanceof GithubWriteError && e.uncertain && made.length
            ? await this.lab.readNow(repo, gitlabMrApi(repo, number, "/draft_notes?per_page=100")).then(d => Array.isArray(d) ? (d as Node[]).map(x => Number(x?.id)) : null, () => null)
            : null;
          if (!left || made.some(id => left.includes(id))) { await drop(); throw e; }
        }
      }
      const published = o.comments.length + (mr.only ? 0 : mr.drafts);
      if (o.event !== "approve" || mr.approved) return { published, url: mr.url };
      // Pinned to the head the developer saw: a push since is GitLab's 409 (invariant 409).
      try { await this.lab.approve({ repo, number }, o.head); }
      catch (e) {
        if (!write) throw e;
        return { published, url: mr.url, warning: `The review was sent, but GitLab didn't take the approval: ${(e as Error).message}` };
      }
      return { published, url: mr.url };
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => undefined); }
  }
}
