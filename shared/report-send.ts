/**
 * Report an issue's sheet (client/report-issue.tsx, docs/report-issue.md): what the report is about, the line saying
 * where it goes, and the title its workspace gets. Every report opens a workspace of its own (server/report-send.ts);
 * there is no Send to (2026-12-05: nobody needs to pick an agent for a report).
 */
import { placeLine as kitPlaceLine } from "../server/report-issue/sheet";

/*
 * The sheet's words, the workspace title and the report's subject are the kit's (server/report-issue/sheet.ts,
 * vendored from paseo-plugin-kit; it imports nothing at runtime, so the client takes it too). Follow-up's own: where
 * the report agent's questions show up, and the sheet's height.
 */
export type { ReportKind } from "../server/report-issue/render";
export { ABOUT_LINE, KIND_WORD, WORKSPACE_TITLE_MAX, reportSubject, reportWorkspaceTitle } from "../server/report-issue/sheet";
/** The sheet's line under the text: where the report goes and what happens there. */
export const placeLine = (project: string) => kitPlaceLine(project, "in Needs you");
/**
 * The sheet's body height, whatever it holds (2026-12-05: it grew and shrank with its content); the text box takes what
 * the other lines leave. On a phone it fits between the sheet's title and its docked footer (420 hid the last line under
 * Start report on a 390x844 phone).
 */
export const SHEET_BODY = (compact: boolean) => compact ? 320 : 360;
