/**
 * Paseo 0.20.3 names the MCP server and tool on each timeline tool call (`mcp: { server, tool }`,
 * getpaseo/paseo#12492), since every provider spells them differently. Follow-up's timeline readers match a call on
 * those two fields when they're set (`followToolOf` in shared/chat.ts, `isFollowUpCall` in shared/ask-shape.ts), never
 * on a name pattern over them, so another server's tool with a Follow-up-like name is never taken for ours. Without
 * them (daemons before 0.20.3, a name Paseo couldn't split) the provider's own name decides. The agent hook reads
 * Claude's and Codex's hook payloads, which carry no `mcp`, so it keeps matching names (`isFollowTool`).
 */
export function mcpIdentity(item: { mcp?: unknown }): { server: string; tool: string } | null {
  const mcp = item.mcp as { server?: unknown; tool?: unknown } | null | undefined;
  return mcp && typeof mcp === "object" && typeof mcp.server === "string" && mcp.server && typeof mcp.tool === "string" && mcp.tool ? { server: mcp.server, tool: mcp.tool } : null;
}
