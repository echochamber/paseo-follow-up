/**
 * alike-asks-are-one-row (AGENTS.md invariant 320): Needs you lists what the developer has to act on, once per decision.
 *
 * - Items of one kind that take the same action on the same target fold into one `group` row: "Add alice and bob as
 *   reviewers on 18 PRs" with one action that does all of them, and an expand that lists each member, still actionable
 *   alone. Which kinds group, and by what key, is one table (`GROUPS`); a kind not in it never groups.
 * - Items that wait on someone else (a reviewer, another person: `person`) aren't the developer's to act on now. They
 *   leave Needs you and its counts, and the surfaces that list a workspace's Needs you draw them as one quiet line at
 *   its end ("3 waiting on others", `waitingLine`), expandable.
 *
 * `needsYou` (shared/attention.ts) returns the grouped list, so every count (Home, the sidebar view, Catch up's deck,
 * the panel, the new view, the pill, the phone) reads one source. `allNeeds` stays ungrouped: Dismiss and Undo work
 * on the members. 2026-12-08, the developer: a workspace read "Needs you 24" for one merge, three rows waiting on
 * reviewers and 18 "Add reviewers to #N" rows naming the same two people.
 */
import type { NeedItem } from "./attention";
import { prRef } from "./forge";

type Member = Exclude<NeedItem, { kind: "group" }>;
type Of<K extends Member["kind"]> = Extract<Member, { kind: K }>;

/** One grouping rule: what makes two items the same ask (null: this one never groups), and the group's words. */
type GroupRule<K extends Member["kind"]> = { key: (i: Of<K>) => string | null; title: (members: readonly Of<K>[]) => string; detail: (members: readonly Of<K>[]) => string };

const numbers = (ms: readonly { prKey: string }[]) => ms.map(m => prRef(m.prKey)).join(", ");

/**
 * The kinds that group. Kinds left out, and why:
 * - merge: already one row per stack (the top PR's Merge merges the PRs under it); two stacks are two decisions.
 * - send, finish, retry: one per batch, and one batch per workspace at a time.
 * - question, answer, message, check, capped, stuck, alert: each is its own decision or its own queue item.
 * - hold: one per workspace.
 * - person: not grouped but folded out of Needs you (`waitingOnOthers`).
 */
export const GROUPS: { [K in Member["kind"]]?: GroupRule<K> } = {
  // Same people on every PR: one click asks them on all (the same request each row's Add reviewers sends; an agent's
  // add_reviewers takes the PRs as a list). A PR with nobody to suggest opens a picker, so it stays its own row.
  reviewers: {
    key: i => i.suggested.length ? [...i.suggested].sort((a, b) => a.localeCompare(b)).join("\u0000") : null,
    title: ms => `Add ${ms[0]!.suggested.join(" and ")} as reviewers on ${ms.length} PRs`,
    detail: ms => numbers(ms),
  },
};

/** The kinds that wait on someone other than the developer: never counted, drawn as one quiet line. */
export const WAITING_KINDS: ReadonlySet<NeedItem["kind"]> = new Set(["person"]);
export const waitsOnOthers = (i: NeedItem) => WAITING_KINDS.has(i.kind);

export type NeedGroup = Extract<NeedItem, { kind: "group" }>;

/**
 * The developer's Needs you from a workspace's items (after Dismiss): alike items folded into one row where the first
 * of them was, and items waiting on others left out. Order otherwise unchanged.
 */
export function groupNeeds(items: readonly NeedItem[]): NeedItem[] {
  const buckets = new Map<string, Member[]>();
  const keyOf = (i: NeedItem): string | null => {
    if (i.kind === "group") return null;
    const rule = GROUPS[i.kind] as GroupRule<typeof i.kind> | undefined;
    const k = rule?.key(i as never);
    return k == null ? null : `${i.kind}:${k}`;
  };
  for (const i of items) { const k = keyOf(i); if (k) buckets.set(k, [...buckets.get(k) ?? [], i as Member]); }
  const out: NeedItem[] = [];
  const placed = new Set<string>();
  for (const i of items) {
    if (waitsOnOthers(i)) continue;
    const k = keyOf(i);
    const members = k ? buckets.get(k)! : [];
    if (!k || members.length < 2) { out.push(i); continue; }
    if (placed.has(k)) continue;
    placed.add(k);
    const rule = GROUPS[members[0]!.kind] as GroupRule<Member["kind"]>;
    out.push({ kind: "group", key: `group:${k}`, of: members[0]!.kind, members, title: rule.title(members as never), detail: rule.detail(members as never) });
  }
  return out;
}

/** The items of a workspace that wait on someone else, from the same ungrouped list. */
export const waitingItems = (items: readonly NeedItem[]): NeedItem[] => items.filter(waitsOnOthers);

/** The quiet line's words: "3 waiting on others". Null with none. */
export const waitingLine = (n: number): string | null => n ? `${n} waiting on others` : null;

/** Every single item a list holds, its groups opened: what a group's one action or Dismiss reaches. */
export const memberItems = (items: readonly NeedItem[]): NeedItem[] => items.flatMap(i => i.kind === "group" ? i.members : [i]);

export const isGroupKey = (key: string) => key.startsWith("group:");
/**
 * The members a group key stands for, from a workspace's ungrouped items (`allNeeds`, Dismiss's own list): a group's
 * Dismiss removes each of them, and its Undo brings each back. Empty when no such group forms from these items.
 */
export function groupMembers(all: readonly NeedItem[], key: string): NeedItem[] {
  const g = groupNeeds(all).find(i => i.key === key);
  return g?.kind === "group" ? g.members : [];
}
