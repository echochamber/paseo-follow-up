/**
 * A timeline tool call's name for matching. Paseo 0.20.3 names the MCP server and tool on each call
 * (`mcp: { server, tool }`, getpaseo/paseo#12492), since every provider spells them differently. When it's set the
 * call reads as `server.tool` (Codex's spelling, which every pattern that matches tool names here accepts); otherwise
 * it's the provider's own name, as on daemons before 0.20.3 or a name Paseo couldn't split. The agent hook reads
 * Claude's and Codex's hook payloads, which carry no `mcp`, so it keeps matching names (`isFollowTool`).
 */
export function callName(item: { name?: unknown; mcp?: unknown }): string {
  const mcp = item.mcp as { server?: unknown; tool?: unknown } | null | undefined;
  if (mcp && typeof mcp === "object" && typeof mcp.server === "string" && mcp.server && typeof mcp.tool === "string" && mcp.tool) return `${mcp.server}.${mcp.tool}`;
  return typeof item.name === "string" ? item.name : "";
}
