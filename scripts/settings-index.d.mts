// Types for scripts/settings-index.mjs.
import type { SettingEntry } from "../shared/settings-search.mjs";
export const OUT: string;
export const UNREAD_OK: Record<string, string | { label: string; hint: string } | { section: string; hint?: string }>;
export const TABLES: readonly { file: string; table: string; label: string; hint: string; drawnBy: string; section: string; options: string[] }[];
export type BuiltIndex = { entries: SettingEntry[]; unread: { at: string; what: string }[]; categories: { id: string; title: string }[] };
export function buildSettingsIndex(root?: string): BuiltIndex;
export function renderSettingsIndex(built: Pick<BuiltIndex, "entries" | "categories">): string;
