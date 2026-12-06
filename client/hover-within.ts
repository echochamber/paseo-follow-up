import { useMemo, useState } from "react";
import { Platform } from "react-native";
import { hoverWithinHandlers } from "../shared/hover-within";

/**
 * Invariant 287 (`a-hover-control-stays-under-the-pointer`): a control shown on hover stays while the pointer or focus
 * is on it.
 *
 * Never reveal a control from a Pressable's own onHoverIn/onHoverOut when the control sits inside or beside it.
 * react-native-web's Pressable hover is contained: when the pointer enters a Pressable inside another, the inner one
 * sends a hover lock up the tree and the outer one runs onHoverOut. A control the outer row drew on hover then unmounts
 * the moment the pointer reaches it (2026-12-06, the developer on a resource row: "when I put my mouse on it it
 * disappears"), and with the control gone no pointerenter brings the hover back.
 *
 * Reveal through these props on a View that holds both the row and its control instead: DOM mouseenter and mouseleave
 * never fire while the pointer moves between an element's descendants, and focus counts until it leaves the View
 * (a blur whose next focus is still inside keeps it). Web only: native draws such controls always (touch has no hover).
 */
export type HoverWithin = { hovered: boolean; focused: boolean; shown: boolean; props: object };

/** The props alone, for a caller that tracks enter and leave itself (the agent peek's state machine). */
export function hoverWithinProps(pointer: (inside: boolean) => void, focus: (inside: boolean) => void = pointer): object {
  return Platform.OS === "web" ? hoverWithinHandlers(pointer, focus) : {};
}

/** Pointer or focus anywhere inside the View that takes `props`. `on` false: no props, never shown. */
export function useHoverWithin(on = true): HoverWithin {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const props = useMemo(() => on ? hoverWithinProps(setHovered, setFocused) : {}, [on]);
  return { hovered: on && hovered, focused: on && focused, shown: on && (hovered || focused), props };
}
