// No imports: shared/model.ts and every gate read this without an import cycle (pause-gates-read-the-real-error).
/**
 * The line a GitLab MR keeps during the host's rate-limit pause: its last status stands, as of that time. It is what
 * Home shows, and never a failed read (gitlab-pause-keeps-the-limited-line).
 */
export const GITLAB_LIMITED = "GitLab is rate-limiting requests; status as of";
/** A PR's error that means its status is unread: any but the rate-limit pause's line. Every PR gate reads this (pause-gates-read-the-real-error):
 * with no pause it is the raw error, so GitHub's output can't move. */
export const realPrError = (error: string | null | undefined): string | null => error && !error.startsWith(GITLAB_LIMITED) ? error : null;
