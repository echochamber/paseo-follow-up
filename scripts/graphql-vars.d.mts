/** Types for scripts/graphql-vars.mjs, for tests and fakes that import it. */
export type DeclaredVariable = { name: string; type: string; list: boolean; required: boolean; itemRequired: boolean };
export function declaredVariables(query: string): DeclaredVariable[];
export function variableErrors(query: string, variables?: Record<string, unknown>): string[];
export function variableErrorReply(errors: string[]): { errors: { extensions: { code: string }; message: string }[] };
