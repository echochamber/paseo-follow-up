// Types for shared/settings-search.mjs (plain JS: scripts/build.mjs inlines it into the stdio bridge for find_action).
export type SettingKind = "section" | "switch" | "select" | "action" | "input" | "row";
export type SettingEntry = {
  /** Stable id: category, section and label, slugged. */
  id: string;
  kind: SettingKind;
  /** A settings category id (shared/settings-nav.ts). */
  category: string;
  /** The section it sits in, or null at the category's top level. */
  section: string | null;
  label: string;
  /** Other labels the same row shows in another state (a setup row's "Continue setup"). */
  also?: string[];
  hint: string | null;
  /** A select's choices. */
  options: string[];
  /** Disclosure ids (client/settings-shell.tsx) that must be open to show it, outermost first. */
  folds: string[];
};
export type Range = [start: number, end: number];
export type SettingHit = {
  entry: SettingEntry;
  score: number;
  rank: { tier: number; strength: number };
  order: number;
  labelRanges: Range[];
  via: { field: string; label: string; text: string; ranges: Range[] } | null;
  /** The query as typed on another keyboard layout that found it; absent on typed matches. */
  layoutQuery?: string;
};
export const SYNONYMS: Record<string, string>;
export function settingsCategoryTitle(id: string): string;
export function searchSettings(query: string, index?: readonly SettingEntry[], limit?: number, physical?: string | null): SettingHit[];
export function layoutHint(hits: readonly { layoutQuery?: string | null }[]): string | null;
export function groupSettingHits(hits: readonly SettingHit[]): { category: string; title: string; hits: SettingHit[] }[];
export function closestCategory(query: string, index?: readonly SettingEntry[]): { category: string; title: string } | null;
export function settingPath(entry: SettingEntry): string;
export function settingsForAgent(query: string, limit?: number): { setting: string; hint?: string }[];
