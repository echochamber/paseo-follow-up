import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import { LayoutCapture, type LayoutKey } from "../shared/layout-swap.mjs";

/**
 * The physical keys typed into one field (web; invariant 283): every search box's `Field` with `onLayoutQuery` gets the
 * query rebuilt as if typed on US QWERTY, so a query typed on any other layout still finds what was meant. Paste, cut,
 * drop, IME composition and selection edits drop it until the field is empty again (`LayoutCapture`). Returns what the
 * field's onChangeText calls with each new value; phones get null (soft keyboards report no physical keys).
 */
export function useLayoutCapture(input: { current: unknown }, onLayoutQuery: ((physical: string | null, value: string) => void) | undefined): (value: string) => void {
  const capture = useRef(new LayoutCapture());
  const callback = useRef(onLayoutQuery); callback.current = onLayoutQuery;
  const on = !!onLayoutQuery;
  useEffect(() => {
    if (Platform.OS !== "web" || !on) return;
    type Input = { value: string; selectionStart: number | null; selectionEnd: number | null };
    type InputEvent = LayoutKey & { target: unknown };
    type Listen = (name: string, listener: (e: InputEvent) => void, capture: boolean) => void;
    const doc = (globalThis as unknown as { document?: { addEventListener: Listen; removeEventListener: Listen } }).document;
    if (!doc) return;
    const belongs = (e: InputEvent) => e.target === input.current;
    const key = (e: InputEvent) => {
      if (!belongs(e)) return;
      const field = e.target as Input;
      capture.current.key(e, field.value, field.selectionStart, field.selectionEnd);
    };
    const reset = (e: InputEvent) => { if (belongs(e)) { capture.current.reset(); callback.current?.(null, (e.target as Input).value); } };
    doc.addEventListener("keydown", key, true);
    const resets = ["paste", "cut", "drop", "compositionstart", "compositionend", "select"];
    for (const event of resets) doc.addEventListener(event, reset, true);
    return () => { doc.removeEventListener("keydown", key, true); for (const event of resets) doc.removeEventListener(event, reset, true); };
  }, [input, on]);
  return value => { if (callback.current) callback.current(capture.current.change(value), value); };
}

/**
 * A search box's physical query, kept with the value it was rebuilt for: a query set any other way (cleared, restored)
 * gets none. Pass `onLayoutQuery` to the box's `Field`, and the first value to its search.
 */
export function usePhysicalQuery(query: string): [physical: string | null, onLayoutQuery: (physical: string | null, value: string) => void] {
  const [kept, setKept] = useState<{ value: string; physical: string | null } | null>(null);
  const onLayoutQuery = useCallback((physical: string | null, value: string) => setKept({ value, physical }), []);
  return [kept?.value === query ? kept.physical : null, onLayoutQuery];
}
