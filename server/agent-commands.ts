import { join } from "node:path";
import { rename } from "node:fs/promises";
import { z } from "zod";
import { JsonFileStore } from "./json-file-store";
import { agentCommandSchema, cleanCommands, type AgentCommand, type CommandSource } from "../shared/agent-commands";

/**
 * The reply box's `/` list (docs/client.md#slash-commands): each agent's slash commands and skills, asked of Paseo
 * (`list_commands`) only while the agent is loaded. Paseo's handler loads an unloaded agent to answer
 * (`ensureAgentLoaded`), so asking an unloaded one would wake it (invariant 1): for those the last list the agent gave
 * while loaded answers, from `commands.json`, and an agent never asked while loaded has none.
 */

/** A list asked within this long answers again without asking Paseo. */
export const COMMANDS_FRESH_MS = 5 * 60_000;
/** Agents whose last list `commands.json` keeps; the least recently asked go first. */
export const COMMANDS_KEPT = 200;

const entrySchema = z.object({ commands: z.array(agentCommandSchema), at: z.string() });
const fileSchema = z.object({ agents: z.record(z.string(), entrySchema) });
type CommandsFile = z.infer<typeof fileSchema>;

export class CommandsStore extends JsonFileStore<CommandsFile> {
  constructor(directory: string) {
    super({ path: join(directory, "commands.json"), schema: fileSchema as never, empty: () => ({ agents: {} }),
      collections: { agents: { kind: "record", item: entrySchema } }, move: rename });
  }
}

export type CommandsAnswer = { commands: AgentCommand[]; at: string | null; source: CommandSource; pending?: boolean };
/** Longest a reply waits on Paseo (an-ack-never-waits-on-the-disk's ACK budget is 500 ms); the ask carries on after it. */
export const COMMANDS_REPLY_MS = 350;

export type AgentCommandsDeps = {
  store: Pick<CommandsStore, "read" | "mutate">;
  /**
   * The agent if Paseo has it loaded right now, else null: the directory's snapshot confirmed with one fetch_agent
   * (`DaemonDirectory.confirmLoaded`), never a read that loads it.
   */
  loaded(agentId: string): Promise<boolean>;
  /** Paseo's list_commands for a loaded agent. */
  list(agentId: string): Promise<{ commands?: unknown; error?: string | null }>;
  now?: () => number;
};

export class AgentCommands {
  private inFlight = new Map<string, Promise<CommandsAnswer>>();
  private now: () => number;
  /** list_commands requests sent, for tests. */
  asks = 0;
  constructor(private deps: AgentCommandsDeps) { this.now = deps.now ?? Date.now; }

  /**
   * The reply for the client: `read`, but never later than `waitMs`. Past it, the saved list (or none) with
   * `pending: true`, while the ask goes on and saves its answer for the client's next read.
   */
  async answer(agentId: string, opts: { fresh?: boolean; waitMs?: number } = {}): Promise<CommandsAnswer> {
    const full = this.read(agentId, opts).catch(() => null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>(res => { timer = setTimeout(() => res(null), opts.waitMs ?? COMMANDS_REPLY_MS); });
    const first = await Promise.race([full, late]).finally(() => clearTimeout(timer));
    if (first) return first;
    const saved = (await this.deps.store.read()).agents[agentId];
    return saved ? { commands: saved.commands, at: saved.at, source: "saved", pending: true } : { commands: [], at: null, source: "none", pending: true };
  }

  /** The agent's commands: the saved list while fresh (unless `fresh`), else asked of the agent when it is loaded. */
  read(agentId: string, opts: { fresh?: boolean } = {}): Promise<CommandsAnswer> {
    const running = this.inFlight.get(agentId);
    if (running) return running;
    const p = this.resolve(agentId, !!opts.fresh).finally(() => this.inFlight.delete(agentId));
    this.inFlight.set(agentId, p);
    return p;
  }

  private async resolve(agentId: string, fresh: boolean): Promise<CommandsAnswer> {
    const saved = (await this.deps.store.read()).agents[agentId];
    const savedAnswer: CommandsAnswer = saved ? { commands: saved.commands, at: saved.at, source: "saved" } : { commands: [], at: null, source: "none" };
    if (saved && !fresh && this.now() - Date.parse(saved.at) < COMMANDS_FRESH_MS) return savedAnswer;
    if (!await this.deps.loaded(agentId).catch(() => false)) return savedAnswer;
    let reply: { commands?: unknown; error?: string | null };
    try { this.asks++; reply = await this.deps.list(agentId); } catch { return savedAnswer; }
    if (reply.error) return savedAnswer;
    const commands = cleanCommands(reply.commands);
    const at = new Date(this.now()).toISOString();
    await this.deps.store.mutate(file => {
      file.agents[agentId] = { commands, at };
      const ids = Object.keys(file.agents);
      if (ids.length > COMMANDS_KEPT) {
        ids.sort((a, b) => file.agents[a].at.localeCompare(file.agents[b].at));
        for (const id of ids.slice(0, ids.length - COMMANDS_KEPT)) delete file.agents[id];
      }
    });
    return { commands, at, source: "live" };
  }
}
