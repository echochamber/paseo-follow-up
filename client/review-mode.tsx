import { Pressable, Text } from "./text";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { setPrWorkflowRpc } from "../shared/contracts";
import { REVIEW_MODE_LABELS, reviewRules, setReviewRules, type ReviewMode } from "../shared/pr-workflow";
import type { SetPrWorkflowInput } from "../shared/workflows";
import { repoKey } from "../shared/reviewers";
import { hasToastHost, pushToast, runAction } from "./toasts";
import { text, type Theme } from "./kit";
import { overviewKey } from "./keys";
import { reviewerSettingsKey } from "./reviewers";

/** How long the "no review" Undo lasts (held while the pointer or focus is on it), as a rename's does. */
export const REVIEW_UNDO_MS = 10_000;
const shippingKey = ["follow-up", "pr-workflow"];

/** "example/app: no review. The agent merges its own PRs once checks pass." The undo bar says the mode's one sentence. */
export const noReviewNotice = (repo: string) => `${repo}: no review. ${REVIEW_MODE_LABELS.none.hint}`;

/**
 * Sets a repository's review (the Needs-you reviewers row's "Let the agent merge"): the repository moves to a workflow
 * like its own with that review (Agent merges, usually). The client's review rules change at once, so Needs you and
 * the pill drop the asks before the server answers; then everything that read the old rules is fetched again.
 */
export function useSetReviewMode() {
  const write = useRpc(setPrWorkflowRpc); const cache = useQueryClient(); const toast = useToast();
  const refresh = () => {
    for (const queryKey of [["follow-up", "workspace"], overviewKey, reviewerSettingsKey, shippingKey]) void cache.invalidateQueries({ queryKey });
  };
  /** What the repository picked (null: the rule's); the rules change at once, before the server answers. */
  const local = (repo: string, mode: ReviewMode | null) => {
    const key = repoKey(repo); const { [key]: _, ...rest } = reviewRules().repos;
    setReviewRules({ repos: mode ? { ...rest, [key]: mode } : rest });
  };
  const run = (repo: string, mode: ReviewMode | null, input: SetPrWorkflowInput, undoable: boolean | "undo"): Promise<boolean> => {
    const key = repoKey(repo);
    // Undo puts back the workflow the repository had picked, or the rule: never a copy of what it showed.
    const before = { mode: reviewRules().repos[key] ?? null, workflow: reviewRules().assigned?.[key] ?? null };
    local(repo, mode); refresh();
    return runAction({ label: "Review", toast, run: () => write(input), onSuccess: refresh,
      failure: `Couldn't change review for ${repo}`,
      success: () => {
        const message = mode === "none" ? noReviewNotice(repo) : mode === "team" ? `${repo}: team review. ${REVIEW_MODE_LABELS.team.hint}` : `${repo}: back to the rule's workflow`;
        if (undoable === "undo") return null;
        if (!undoable || !hasToastHost()) return message;
        pushToast("success", message, [{ label: "Undo", onPress: () => void run(repo, before.mode, { repo, workflow: before.workflow }, "undo") }], { durationMs: REVIEW_UNDO_MS, keep: true });
        return null;
      } }, `review:${key}`).then(ok => { if (!ok) { local(repo, before.mode); refresh(); } return ok; });
  };
  return (repo: string, mode: ReviewMode, undoable: boolean) => run(repo, mode, { repo, review: mode }, undoable);
}

/**
 * The reviewers and merge rows' quiet second action: a verb-first link under the detail line, so the row keeps its one
 * button (Add reviewers, Merge). It sets the PR's repository to No review, with Undo. 44 px tall on touch. Invariant a-no-review-repo-never-asks-for-review-or-merge.
 */
export function NoReviewLink({ repo, theme, compact }: { repo: string; theme: Theme; compact: boolean }) {
  const c = theme.colors; const t = text(c, compact);
  const set = useSetReviewMode();
  const label = `Let the agent merge in ${repo}`;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={REVIEW_MODE_LABELS.none.hint} onPress={() => void set(repo, "none", true)}
    hitSlop={compact ? 0 : 4} style={{ alignSelf: "flex-start", minHeight: compact ? 44 : 24, justifyContent: "center" }}>
    {state => <Text numberOfLines={1} style={[t.meta, { color: (state as { hovered?: boolean }).hovered ? c.foreground : c.foregroundMuted, textDecorationLine: "underline" }]}>{label}</Text>}
  </Pressable>;
}
