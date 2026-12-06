/**
 * The DOM handlers behind client/hover-within.ts (invariant 287), pure so the rule is tested without a renderer:
 * mouseenter and mouseleave for the pointer, and focus that counts until it leaves the element (a blur whose next
 * focus is still inside keeps it).
 */
type BlurEvent = { currentTarget?: { contains?(node: unknown): boolean } | null; relatedTarget?: unknown; nativeEvent?: { relatedTarget?: unknown } };

export function hoverWithinHandlers(pointer: (inside: boolean) => void, focus: (inside: boolean) => void = pointer) {
  return {
    onMouseEnter: () => pointer(true),
    onMouseLeave: () => pointer(false),
    onFocus: () => focus(true),
    onBlur: (e: BlurEvent) => {
      const next = e?.relatedTarget ?? e?.nativeEvent?.relatedTarget;
      if (next && e?.currentTarget?.contains?.(next)) return;
      focus(false);
    },
  };
}
