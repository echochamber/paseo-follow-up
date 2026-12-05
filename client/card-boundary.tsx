import { Component, type ReactNode } from "react";
import { View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text } from "./text";
import { errorText } from "../shared/errors";
import { reportDrop } from "./drop-report";
import type { Theme } from "./kit";

/**
 * One card of the workspace view that fails to draw stays one card (`one-card-never-takes-the-view-down`, invariant
 * 189). A JS error thrown while a card or sheet renders is caught here and the card becomes one line, "This card
 * couldn't be shown", with the error, so every other card still works. Paseo's own boundary sits around the whole
 * plugin surface, so without this one throw blanked the tab ("Plugin failed: …"). `resetKey` (the workspace's
 * `updatedAt`) clears it, so new data tries again. Invariant 51's native crashes (an Android role parsed on the UI
 * thread) happen outside JS and no boundary catches them.
 *
 * `drop` (`one-row-never-blanks-the-view`, invariant 266): the new workspace view's index rows, sections and dock
 * (client/view-r.tsx) drop just the one that throws, logged, and draw the rest. 2026-12-05, 2.7.0-beta.8 on a phone:
 * the view had no boundary of its own, so one row's throw blanked the whole Follow-up tab.
 */
export class CardBoundary extends Component<{ theme: Theme; compact: boolean; name: string; resetKey?: string | number | null; /** Draw nothing in its place: a row or a section that fails is dropped (invariant 266). */ drop?: boolean; /** Drawn under the failed line (a narrow reader's Back). */ after?: ReactNode;
  /** What the daemon's drop report says this was (server/client-drops.ts); else a card named by `name`'s lead word. */ report?: { part: "row" | "section" | "reader" | "card"; section: string | null }; children?: ReactNode }, { error: unknown; key: string | number | null | undefined }> {
  state: { error: unknown; key: string | number | null | undefined } = { error: null, key: this.props.resetKey };
  static getDerivedStateFromError(error: unknown) { return { error: error ?? new Error("Unknown error") }; }
  static getDerivedStateFromProps(props: { resetKey?: string | number | null }, state: { error: unknown; key: string | number | null | undefined }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }
  componentDidCatch(error: unknown) {
    console.warn(`[follow-up] the ${this.props.name} ${this.props.drop ? "row" : "card"} couldn't be drawn: ${errorText(error)}`);
    const r = this.props.report ?? { part: "card" as const, section: this.props.name.split(":")[0] ?? null };
    reportDrop(r.part, r.section, error);
  }
  render() {
    if (!this.state.error) return this.props.children ?? null;
    if (this.props.drop) return null;
    const { theme, compact, name, after } = this.props; const c = theme.colors;
    const line = <View accessible accessibilityLabel={`This card couldn't be shown: ${errorText(this.state.error)}`} testID={`card-failed-${name}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: compact ? 16 : 12, marginTop: 12, paddingHorizontal: 12, paddingVertical: 10, minHeight: compact ? 44 : undefined, borderRadius: 8, borderWidth: 1, borderColor: c.border }}>
      <Icon name="CircleAlert" size={14} color={c.foregroundMuted} />
      <Text numberOfLines={2} style={{ flex: 1, color: c.foregroundMuted, fontSize: compact ? 14 : 13, lineHeight: compact ? 20 : 18 }}>
        <Text style={{ color: c.foreground, fontWeight: "600" }}>This card couldn't be shown</Text>{` · ${errorText(this.state.error)}`}
      </Text>
    </View>;
    return after ? <View>{line}{after}</View> : line;
  }
}

/** A value a surface draws from, made where no boundary can catch it (outside a component's render): on a throw, `fallback`, logged. */
export function orLogged<T>(what: string, fallback: T, make: () => T, section: string | null = null): T {
  try { return make(); } catch (error) { console.warn(`[follow-up] ${what} couldn't be made: ${errorText(error)}`); reportDrop("value", section, error); return fallback; }
}
