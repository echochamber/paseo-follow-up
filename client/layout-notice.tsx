// The search box's layout notice, kept outside the textbox. Home, the sidebar view, section searches and linked
// items draw it; its own module so none of them imports Home's chrome for it (invariant 357).
import { Text } from "./text";
import { text, type Theme } from "./kit";

/** Kept outside the textbox: never changes the query or adds a decision to the search flow. */
export function LayoutNotice({ theme, query, dense }: { theme: Theme; query?: string | null; dense: boolean }) {
  return <Text accessibilityLiveRegion="polite" numberOfLines={2} style={{ ...text(theme.colors, dense).meta, ...(query ? { paddingTop: 4 } : { height: 0 }) }}>{query ? `Showing results for “\u2068${query}\u2069”` : ""}</Text>;
}
