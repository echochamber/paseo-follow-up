// The daily brief (docs/morning-brief.md#the-daily-brief): what the developer's day looks like and what needs them
// today, in one model. Home's brief pane draws it and `daily_brief` returns it (invariant 197, the-brief-is-one-model):
// the same function over the same inputs, so an agent reads exactly what the developer sees.
//
// Nothing here reads anything. The meetings are the ones the morning read already fetched (ranker.json `calendar`,
// the-brief-has-one-timer); Needs you is Home's model; "Nobody's on it" is the worker's queue and Compass rows.
import { HEADLINE_WORD, type HeadlineKey } from "./headline";
import type { BriefPaneModel, HomeModel, Workstream } from "./home";
import { zoned } from "./linear-queue";
import { nobodyRow, type NobodyNeed } from "./nobody";

/** A meeting as the morning read kept it: an ISO start (or "HH:MM" from a text reply), maybe an end. */
export type BriefMeetingInput = { title: string; start: string | null; end?: string | null; url: string | null };

/** One meeting on the day line, in minutes from the developer's midnight. */
export type DayMeeting = { title: string; url: string | null; from: number; to: number; time: string };
export type DayLine = {
  /** The line's window, in minutes from midnight: 08:00 – 19:00, wider when a meeting falls outside. */
  from: number; to: number;
  /** Minutes from midnight right now, when now falls inside the window. */
  now: number | null;
  meetings: DayMeeting[];
  /** Open stretches of an hour or more inside the window. */
  open: { from: number; to: number }[];
  /** Three columns under the line: before noon, noon to 16:00, after. */
  acts: { when: string; text: string }[];
};

/** Where a line goes: a Home row (its workspace or agent), or an issue nobody's on (Dispatch, Start…). */
export type BriefOpen = { kind: "row"; key: string } | { kind: "issue"; key: string; url: string | null };
export type TodayItem = {
  id: string; kind: "needs" | "nobody";
  title: string; why: string;
  /** What the right side says: the workspace or PR it opens, or "Start…". */
  where: string;
  open: BriefOpen;
  /** The agent tool that does what this line's click leads to (agent parity). */
  tool: string;
  /** The workspace view's section the line is about, for the view to open at (null: Dispatch, no workspace yet). */
  section: "needs-you" | "pull-requests" | null;
};
export type DailyBrief = {
  headline: string;
  /** Null: no calendar read today (none connected, or the morning read hasn't run). */
  day: DayLine | null;
  today: TodayItem[];
  /** Lines past the cap: "+N more in Needs you". */
  more: number;
  /** Already sorted: what cleared since the last workday ended, what Follow-up did on its own, what waits on others. */
  sorted: { cleared: string | null; away: number; waiting: string | null };
};

/** The list shows at most this many lines; the rest are Home's Needs you. */
export const TODAY_MAX = 7;
const DAY_FROM = 8 * 60, DAY_TO = 19 * 60, NOON = 12 * 60, LATE = 16 * 60;
/** A meeting with no end reads as half an hour. */
const DEFAULT_LENGTH = 30;
/** A gap this long or longer is an open stretch. */
const OPEN_MIN = 60;
/** This much in meetings (or this many meetings) is a full day. */
const FULL_MINUTES = 5 * 60, FULL_COUNT = 6;

export const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A time as minutes from the developer's midnight on `today`; null when it's another day or all day. */
function minutesOf(value: string | null | undefined, today: string, timeZone: string): number | null {
  if (!value) return null;
  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (hhmm) return Number(hhmm[1]) * 60 + Number(hhmm[2]);
  if (!value.includes("T")) return null; // a date alone: an all-day event, not a meeting on the line
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const z = zoned(ms, timeZone);
  return z.day === today ? z.hour * 60 + z.minute : null;
}

/** Today's meetings on one line, with its open stretches and three columns. Pure: `now` and the zone decide "today". */
export function dayLine(events: readonly BriefMeetingInput[], now: number, timeZone: string): DayLine {
  const z = zoned(now, timeZone);
  const meetings: DayMeeting[] = [];
  for (const e of events) {
    const from = minutesOf(e.start, z.day, timeZone);
    if (from === null) continue;
    const end = minutesOf(e.end ?? null, z.day, timeZone);
    const to = end !== null && end > from ? end : Math.min(from + DEFAULT_LENGTH, 24 * 60);
    meetings.push({ title: e.title, url: e.url, from, to, time: clock(from) });
  }
  meetings.sort((a, b) => a.from - b.from || a.to - b.to);
  const from = Math.min(DAY_FROM, ...meetings.map(m => Math.floor(m.from / 60) * 60));
  const to = Math.max(DAY_TO, ...meetings.map(m => Math.ceil(m.to / 60) * 60));
  // Busy time merged, so two overlapping meetings leave one gap, not a negative one.
  const busy: { from: number; to: number }[] = [];
  for (const m of meetings) {
    const last = busy.at(-1);
    if (last && m.from <= last.to) last.to = Math.max(last.to, m.to); else busy.push({ from: m.from, to: m.to });
  }
  const open: { from: number; to: number }[] = [];
  let cursor = from;
  for (const b of [...busy, { from: to, to }]) {
    if (b.from - cursor >= OPEN_MIN) open.push({ from: cursor, to: b.from });
    cursor = Math.max(cursor, b.to);
  }
  const nowMin = z.hour * 60 + z.minute;
  const span = (a: number, b: number) => meetings.filter(m => m.from >= a && m.from < b);
  const act = (a: number, b: number, when: string) => {
    const here = span(a, b);
    return { when, text: here.length ? `${here.slice(0, 2).map(m => `${m.title} ${m.time}`).join(", ")}${here.length > 2 ? `, +${here.length - 2} more` : ""}` : "No meetings." };
  };
  return { from, to, now: nowMin >= from && nowMin <= to ? nowMin : null, meetings, open,
    acts: [act(0, NOON, `${clock(from)} – 12:00`), act(NOON, LATE, "12:00 – 16:00"), act(LATE, 24 * 60, "16:00 onward")] };
}

/** One sentence about the day's shape: what makes today distinct, or its shape. Observes; never commands. */
export function dayHeadline(day: DayLine): string {
  const m = day.meetings;
  if (!m.length) return "No meetings today. The whole day is yours.";
  const total = day.meetings.reduce((sum, x) => sum + (x.to - x.from), 0);
  const longest = [...day.open].sort((a, b) => (b.to - b.from) - (a.to - a.from) || a.from - b.from)[0];
  if (m.length === 1) return `One meeting today, ${m[0].title} at ${m[0].time}. The rest is open.`;
  if (total >= FULL_MINUTES || m.length >= FULL_COUNT) return `A full day: ${plural(m.length, "meeting")}, about ${Math.round(total / 60)} hours of them.`;
  const lastEnd = Math.max(...m.map(x => x.to));
  if (lastEnd <= 13 * 60) return `${plural(m.length, "meeting")} before ${clock(lastEnd)}, then the day is yours.`;
  if (m[0].from >= NOON) return `Open until ${m[0].time}, then ${plural(m.length, "meeting")}.`;
  return longest ? `${plural(m.length, "meeting")}; ${clock(longest.from)} – ${clock(longest.to)} is the longest open stretch.` : `${plural(m.length, "meeting")}, close together.`;
}

const keyOf = (word: string | null): HeadlineKey | null =>
  (Object.entries(HEADLINE_WORD).find(([, w]) => word === w || !!word?.startsWith(`${w} `))?.[0] as HeadlineKey | undefined) ?? null;
/** The tool an agent uses for what this row's click leads to. Paseo's own respond_to_permission for a permission. */
const TOOL: Partial<Record<HeadlineKey, string>> = {
  question: "answer_question", decision: "answer_question", merge: "merge", reviewers: "add_reviewers", repairs: "send_repairs",
  permission: "respond_to_permission", finished: "sign_off", flagged: "sign_off", finish: "declare_done", paused: "clear_hold", blocked: "clear_hold",
};

function needsItem(w: Workstream): TodayItem {
  const key = keyOf(w.word);
  const why = [w.word, w.line].filter(Boolean).join(" · ");
  return { id: w.key, kind: "needs", title: w.title, why, where: w.pr?.label ?? w.project ?? "Open", open: { kind: "row", key: w.key }, tool: (key && TOOL[key]) ?? "inbox_act",
    section: key === "merge" || key === "reviewers" || key === "review" ? "pull-requests" : "needs-you" };
}

function nobodyItem(n: NobodyNeed, now: number, timeZone: string): TodayItem {
  const row = nobodyRow(n, now, timeZone);
  return { id: `issue:${n.key}`, kind: "nobody", title: `${n.key}: ${n.title}`, why: `${row.word} · ${row.reason}`, where: "Start…", open: { kind: "issue", key: n.key, url: n.url }, tool: "dispatch", section: null };
}

/**
 * The brief: the day's headline and line, then one list of what needs the developer today in Home's order (issues
 * nobody's on head it, as they head Needs you), capped at TODAY_MAX, then what's already sorted.
 */
export function dailyBrief(input: { model: HomeModel; pane: Pick<BriefPaneModel, "headline" | "cleared" | "away" | "waiting">; nobody: readonly NobodyNeed[];
  meetings: readonly BriefMeetingInput[] | null; now: number; timeZone: string }): DailyBrief {
  const { model, pane, nobody, meetings, now, timeZone } = input;
  const day = meetings ? dayLine(meetings, now, timeZone) : null;
  const needs = model.groups.find(g => g.id === "needs")?.items ?? [];
  const all = [...nobody.map(n => nobodyItem(n, now, timeZone)), ...needs.map(needsItem)];
  return {
    headline: day ? dayHeadline(day) : pane.headline,
    day,
    today: all.slice(0, TODAY_MAX),
    more: Math.max(0, all.length - TODAY_MAX),
    sorted: { cleared: pane.cleared, away: pane.away.count, waiting: pane.waiting },
  };
}
