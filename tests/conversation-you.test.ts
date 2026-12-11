// The developer reads as "You" in Conversation (docs/prs.md: their own review and thread comments, as #703's
// reviewerName does on the reviewers line). The logins come with the PR's subject (`subjectOfInbox` carries the inbox
// row's `me`), never from a new read. Renders the real Conversation under the strict native stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as ce } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { testQueryClient } from "./support/query-client";
import { subjectOfInbox, type PrSubject } from "../shared/pr-subject";
import type { InboxPr, PrDetail } from "../shared/pr-inbox";
const createElement = (type: unknown, props: unknown, ...kids: unknown[]) => ce(type as never, props as never, ...(kids as never[]));

register("./support/native/hooks.mjs", import.meta.url);
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Rendered = { root: Node & { findAll(f: (n: Node) => boolean): Node[] }; unmount(): void };
const { create, act } = await import("react-test-renderer" as string) as { create: (el: unknown) => Rendered; act: (f: () => Promise<void> | void) => Promise<void> };
const { Conversation } = await import("../client/pr-detail");
const colors = new Proxy({}, { get: () => "#888888" });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Invented: a fictional repository, people and words.
const AT = Date.parse("2026-01-01T09:00:00Z");
const DETAIL = {
  key: "example/app#41", body: "Retries each failed delivery with backoff.", images: {},
  threads: [{ id: "T1", path: "server/hooks.ts", line: 12, resolved: false, outdated: false, canReply: true, canResolve: true, canUnresolve: false, more: 0,
    comments: [
      { id: "C1", author: "dana", name: "Dana Lee", body: "Cap the backoff at a minute?", at: AT, url: "https://github.com/example/app/pull/41#c1" },
      { id: "C2", author: "Kai-Doe", name: "Kai Doe", body: "Capped at 60 s now.", at: AT + 1, url: "https://github.com/example/app/pull/41#c2" },
    ] }],
  threadsTotal: 1, threadsCursor: null, files: [], filesTotal: 0, filesCursor: null, assignees: [], linked: [], checks: [], checksTotal: 0, mine: false,
  reviews: [
    { id: "R1", author: "kai-doe", name: "Kai Doe", state: "approved", body: "Looks right.", at: AT + 2, url: "https://github.com/example/app/pull/41#r1" },
    { id: "R2", author: "rin", name: "Rin Quill", state: "commented", body: "Ran it against the sandbox.", at: AT + 3, url: "https://github.com/example/app/pull/41#r2" },
  ],
} as unknown as PrDetail;

const textOf = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" && "children" in n ? ((n as Node).children ?? []).map(textOf).join("") : "";
const clients: QueryClient[] = [];
test.after(() => { for (const c of clients) c.clear(); });

async function conversation(s: PrSubject): Promise<string> {
  let r!: Rendered; const orig = console.error; console.error = () => {};
  try {
    await act(async () => {
      r = create(createElement(QueryClientProvider, { client: clients[clients.push(testQueryClient({ defaultOptions: { queries: { retry: false } } })) - 1] },
        createElement(Conversation, { ctx: { theme: { colors }, compact: false, now: AT + 60_000, openLink() {} }, s, detail: DETAIL, queryKey: ["t"] })));
    });
    const text = textOf(r.root.findAll(() => true)[0]); r.unmount(); return text;
  } finally { console.error = orig; }
}

const SUBJECT: PrSubject = { key: "example/app#41", repo: "example/app", number: 41, url: "https://github.com/example/app/pull/41", headSha: "abc123", updatedAt: AT };

test("the developer's own review and thread comment read 'You' in Conversation; others keep their names", async () => {
  const text = await conversation({ ...SUBJECT, me: ["@kai-doe"] });
  assert.match(text, /You · /, "the developer's review and comment say You");
  assert.doesNotMatch(text, /Kai Doe/, "never the developer's own name");
  assert.match(text, /Dana Lee/); assert.match(text, /Rin Quill/);
  // Without the logins (a surface that doesn't know them) names stay as GitHub has them.
  assert.match(await conversation(SUBJECT), /Kai Doe/);
});

test("the inbox row's logins travel with its subject, so the pane needs no new read", () => {
  const pr = { repo: "example/app", number: 41, url: SUBJECT.url, headSha: "abc123", updatedAt: AT, additions: 1, deletions: 0 } as unknown as InboxPr;
  assert.deepEqual(subjectOfInbox(pr, ["kai-doe"]).me, ["kai-doe"]);
  assert.equal(subjectOfInbox(pr).me, undefined);
});
