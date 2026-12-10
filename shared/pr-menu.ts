import { changeNoun, refOf } from "./forge";
import { changesAsk, forgeActs, refuseWhy, type InboxPr, type Row } from "./pr-inbox";
import type { RowMenuItem } from "./row-menu";

/**
 * The Pull requests page's row menu (invariant 371, `prs-row-menu`): the ⋯ on a row, right-click, the menu key and a
 * long-press all open this list. Pure, so the page, the tests and agents read the same items. Every row has Open on
 * its forge, Copy link and Send to an agent (Open workspace instead for a PR a tracked workspace owns, as the pane);
 * each section adds its others from DESIGN.md's table, never its own primary (that is the row's button). An action the
 * forge can't take (FORGE_ACTIONS) or a surface can't serve (Dispatch off) is left out, never shown dead. Each item's
 * ROW_ACTIONS entry names the agent tool that does the same (agent parity).
 */
export const PR_MENU_ACTIONS = ["pr_open", "pr_copy_link", "pr_send_agent", "pr_open_workspace", "pr_auto_merge", "pr_draft", "pr_pick_reviewers"] as const;
export type PrMenuAction = typeof PR_MENU_ACTIONS[number];

export type PrMenuInput = {
  row: Row;
  /** A tracked workspace owns the PR and the host can open it. */
  workspace: boolean;
  /** Dispatch is on (its feature switch): Send to an agent opens its form. */
  dispatch: boolean;
};

/**
 * What Send to an agent puts in Dispatch's note: review someone else's PR; on your own, fix the review comments when
 * there are some to fix (unresolved threads or changes requested), else just work on it.
 */
export function sendWords(row: Row): string {
  const short = changeNoun([row.pr.repo]).short;
  if (!row.mine) return `Review this ${short}`;
  const p = row.pr;
  return changesAsk(p) || p.threads.fromOthers && p.threads.total > p.threads.resolved ? "Fix review comments" : `Work on this ${short}`;
}

/** Copy stack: one `#N title` line per PR, head first as the rail draws it (refOf's sigil: GitLab reads `!N`). */
export function stackLines(prs: readonly Pick<InboxPr, "repo" | "number" | "title">[]): string {
  return [...prs].reverse().map(p => `${refOf(p.repo, p.number)} ${p.title}`).join("\n");
}

export function prRowMenu({ row, workspace, dispatch }: PrMenuInput): RowMenuItem[] {
  const p = row.pr;
  const site = changeNoun([p.repo]).site;
  const items: RowMenuItem[] = [
    { key: "open", action: "pr_open", label: `Open on ${site}`, icon: "ExternalLink", arg: p.url },
    { key: "copy", action: "pr_copy_link", label: "Copy link", icon: "Link", arg: p.url },
  ];
  if (workspace) items.push({ key: "workspace", action: "pr_open_workspace", label: "Open workspace", icon: "PanelRightOpen", arg: p.workspace });
  else if (dispatch) items.push({ key: "send", action: "pr_send_agent", label: "Send to an agent", icon: "Bot", hint: sendWords(row), arg: sendWords(row) });
  if (!row.mine || p.state !== "OPEN") return items;
  const s = row.section;
  // A stacked child sits in its base's section but may have reviewers of its own: offer only what pr_batch takes.
  if (s === "noreviewers" && refuseWhy("add_reviewers", row) === null) items.push({ key: "reviewers", action: "pr_pick_reviewers", label: "Pick reviewers…", icon: "UserPlus" });
  // Auto-merge is Waiting on others' own button; on No reviewers yet it's here while the forge can turn it on. Ready to
  // merge gets it only to turn off: a PR that can merge now merges (DESIGN.md: Auto-merge shows while Merge is waiting),
  // and pr_batch refuses auto_merge there ("ready now"), so the menu never offers what the batch refuses.
  const autoOff = p.autoMerge && forgeActs(p.repo, "auto_merge_off");
  const autoOn = !p.autoMerge && !p.draft && p.canMerge && forgeActs(p.repo, "auto_merge") && s === "noreviewers";
  if (autoOff) items.push({ key: "auto", action: "pr_auto_merge", label: "Turn off auto-merge", icon: "CircleOff", arg: "auto_merge_off" });
  else if (autoOn) items.push({ key: "auto", action: "pr_auto_merge", label: "Auto-merge", icon: "GitMerge", arg: "auto_merge", hint: "Once checks and reviews pass" });
  if (s === "waiting" && !p.draft && forgeActs(p.repo, "draft")) items.push({ key: "draft", action: "pr_draft", label: "Mark as draft", icon: "FilePen" });
  return items;
}

/**
 * Retry on a failed Add reviewers asks the same logins the developer picked (Pick reviewers…), never the saved list in
 * their place; a row's own Add reviewers (nothing picked) asks the saved list as before.
 */
export function retryReviewers(action: string, picked: readonly string[] | undefined): string[] | undefined {
  return action === "add_reviewers" && picked?.length ? [...picked] : undefined;
}
