/**
 * The Progress reader's core (an outside run, docs/outside-runs.md): Progress's run file read strictly and reduced to
 * the latest run of one Paseo workspace. Read-only by construction: it takes text and returns values
 * (an-outside-run-is-read-only); the file reads live in server/outside-runs/progress.ts and the Stop hook.
 *
 * Ported from Progress 1.17.1, checked against 1.19.2 (MIT; its copyright and license are in THIRD_PARTY_NOTICES.md): the line format
 * (shared/events.ts), `parseProgress` and `latestRun` (shared/dashboard.ts), the per-workspace rule `workspaceView` and
 * `folderRunLeftBehind` (server/progress-file.ts), the stuck rule of `stuckItems` (blocked, not waiting on another
 * ticket, or set stuck; overdue is left out) and `answerMessage` (shared/answers.ts). Changed for Follow-up: the log is
 * fed incrementally and keeps only each workspace's latest run (Progress keeps every line); a line version other than
 * 1, or an event type 1.19 doesn't have, turns the reader off (an-outside-run-turns-off-when-unknown) where Progress
 * lists it as an issue.
 *
 * Plain JS with no imports: the worker imports it and scripts/build.mjs inlines it into the agent hook (types:
 * progress-run.d.mts). Private names carry a `pr` prefix so the inlined copy can't collide with the file it lands in.
 */

export const PROGRESS_VERSION = 1;
const prTicketStatuses = ["not_started", "working", "blocked", "done", "skipped"];
const prModes = ["stop", "work-around", "keep-building"];
const prKinds = ["file", "folder", "report", "screenshot", "link"];
const prText = v => typeof v === "string" && v.trim().length > 0;
const prOptText = v => v === undefined || prText(v);
const prOptString = v => v === undefined || typeof v === "string";
const prOptBool = v => v === undefined || typeof v === "boolean";
const prOptEnum = (v, list) => v === undefined || list.includes(v);
const prMinutes = v => Number.isInteger(v) && v > 0 && v <= 100_000;
const prHttp = v => typeof v === "string" && /^https?:\/\/\S+$/i.test(v);
const prFile = f => !!f && typeof f === "object" && prOptText(f.path) && (f.url === undefined || prHttp(f.url)) && prOptText(f.label) && (!!f.path !== !!f.url);
const prFiles = v => v === undefined || (Array.isArray(v) && v.every(prFile));
const prOption = o => !!o && typeof o === "object" && typeof o.letter === "string" && /^[A-Z]$/.test(o.letter) && prText(o.label) && prOptText(o.consequence);
/** Progress's ISO datetime (zod's z.iso.datetime(): UTC, a Z suffix). */
const prIso = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/.test(v) && Number.isFinite(Date.parse(v));
export const isProgressWorkspaceId = v => typeof v === "string" && /^wks_[a-f0-9]{16}$/.test(v);

/** Each event type 1.19 writes (1.19 adds ticket.update's progress, eta and detail; Follow-up shows none), and whether a line of it holds (the fields Progress's schema requires, typed). */
const prChecks = {
  "run.start": e => prText(e.title) && prOptText(e.subtitle) && prOptText(e.itemLabel),
  "run.finish": e => prText(e.outcome),
  "ticket.add": e => prText(e.id) && prText(e.title) && prMinutes(e.estimateMin) && prOptEnum(e.status, prTicketStatuses) && prOptText(e.stage) && prOptText(e.waitsFor) && (e.source === undefined || prFile(e.source)),
  "ticket.update": e => prText(e.id) && prOptText(e.title) && (e.estimateMin === undefined || prMinutes(e.estimateMin)) && prOptEnum(e.status, prTicketStatuses) && prOptString(e.stage) && prOptString(e.note) && prOptString(e.waitsFor) && (e.source === undefined || e.source === "" || prFile(e.source))
    && (e.progress === undefined || e.progress === "" || (typeof e.progress === "number" && e.progress >= 0 && e.progress <= 100)) && (e.eta === undefined || e.eta === "" || prIso(e.eta)) && prOptString(e.detail),
  "ticket.remove": e => prText(e.id),
  "stuck.set": e => prText(e.id) && prText(e.reason) && prOptText(e.ticket),
  "stuck.clear": e => prText(e.id),
  "question.ask": e => prText(e.id) && prText(e.title) && prText(e.question) && (e.options === undefined || (Array.isArray(e.options) && e.options.length <= 26 && e.options.every(prOption)))
    && prOptText(e.recommend) && prOptEnum(e.mode, prModes) && prOptText(e.big) && prOptText(e.default) && prOptBool(e.waits) && prOptText(e.background) && prFiles(e.files) && prOptText(e.raisedBy) && prOptText(e.ticket),
  "question.answer": e => prText(e.id) && prText(e.choice) && prOptText(e.words) && prOptBool(e.changedCourse),
  "question.update": e => prText(e.id) && prOptText(e.question) && prOptText(e.background) && prFiles(e.files) && prOptText(e.recommend),
  "question.remove": e => prText(e.id),
  "deliverable.add": e => prText(e.id) && prText(e.title) && prOptText(e.path) && (e.url === undefined || prHttp(e.url)) && (!!e.path !== !!e.url) && prOptText(e.ticket) && prOptEnum(e.kind, prKinds),
  "deliverable.remove": e => prText(e.id),
  "activity.add": e => prText(e.id) && prText(e.text) && prOptText(e.ticket),
  "activity.update": e => prText(e.id) && prText(e.text),
  "activity.remove": e => prText(e.id),
  "ticker.set": e => prText(e.text),
  "ticker.clear": () => true,
};
export const PROGRESS_EVENT_TYPES = Object.keys(prChecks);

/**
 * One line of the file: `{ event }` when it holds, `{ skip }` for a bad line Progress also skips (not JSON, a known
 * type with a bad field, no version), `{ unknown }` for a line of a version or type this reader doesn't know.
 */
export function parseProgressLine(raw) {
  if (!raw.trim()) return { skip: "empty" };
  let e;
  try { e = JSON.parse(raw); } catch { return { skip: "not valid JSON" }; }
  if (!e || typeof e !== "object" || Array.isArray(e)) return { skip: "not a progress event" };
  if (typeof e.v === "number" && e.v !== PROGRESS_VERSION) return { unknown: `line version ${e.v}` };
  if (e.v !== PROGRESS_VERSION) return { skip: "not a progress event" };
  if (typeof e.type !== "string" || !e.type) return { skip: "not a progress event" };
  const check = prChecks[e.type];
  if (!check) return { unknown: `event type ${e.type}` };
  if (!prIso(e.ts) || !prOptText(e.by) || !(e.ws === undefined || isProgressWorkspaceId(e.ws)) || !check(e)) return { skip: `invalid ${e.type} event` };
  return { event: e };
}

/**
 * The file as a log fed in order, complete lines only, keeping only what the per-workspace rule needs: for the folder
 * (lines without `ws`, from before 1.17) and each workspace that wrote a line, the events of its latest run; and where
 * each workspace forked. Never the whole file.
 */
export class ProgressLog {
  constructor() {
    /** The first line each workspace wrote: its line number and type. */
    this.forks = new Map();
    /** Each forked workspace's view, from its latest run.start on (its own lines, plus the folder's before the fork). */
    this.views = new Map();
    /** The folder's lines (no `ws`), from its latest run.start on. */
    this.folder = [];
    this.line = 0;
    /** Why the file reads as a format this reader doesn't know; null while it reads. */
    this.unknown = null;
    /** Bumped on every line kept, so a reduced view can be reused until the file changes. */
    this.version = 0;
  }
  /** Feeds complete lines (no trailing newline), in file order. */
  feed(lines) {
    for (const raw of lines) {
      this.line += 1;
      if (this.unknown) continue;
      const parsed = parseProgressLine(raw);
      if (parsed.unknown) { this.unknown = parsed.unknown; continue; }
      if (!parsed.event) continue;
      const item = { line: this.line, event: parsed.event };
      this.version += 1;
      const ws = parsed.event.ws;
      if (!ws) { this.folder = parsed.event.type === "run.start" ? [item] : [...this.folder, item]; continue; }
      if (!this.forks.has(ws)) {
        this.forks.set(ws, { line: this.line, type: parsed.event.type });
        // The folder's lines before the fork are the workspace's too; the latest run of them is all that can matter.
        this.views.set(ws, parsed.event.type === "run.start" ? [item] : [...this.folder, item]);
      } else {
        const own = this.views.get(ws);
        this.views.set(ws, parsed.event.type === "run.start" ? [item] : [...own, item]);
      }
    }
  }
  /** Progress's folderRunLeftBehind: the folder's run was carried on by a workspace, or finished once any forked. */
  folderRunLeftBehind() {
    const start = this.folder[0]?.event.type === "run.start" ? this.folder[0].line : 0;
    const carriedOn = [...this.forks.values()].some(f => f.line > start && f.type !== "run.start");
    const finished = this.folder.some(l => l.event.type === "run.finish");
    return carriedOn || (finished && this.forks.size > 0);
  }
  /**
   * Progress's workspaceView, latest run only: a workspace's own lines plus the folder's before it forked; a workspace
   * that never wrote a line sees the folder's run unless it was left behind; no workspace (not a Paseo id) sees the folder's.
   */
  view(workspaceId) {
    const ws = isProgressWorkspaceId(workspaceId) ? workspaceId : null;
    if (ws && this.views.has(ws)) return this.views.get(ws);
    if (!ws) return this.folder;
    return this.folderRunLeftBehind() ? [] : this.folder;
  }
}

/** Splits a chunk into complete lines and the unfinished rest (a last line without a newline may be half written). */
export function progressLines(text) {
  const parts = text.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts, rest };
}

const prShort = title => { const i = title.indexOf(":"); return i > 0 && i <= 24 ? title.slice(0, i) : title; };
const OUTPUTS_MAX = 20;
const ASKS_MAX = 26;

/**
 * The latest run of a view, reduced to what Follow-up shows (shared/outside-run.ts OutsideRun without `plugin`), or
 * null when the view holds no run. Pure.
 */
export function reduceProgressRun(view) {
  const start = view[0]?.event;
  if (start?.type !== "run.start") return null;
  const tickets = new Map();
  const asks = new Map();
  const stuck = new Map();
  const outputs = new Map();
  let ticker = null; let finished = null; let updatedAt = start.ts; let by = null;
  for (const { event: e } of view) {
    updatedAt = e.ts;
    if (e.by) by = e.by;
    switch (e.type) {
      case "run.finish": finished = { outcome: e.outcome, at: e.ts }; ticker = null; break;
      case "ticket.add": tickets.set(e.id, { id: e.id, title: e.title, status: e.status ?? "not_started", since: e.ts, waitsFor: e.waitsFor, note: undefined }); break;
      case "ticket.update": {
        const t = tickets.get(e.id);
        if (!t) break;
        if (e.title !== undefined) t.title = e.title;
        if (e.status !== undefined && e.status !== t.status) { t.status = e.status; t.since = e.ts; }
        if (e.note !== undefined) t.note = e.note || undefined;
        if (e.waitsFor !== undefined) t.waitsFor = e.waitsFor || undefined;
        break;
      }
      case "ticket.remove": tickets.delete(e.id); break;
      case "question.ask": asks.set(e.id, {
        id: e.id, title: e.title, question: e.question, options: (e.options ?? []).map(o => ({ letter: o.letter, label: o.label, ...(o.consequence ? { consequence: o.consequence } : {}) })),
        recommend: e.recommend ?? e.default ?? null, big: e.big ?? null, background: e.background ?? null,
        mode: e.mode ?? (e.default !== undefined && !e.waits ? "keep-building" : "work-around"), askedBy: e.by ?? null, askedAt: e.ts, answered: false,
      }); break;
      case "question.answer": { const q = asks.get(e.id); if (q) q.answered = true; break; }
      case "question.update": {
        const q = asks.get(e.id);
        if (!q) break;
        if (e.question !== undefined) q.question = e.question;
        if (e.background !== undefined) q.background = e.background;
        if (e.recommend !== undefined) q.recommend = e.recommend;
        break;
      }
      case "question.remove": asks.delete(e.id); break;
      case "stuck.set": stuck.set(e.id, { id: e.id, reason: e.reason, ticket: e.ticket, since: e.ts }); break;
      case "stuck.clear": stuck.delete(e.id); break;
      case "deliverable.add": outputs.set(e.id, { title: e.title, ...(e.path ? { path: e.path } : {}), ...(e.url ? { url: e.url } : {}), ...(e.kind ? { kind: e.kind } : {}) }); break;
      case "deliverable.remove": outputs.delete(e.id); break;
      case "ticker.set": ticker = e.text; break;
      case "ticker.clear": ticker = null; break;
    }
  }
  const list = [...tickets.values()];
  const settled = t => t.status === "done" || t.status === "skipped";
  const items = [];
  // Progress's stuck rule: a blocked ticket that isn't only waiting on another ticket of the run, and whatever the agent
  // set stuck. Overdue (a working ticket past its estimate) stays out: Needs you would fill with estimate misses.
  for (const t of list) {
    const other = t.waitsFor ? tickets.get(t.waitsFor) : undefined;
    const waiting = !!other && !settled(other) && !settled(t);
    if (t.status === "blocked" && !waiting) items.push({ id: `blocked:${t.id}`, text: t.note ?? `${prShort(t.title)} is blocked`, ticket: t.title, since: t.since });
  }
  for (const s of stuck.values()) items.push({ id: `manual:${s.id}`, text: s.reason, ticket: (s.ticket && tickets.get(s.ticket)?.title) ?? null, since: s.since });
  const counted = list.filter(t => t.status !== "skipped");
  const working = list.find(t => t.status === "working");
  return {
    title: start.title,
    now: ticker ?? working?.title ?? null,
    done: counted.filter(t => t.status === "done").length,
    total: counted.length,
    stuck: items,
    asks: [...asks.values()].filter(q => !q.answered).slice(0, ASKS_MAX).map(({ answered: _a, ...q }) => q),
    outputs: [...outputs.values()].reverse().slice(0, OUTPUTS_MAX),
    finished,
    agentId: by,
    startedAt: start.ts,
    updatedAt,
  };
}

/** Progress's plainQuestionId: an id an answer can name ("Q7"). */
export const plainProgressId = id => typeof id === "string" && /^Q\d{1,6}$/.test(id);

/**
 * The message Progress itself sends for an answer (its answerMessage, byte for byte for a pick or own words): "Q1 A",
 * "Q1: words", or "Q1:" with several lines below. Follow-up adds one form Progress has no field for: a note on a pick
 * goes on the line after it ("Q1 A" then the note). Null when the id isn't plain or the answer names nothing.
 */
export function progressAnswerText(ask, answer) {
  if (!plainProgressId(ask.id)) return null;
  const words = typeof answer.words === "string" ? answer.words.replace(/^(?:[ \t]*\n)+/, "").trimEnd() : "";
  const pick = typeof answer.choice === "string" && /^[A-Z]$/.test(answer.choice) && (ask.options ?? []).some(o => o.letter === answer.choice) ? answer.choice : null;
  if (pick) return words.trim() ? `${ask.id} ${pick}\n${words.trim()}` : `${ask.id} ${pick}`;
  if (!words.trim()) return null;
  return words.includes("\n") ? `${ask.id}:\n${words}` : `${ask.id}: ${words.trim()}`;
}
