import { z } from "zod";
import type { AgentToolDefinition, AgentToolContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { actionTools, callableTools, checkArgs, compact, overseerTools, runTool, schemas, SETUP_ACTIONS, toolList, type ToolTuple } from "./mcp.mjs";
import type { Role } from "./scopes";
import { featureOffError } from "../shared/agent-text.mjs";

/**
 * 1.4.0-beta.2: Follow-up's agent tools served natively. At agent.session_open they're attached to request.tools,
 * and the daemon serves them through the agent's own Paseo MCP (its per-agent endpoint and token), so no
 * per-agent node process runs and the caller's id comes from the daemon rather than an environment variable. Calls
 * run in this worker with the same availability rules, validation and compact receipts as the stdio bridge
 * (server/mcp.mjs), which remains the fallback where this isn't available.
 *
 * Tool names carry a follow_ prefix: plugin tools share one namespace with Paseo's own (a collision fails the
 * agent's whole Paseo tool list), and other plugins prefix theirs the same way.
 */
export const PREFIX = "follow_";

/** What session_open knew about the agent; the per-call check also reads the agent's current role. */
/** `off`: tools a Display switch took away at session open (featuresOff); `Live.off` is the same, read per call. */
export type SessionFlags = { recovery: boolean; brief: boolean; root: boolean; overseer: boolean; off?: string[] };
export type Live = { role: Role | null; inbox: boolean; off?: string[] };

/** The same rule as the stdio bridge's per-request list: what the agent's current role may call (ROLE_TOOLS). */
export function availableTools(flags: SessionFlags, live: Live): ToolTuple[] {
  const brief = flags.brief && live.inbox && !flags.recovery;
  const acting = flags.root && !flags.recovery;
  const role = live.role === "main" && flags.recovery ? "recovery" : live.role;
  const off = [...new Set([...(flags.off ?? []), ...(live.off ?? [])])];
  const base = role ? callableTools(role === "recovery", role === "contributor", brief, false, acting, off) : callableTools(false, false, brief, true, acting, off);
  return withOverseer(base, flags.overseer && !flags.recovery, acting, off);
}
/** The Overseer's own tools, and its setup actions listed directly (setup by conversation), once each. */
function withOverseer(list: ToolTuple[], overseer: boolean, acting: boolean, off: string[]): ToolTuple[] {
  if (!overseer) return list;
  // Setup actions need the actions lease, as every action does.
  const setup = acting ? (actionTools as ToolTuple[]).filter(t => SETUP_ACTIONS.includes(t[0]) && !off.includes(t[0]) && !list.some(a => a[0] === t[0])) : [];
  return [...list, ...overseerTools, ...setup];
}

/**
 * What this session lists: every tool its role could list for its lifetime (a role that changes mid-session needs no
 * reopen; calls re-check), which is the main agent's, a contributor's and an untracked root agent's lists together.
 * The long tail of actions stays behind find_action/run_action (agent-tools-by-role).
 */
export function attachableTools(flags: SessionFlags): ToolTuple[] {
  if (flags.recovery) return toolList(true, false, false, false, false);
  const all: ToolTuple[] = [];
  const off = flags.off ?? [];
  for (const list of [toolList(false, false, flags.brief, false, flags.root, off), toolList(false, true, flags.brief, false, flags.root, off), toolList(false, false, flags.brief, true, flags.root, off)])
    for (const t of list) if (!all.some(a => a[0] === t[0])) all.push(t);
  return withOverseer(all, flags.overseer, flags.root, off);
}

type PaseoConfig = { daemon?: { mcp?: { enabled?: boolean; injectIntoAgents?: boolean } }; agents?: { providers?: Record<string, { paseoTools?: { enabled?: boolean; disabledTools?: string[] } }> } };
/** Whether this host serves plugin tools to this agent: request.tools exists (Paseo 0.15+), the daemon injects its MCP, and the provider's Paseo tools aren't off. */
export function nativeToolsAvailable(request: Pick<PluginSessionOpenRequest, "provider"> & { tools?: unknown }, config: PaseoConfig | null): boolean {
  if (!Array.isArray(request.tools)) return false;
  if (config?.daemon?.mcp?.enabled === false || config?.daemon?.mcp?.injectIntoAgents === false) return false;
  const policy = config?.agents?.providers?.[request.provider]?.paseoTools;
  if (policy?.enabled === false) return false;
  return !policy?.disabledTools?.some(name => name.startsWith(PREFIX));
}

export type Invoke = (method: string, input: Record<string, unknown>, context: AgentToolContext) => Promise<unknown>;
/** The tool definitions for one session. `live` reads the agent's current role and the inbox setting on each call. */
/** `workflows`: whether known repositories ship through Graphite, GitHub or both, for merge tools' wording. */
/**
 * `lead`: text that goes before one call's result, once (server/session-prompt.ts changedInstructions: workspace
 * instructions that changed since the session's system prompt). Any provider reads a tool result.
 */
export function nativeTools(flags: SessionFlags, live: (agentId: string) => Promise<Live>, invoke: Invoke, workflows: "graphite" | "github" | "gitlab" | "mixed" | null = null, lead?: (agentId: string) => Promise<string | null>): AgentToolDefinition[] {
  const list = attachableTools(flags);
  const shapes = schemas(list, workflows);
  return list.map((tool, i) => ({
    name: PREFIX + tool[0],
    description: shapes[i].description,
    input: (z as unknown as { fromJSONSchema: (schema: unknown) => z.ZodType }).fromJSONSchema(shapes[i].inputSchema),
    async execute(input: unknown, context: AgentToolContext) {
      try {
        const now = await live(context.agent.id);
        const callable = availableTools(flags, now);
        const current = callable.find(t => t[0] === tool[0]);
        if (!current && now.off?.includes(tool[0])) throw new Error(featureOffError(tool[0]));
        if (!current) throw new Error("This tool is unavailable for the current agent. Tracking must be active; recovery authority ends after acknowledgment.");
        const args = (input ?? {}) as Record<string, unknown>;
        checkArgs(current, args);
        const { name, args: used, value } = await runTool(current, args, callable, (method: string, body: Record<string, unknown>) => invoke(method, { ...body, agentId: context.agent.id }, context), workflows);
        const result = JSON.stringify(used.detail === "full" ? value : compact(name, used, value));
        const before = lead ? await lead(context.agent.id).catch(() => null) : null;
        return { text: before ? `${before}\n\n${result}` : result };
      } catch (error) { return { isError: true, text: (error as Error).message }; }
    },
  }));
}
