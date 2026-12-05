// Types for shared/match.mjs (plain JS: scripts/build.mjs inlines it into the stdio bridge).
export type Token = { t: string; start: number; end: number };
export function tokenize(text: string): Token[];
export const queryTokens: (query: string) => string[];
export function withinOneEdit(a: string, b: string): boolean;
export function tokenMatch(q: string, t: string): number;
