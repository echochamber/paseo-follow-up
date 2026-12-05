import { FloatingSurface } from "./floating-surface";
import { useState } from "react";
import { View } from "react-native";
import { Pressable, Text } from "./text";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, SettingsRow, useToast } from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { setPrWorkflowRpc } from "../shared/contracts";
import { OWN_REPO_WORDS, REVIEW_MODE_LABELS, REVIEW_MODES, reviewRules, setReviewRules, type ReviewFrom, type ReviewMode } from "../shared/pr-workflow";
import { repoKey } from "../shared/reviewers";
import { MenuItemContent, menuItemRow } from "./menu-item";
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
 * Sets a repository's review mode (Settings → PR workflow → Review, or the Needs-you reviewers row). The client's
 * No review set changes at once, so Needs you and the pill drop the asks before the server answers; then everything
 * that read the old set is fetched again.
 */
export function useSetReviewMode() {
  const write = useRpc(setPrWorkflowRpc); const cache = useQueryClient(); const toast = useToast();
  const refresh = () => {
    for (const queryKey of [["follow-up", "workspace"], overviewKey, reviewerSettingsKey, shippingKey]) void cache.invalidateQueries({ queryKey });
  };
  /** The repository's own pick (null: the default's Review); the rules change at once, before the server answers. */
  const local = (repo: string, mode: ReviewMode | null) => {
    const key = repoKey(repo); const { [key]: _, ...rest } = reviewRules().repos;
    setReviewRules({ repos: mode ? { ...rest, [key]: mode } : rest });
  };
  /**
   * `undoable`: the toast offers Undo (the Needs-you link). "undo": that Undo itself, which restores without a toast.
   * Undo puts back what was set on the repository, not what it showed: a repository that followed the default follows
   * it again.
   */
  const set = (repo: string, mode: ReviewMode | null, undoable: boolean | "undo") => {
    const before = reviewRules().repos[repoKey(repo)] ?? null;
    local(repo, mode); refresh();
    return runAction({ label: "Review", toast, run: () => write({ repo, review: mode }), onSuccess: refresh,
      failure: `Couldn't change review for ${repo}`,
      success: () => {
        const message = mode === "none" ? noReviewNotice(repo) : mode === "team" ? `${repo}: team review. ${REVIEW_MODE_LABELS.team.hint}` : `${repo}: review back to the default`;
        if (undoable === "undo") return null;
        if (!undoable || !hasToastHost()) return message;
        pushToast("success", message, [{ label: "Undo", onPress: () => void set(repo, before, "undo") }], { durationMs: REVIEW_UNDO_MS, keep: true });
        return null;
      } }, `review:${repoKey(repo)}`).then(ok => { if (!ok) { local(repo, before); refresh(); } return ok; });
  };
  return set;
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

/** The Review row's sentence: why a repository on the default is where it is ("your own repo"). */
export function reviewHint(mode: ReviewMode, from: ReviewFrom): string {
  return from === "own" ? `${OWN_REPO_WORDS[0].toUpperCase()}${OWN_REPO_WORDS.slice(1)}: the agent merges its own PRs once checks pass.` : REVIEW_MODE_LABELS[mode].hint;
}

/**
 * Settings → PR workflow → <repository> → Review: the default, Team review or No review, each with its one sentence.
 * A menu of its own (not the host's select) so each choice carries its hint, built from the shared MenuItemContent
 * (invariant menu-glyphs-center-on-their-item): the check sits in the glyph slot, centred on the two-line item.
 * `set`: what the repository sets (null: the default); `value`/`from`: what is in effect here and why.
 */
export function ReviewModeRow({ repo, value, set, from, fallback, theme, compact, busy, onChange }: { repo: string; value: ReviewMode; set: ReviewMode | null; from: ReviewFrom; fallback: { mode: ReviewMode; from: ReviewFrom }; theme: Theme; compact: boolean; busy: boolean; onChange: (mode: ReviewMode | null) => void }) {
  const c = theme.colors;
  const [open, setOpen] = useState(false);
  // Short enough for a phone's pill; the hint under the row says why ("Your own repo: …").
  const defaultLabel = `Default · ${REVIEW_MODE_LABELS[fallback.mode].label}`;
  const shown = set ? REVIEW_MODE_LABELS[set].label : defaultLabel;
  const items: { key: string; mode: ReviewMode | null; label: string; hint: string }[] = [
    // Beside "Team review" it would say the same twice: it says what choosing it means, following the default.
    { key: "default", mode: null, label: defaultLabel, hint: fallback.from === "own" ? reviewHint(fallback.mode, fallback.from) : "Follows the default's Review if it changes." },
    ...REVIEW_MODES.map(mode => ({ key: mode, mode, label: REVIEW_MODE_LABELS[mode].label, hint: REVIEW_MODE_LABELS[mode].hint })),
  ];
  return <View style={{ zIndex: open ? 30 : undefined }}>
    <SettingsRow label="Review" hint={reviewHint(value, from)}>
      <View style={{ position: "relative", alignSelf: compact ? "stretch" : "flex-end" }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Review for ${repo}: ${shown}`} aria-expanded={open} accessibilityState={{ expanded: open, disabled: busy }} disabled={busy}
          onPress={() => setOpen(o => !o)} hitSlop={compact ? 0 : 4}
          // The host select's shape (a pill with a hairline), so the row reads like Ship with and Merge method above it.
          style={state => ({ flexDirection: "row", alignItems: "center", justifyContent: compact ? "space-between" : "center", gap: 8, minHeight: compact ? 44 : 32, paddingHorizontal: 16,
            borderRadius: 999, borderWidth: 1, borderColor: c.border, opacity: busy ? 0.45 : 1,
            backgroundColor: open || (state as { hovered?: boolean }).hovered ? c.surface2 : "transparent" })}>
          <Text numberOfLines={1} style={{ color: c.foreground, fontSize: compact ? 15 : 14, flexShrink: 1 }}>{shown}</Text>
          <Icon name="ChevronDown" size={compact ? 16 : 12} color={c.foregroundMuted} />
        </Pressable>
        {open && <FloatingSurface role="menu" label={`Review for ${repo}`} width={compact ? 264 : 340} onClose={() => setOpen(false)} style={{ paddingVertical: 4,
          borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 }}>
          {items.map(item => { const selected = item.mode === set; return <Pressable key={item.key} accessibilityRole="menuitem" accessibilityState={{ selected }} onPress={() => { setOpen(false); if (!selected) onChange(item.mode); }}
            style={state => ({ ...menuItemRow(compact), minHeight: compact ? 56 : 44, paddingHorizontal: compact ? 12 : 10, paddingVertical: 6, backgroundColor: (state as { hovered?: boolean }).hovered ? c.surface2 : "transparent" })}>
            <MenuItemContent theme={theme} touch={compact} glyph={selected ? "Check" : null} label={item.label} hint={item.hint} hintLines={compact ? 2 : 1} />
          </Pressable>; })}
        </FloatingSurface>}
      </View>
    </SettingsRow>
  </View>;
}
