import { QueryClient, type QueryClientConfig } from "@tanstack/react-query";

/**
 * The QueryClient every test renders with (`a-test-file-exits-when-its-tests-end`, tests/query-client-timers.test.ts).
 * TanStack Query garbage-collects a query or mutation `gcTime` after its last observer leaves, on a real timer that
 * holds the process open, and client code sets its own (`useWorkspace`: `DETAIL_KEEP_MS`, 30 minutes). An unmount
 * outside `act` unsubscribes late, after a `test.after` that cleared the client, so the detached query scheduled a
 * fresh 30-minute timer nothing could clear, and the file sat idle after its last test (2026-12-01:
 * source-line-says-something and disclosure-beside-itself "hung" run alone; the full suite never showed it).
 * TanStack Query 5.108.4 fixed timers after removal (upstream #12683), but cached queries and mutations still
 * schedule them. Keep this helper so tests need no timer cleanup even before clear() runs.
 * This client forces `gcTime: Infinity` on every query and mutation, over the defaults and over each call's own
 * option, so no gc timer is ever set; nothing else changes.
 */
export function testQueryClient(config: QueryClientConfig = {}): QueryClient {
  const client = new QueryClient(config);
  const query = client.defaultQueryOptions.bind(client);
  const mutation = client.defaultMutationOptions.bind(client);
  client.defaultQueryOptions = (options => ({ ...query(options), gcTime: Infinity })) as typeof client.defaultQueryOptions;
  client.defaultMutationOptions = (options => ({ ...mutation(options), gcTime: Infinity })) as typeof client.defaultMutationOptions;
  return client;
}
