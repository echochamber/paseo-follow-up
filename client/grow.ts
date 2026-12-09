import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, type NativeSyntheticEvent, type TextInputContentSizeChangeEventData } from "react-native";
import { growHeight } from "../shared/grow";

type WebArea = { style?: { height: string }; scrollHeight?: number; offsetHeight?: number; addEventListener?(t: string, f: () => void): void; removeEventListener?(t: string, f: () => void): void; ownerDocument?: { addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void } };

/**
 * A multi-line field that grows with its words (the-box-grows-with-the-words): from `min` up to `max`, then it scrolls
 * inside. Web: react-native-web reports no content size for a textarea, so it is measured after each change (shrunk to
 * fit, its scroll height read); native: `onContentSizeChange`. `resizable` (desktop web): the field also takes the
 * browser's own drag handle, and a height the developer drags to is kept as the field's floor (and its ceiling, when
 * dragged past `max`, up to `shared/grow.ts` HAND_MAX) for as long as `remember` names the same field.
 */
export function useGrowHeight(value: string, { min, max, pad = 0, resizable = false, remember }: { min: number; max: number; pad?: number; resizable?: boolean; remember?: string }) {
  const ref = useRef<unknown>(null);
  const [content, setContent] = useState(min);
  const [hand, setHand] = useState<number | null>(() => (remember && chosen.get(remember)) || null);
  const height = growHeight(content, min, max, hand);
  useLayoutEffect(() => {
    const el = ref.current as WebArea | null;
    if (Platform.OS !== "web" || !el?.style || el.scrollHeight === undefined) return;
    const measure = () => { const was = el.style!.height; el.style!.height = "0px"; const h = el.scrollHeight!; el.style!.height = was; setContent(h); };
    measure();
    // a-field-measures-at-its-own-width: the words wrap at the field's width, so a width change (a pane's divider
    // dragged, a phone browser rotated, a pane that mounted before its first layout and measured its placeholder one
    // character a line) measures it again; before, the height waited for the next keystroke.
    const RO = (globalThis as { ResizeObserver?: new (f: () => void) => { observe(n: unknown): void; disconnect(): void } }).ResizeObserver;
    if (!RO) return;
    let width = (el as { clientWidth?: number }).clientWidth ?? 0;
    const ro = new RO(() => { const w = (el as { clientWidth?: number }).clientWidth ?? 0; if (w !== width) { width = w; measure(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, min]);
  // The browser's handle sets the textarea's height inline; a pointer released after it moved there is a choice.
  const set = useRef(height); set.current = height;
  useEffect(() => {
    const el = ref.current as WebArea | null;
    if (!resizable || Platform.OS !== "web" || !el?.addEventListener || !el.ownerDocument) return;
    const doc = el.ownerDocument;
    let down = false;
    const start = () => { down = true; };
    const end = () => {
      if (!down) return; down = false;
      const h = el.offsetHeight ?? 0;
      if (h && Math.abs(h - set.current) > 2) { setHand(h); if (remember) chosen.set(remember, h); }
    };
    el.addEventListener("pointerdown", start); doc.addEventListener("pointerup", end);
    return () => { el.removeEventListener?.("pointerdown", start); doc.removeEventListener("pointerup", end); };
  }, [resizable, remember]);
  const onContentSizeChange = (e: NativeSyntheticEvent<TextInputContentSizeChangeEventData>) => { if (Platform.OS !== "web") setContent(e.nativeEvent.contentSize.height + pad); };
  return { ref, height, onContentSizeChange, resizeStyle: resizable && Platform.OS === "web" ? { resize: "vertical" } as object : Platform.OS === "web" ? { resize: "none" } as object : {} };
}

/** Heights dragged by hand this app session, per field. */
const chosen = new Map<string, number>();
