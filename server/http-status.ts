/**
 * The HTTP status in a tool's error text, only where the tool puts one: `HTTP nnn` (`glab: 404 Project Not Found
 * (HTTP 404)`, `glab: HTTP 429`, `GitHub HTTP 502`) or a status leading a line (`glab: 404 Not Found`). Never a number
 * elsewhere: a network error quotes its URL (`…/svc-404%2Fapp/merge_requests/429: dial tcp …`), and a 429 or 404 read
 * out of it would pause a host, blank a known MR or mislabel a report. The one rule: GitLab's reader (`glabStatus`,
 * server/gitlab.ts) and the report's error codes (server/report-issue-adapter.ts) both read through it
 * (`glab-status-only-from-glab`, invariant 335). No imports, so the report never loads server/gitlab.ts.
 */
export function httpStatusOf(text: string): number | null {
  const m = /\bHTTP (\d{3})\b/.exec(text) ?? /^(?:glab: )?([1-5]\d\d)(?= |$)/m.exec(text);
  return m ? Number(m[1]) : null;
}
