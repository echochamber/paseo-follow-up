export function rememberSearch<R>(reply: R, known: Map<string, unknown>): R;
export function nodesReply(ids: readonly string[] | undefined, known: Map<string, unknown>): { data: { rateLimit: Record<string, unknown>; nodes: unknown[] } };
export function isNodesRead(query: string | undefined): boolean;
export function isPageSearch(query: string | undefined): boolean;
