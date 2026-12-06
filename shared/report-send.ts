/**
 * Report an issue's sheet (client/report-issue.tsx, docs/report-issue.md): what the report is about, the line saying
 * where it goes, and the title its workspace gets. Every report opens a workspace of its own (server/report-send.ts);
 * there is no Send to (2026-12-05: nobody needs to pick an agent for a report).
 */
export type ReportKind = "bug" | "feature" | "feedback";
/** The word a kind goes by in the sheet (its segmented control) and in a new workspace's title. */
export const KIND_WORD: Record<ReportKind, string> = { bug: "Bug", feature: "Idea", feedback: "Feedback" };
export const WORKSPACE_TITLE_MAX = 60;

/**
 * A report's new workspace: "<Kind>: <first words>", at most 60 characters, cut at a word with "…". The words are the
 * first line's first sentence of what the developer typed, or of the error when they typed nothing. No AI call.
 */
export function reportWorkspaceTitle(kind: ReportKind, text: string, error?: string | null): string {
  const word = KIND_WORD[kind];
  const source = (text.trim() ? text : error ?? "").split("\n").map(l => l.trim()).find(Boolean) ?? "";
  const sentence = source.replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, "").trim();
  if (!sentence) return `${word} report`;
  const prefix = `${word}: `;
  const room = WORKSPACE_TITLE_MAX - prefix.length;
  if (sentence.length <= room) return prefix + sentence;
  const cut = sentence.slice(0, room - 1);
  const space = cut.lastIndexOf(" ");
  const words = (space > room / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.!?-]+$/, "");
  return `${prefix}${words}…`;
}

/**
 * The workspace a report is about: the one the row menu named, else the one the sheet was opened from, while it
 * applies: only for a bug (an idea or feedback isn't about one workspace's state) and until the developer removes it.
 * Its id goes with Send as the report's subject; the agent reads that workspace's Follow-up state locally and the
 * public issue gets only structural rows (invariant 154). It is never where the report is sent.
 */
export function reportSubject(request: { about?: string | null; workspaceId?: string | null }, kind: "bug" | "feature" | "feedback", removed: boolean): string | null {
  const id = request.about ?? request.workspaceId ?? null;
  return id && kind === "bug" && !removed ? id : null;
}
/** The About line's words: what goes where, in one breath. */
export const ABOUT_LINE = "The issue gets its counts and states, never titles or text.";
/** The sheet's line under the text: where the report goes and what happens there. */
export const placeLine = (project: string) => `Opens a report workspace in ${project}. Its agent drops private names, asks you in Needs you and posts only after your yes.`;
/**
 * The sheet's body height, whatever it holds (2026-12-05: it grew and shrank with its content); the text box takes what
 * the other lines leave. On a phone it fits between the sheet's title and its docked footer (420 hid the last line under
 * Start report on a 390x844 phone).
 */
export const SHEET_BODY = (compact: boolean) => compact ? 320 : 360;
