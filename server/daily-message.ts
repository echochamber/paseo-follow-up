import { join } from "node:path";
import { z } from "zod";
import {
  ASK_SYSTEM, askPrompt, buildDailyMessage, dayCard, regenerateGate, sourceErrorLine, validAsks, type AskCandidate, type AskReply, type DailyMessage, type DayCard, type MessageInput,
} from "../shared/daily-message";
import { zoned, type Clock } from "../shared/linear-queue";
import { isLoaded, type LoadSignals } from "../shared/agent-load";
import { JsonFileStore } from "./json-file-store";

/**
 * The daily message (docs/morning-brief.md#the-daily-message): the Overseer's page for today. Built once each workday
 * at the morning read's time (the worker's one 15 s loop calls `tick`, the-brief-has-one-timer) and on Regenerate,
 * from what the worker already holds plus, only when the round read chat, one fast-model pick of the asks.
 *
 * The day never wakes the Overseer (invariant 325, the-day-never-wakes-the-overseer): building it is a job, never an
 * Overseer turn, and its chat card is appended only while the Overseer is loaded (DayTimeline). Regenerate is
 * rate-limited (regenerateGate) and answers at once; the build runs in the background.
 */

// The message is the worker's own output: kept as written, checked for its shape's keys only.
const messageSchema = z.object({ day: z.string(), date: z.string(), headline: z.string(), title: z.string(), createdAt: z.string() }).passthrough();
const fileSchema = z.object({
  version: z.literal(1),
  message: messageSchema.nullable(),
  /** When the developer last opened it (any device: host-scoped). The row's dot shows until this passes createdAt. */
  seenAt: z.string().nullable(),
  /** The last Regenerate's start (the rate limit's clock). */
  lastRegenAt: z.string().nullable(),
  /** The workday the morning build ran for (once a workday). */
  morningDay: z.string().nullable(),
});
export type DailyMessageFile = { version: 1; message: DailyMessage | null; seenAt: string | null; lastRegenAt: string | null; morningDay: string | null };

export class DailyMessageStore extends JsonFileStore<DailyMessageFile> {
  constructor(directory: string) {
    super({ path: join(directory, "daily-message.json"), schema: fileSchema as never, empty: () => ({ version: 1, message: null, seenAt: null, lastRegenAt: null, morningDay: null }) });
  }
}

/** What the worker hands a build: everything but the asks, already in hand (no reads of its own). */
export type MessageGround = Omit<MessageInput, "now" | "timeZone" | "trigger" | "asks" | "chatLabel">;
/** The round's chat read: the messages to pick asks from, and the chat's name ("Slack"). Null: chat is off or unset. */
export type ChatRead = { label: string; candidates: AskCandidate[] } | null;

export type DailyMessagesDeps = {
  store: DailyMessageStore;
  clock: () => Promise<Clock>;
  /** The morning read's time ("07:30"): the queue's sweep time. */
  sweepAt: () => Promise<string>;
  ground: (now: number) => Promise<MessageGround>;
  /** The chat read for the asks since `since` (ms). Null: no chat source on, so no read and no model call. */
  chat: (since: number) => Promise<ChatRead>;
  /** One fast-model call (AiJobs, outside, the Summaries role's model): the asks among the candidates. */
  pick: (prompt: string, system: string, trigger: DailyMessage["trigger"]) => Promise<AskReply>;
  /** Regenerate's reads of the round (the Linear sweep), started beside the chat read. */
  again?: () => Promise<unknown>[];
  /** The governor: the morning build waits while this is true. */
  tight?: () => boolean | Promise<boolean>;
  /** A new day's message is ready (the chat card, the feeds). Not called on a Regenerate of the same day. */
  onNewDay?: (m: DailyMessage) => void;
  onChange?: () => void;
  log?: (line: string) => void;
  now?: () => number;
};

/** Chat read for the asks reaches back at most this far (the last message, else a day). */
export const ASKS_LOOKBACK_MAX_MS = 72 * 60 * 60_000;

export class DailyMessages {
  private running: Promise<DailyMessage | null> | null = null;
  constructor(private d: DailyMessagesDeps) {}
  private now() { return this.d.now?.() ?? Date.now(); }
  read() { return this.d.store.read(); }
  isRunning() { return !!this.running; }

  /** Due: a workday, past the morning read's time, not built yet today. */
  async due(): Promise<boolean> {
    if (this.running) return false;
    const [file, clock, at] = await Promise.all([this.read(), this.d.clock(), this.d.sweepAt()]);
    const z = zoned(this.now(), clock.timeZone);
    if (!clock.workdays.includes(z.weekday) || file.morningDay === z.day) return false;
    const [h, m] = at.split(":").map(Number);
    return z.hour * 60 + z.minute >= h * 60 + m;
  }

  /**
   * The morning: once a workday after the read's time, the governor permitting. `round` is the rest of the morning
   * round (the sweep, the sources check, Compass's read): the chat read starts beside them, so the agent reader makes
   * the round one turn (a-morning-is-one-read), and the message is built once they're all back.
   */
  async tick(round: readonly (Promise<unknown> | null | undefined)[] = []): Promise<DailyMessage | null> {
    if (!await this.due()) return null;
    if (await this.d.tight?.()) return null; // still due: the next tick tries again
    const day = zoned(this.now(), (await this.d.clock()).timeZone).day;
    await this.d.store.mutate(f => { f.morningDay = day; });
    return this.start("morning", round);
  }

  /**
   * Regenerate (the button or `regenerate_day`): answers at once. Started, or not: one running, or one inside the
   * last REGENERATE_MIN_MS (`at` says when).
   */
  async regenerate(trigger: "developer" | "agent"): Promise<{ state: "started" | "running" | "recent"; at: string | null }> {
    const file = await this.read();
    const gate = regenerateGate(file.lastRegenAt, !!this.running, this.now());
    if (!gate.ok) return { state: gate.reason, at: gate.at };
    const at = new Date(this.now()).toISOString();
    await this.d.store.mutate(f => { f.lastRegenAt = at; });
    void this.start(trigger, this.d.again?.() ?? []).catch(() => undefined);
    return { state: "started", at };
  }

  private start(trigger: DailyMessage["trigger"], round: readonly (Promise<unknown> | null | undefined)[]): Promise<DailyMessage | null> {
    if (this.running) return this.running;
    this.running = this.build(trigger, round).finally(() => { this.running = null; this.d.onChange?.(); });
    this.d.onChange?.();
    return this.running;
  }

  private async build(trigger: DailyMessage["trigger"], round: readonly (Promise<unknown> | null | undefined)[]): Promise<DailyMessage | null> {
    try {
      const before = (await this.read()).message;
      const started = this.now();
      const since = Math.max(started - ASKS_LOOKBACK_MAX_MS, before ? Date.parse(before.createdAt) : started - 24 * 60 * 60_000);
      const errors: string[] = [];
      // The chat read goes out with the round's other reads (one reader turn); its failure is one line, not the message's.
      const chat = this.d.chat(since).catch(e => { errors.push(sourceErrorLine("Chat", e)); return null; });
      await Promise.allSettled(round.filter(Boolean));
      const read = await chat;
      let asks: MessageInput["asks"] = null;
      if (read) {
        asks = [];
        if (read.candidates.length) {
          try { asks = validAsks(read.candidates, await this.d.pick(askPrompt(read.candidates), ASK_SYSTEM, trigger)); }
          catch (e) { errors.push(sourceErrorLine("Asks", e)); }
        }
      }
      const clock = await this.d.clock();
      const now = this.now();
      const ground = await this.d.ground(now);
      const message = buildDailyMessage({ ...ground, now, timeZone: clock.timeZone, trigger, asks, chatLabel: read?.label ?? null,
        sources: [...new Set([...ground.sources, ...(read ? [read.label] : [])])], readAt: read ? new Date(started).toISOString() : ground.readAt, errors: [...(ground.errors ?? []), ...errors] });
      await this.d.store.mutate(f => { f.message = message; });
      if (!before || before.day !== message.day) this.d.onNewDay?.(message);
      return message;
    } catch (e) {
      this.d.log?.(`[follow-up] daily message: ${oneLine(e)}`);
      return null;
    }
  }

  /** Opened on any device: the row's dot goes. */
  async seen(): Promise<{ seenAt: string }> {
    const seenAt = new Date(this.now()).toISOString();
    await this.d.store.mutate(f => { f.seenAt = seenAt; });
    this.d.onChange?.();
    return { seenAt };
  }
}

const oneLine = (e: unknown) => String((e as Error)?.message ?? e).split("\n")[0].replace(/\s+/g, " ").slice(0, 160);

/**
 * The chat card (timeline kind `daily-message`) in the Overseer's chat: the BriefTimeline rule. Appended only while the
 * Overseer is loaded; otherwise kept for that day and tried again on discovery's next update (or the first plugin
 * session), never by resuming it or by a poll. Dropped when the day changes or chat cards are off.
 */
export class DayTimeline {
  private pending: DayCard | null = null;
  private running: Promise<void> | null = null;
  delivered = new Set<string>();
  constructor(private o: {
    overseer(): Promise<string | null>;
    loaded(id: string): Promise<LoadSignals | null>;
    append(agentId: string, card: DayCard): Promise<void>;
    today(): Promise<string>;
    enabled?(): Promise<boolean>;
  }) {}
  private async on() { return this.o.enabled ? await this.o.enabled().catch(() => true) : true; }

  async sink(m: DailyMessage, timeZone: string): Promise<void> {
    if (this.delivered.has(m.day)) return;
    if (!await this.on()) { this.pending = null; return; }
    this.pending = dayCard(m, timeZone);
    await this.changed();
  }
  changed(): Promise<void> {
    if (!this.pending) return Promise.resolve();
    return this.running ??= this.flush().finally(() => { this.running = null; });
  }
  private async flush(): Promise<void> {
    const card = this.pending;
    if (!card) return;
    try {
      if (card.day !== await this.o.today() || !await this.on()) { if (this.pending === card) this.pending = null; return; }
      const id = await this.o.overseer();
      // Not started: no card; the row and the message still show it.
      if (!id) return;
      if (!isLoaded(await this.o.loaded(id))) return;
      await this.o.append(id, card);
      this.delivered.add(card.day);
      if (this.pending === card) this.pending = null;
    } catch { /* not loaded after all, or no session yet: the next directory update tries again */ }
  }
}
