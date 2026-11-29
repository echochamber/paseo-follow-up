import { useEffect, useRef, useState } from "react";
import { Image, Platform, View, type StyleProp, type TextStyle } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Pressable, Text } from "./text";
import { withAlpha, type Colors } from "./theme";
import { ImageViewer, refocus, useImageViewer, type ViewedImage } from "./image-viewer";
import { attachmentImageRpc } from "../shared/contracts";
import { attachmentImagePath } from "../shared/images";

/**
 * An image in agent text (`an-image-in-text-is-never-its-link`, docs/client.md#images-in-agent-text): the
 * `![alt](src)` a message carries (shared/markdown.ts parses it) drawn as a small thumbnail when Follow-up can load it,
 * else as a quiet "Image" chip, never the raw link. Which source loads:
 *
 * - A Paseo attachment (an image the developer attached, or a tool made): read on the host through
 *   `follow.attachment-image`, which takes only that path shape and checks the bytes.
 * - A `data:image/...` source: drawn as it is; nothing is fetched.
 * - A remote http(s) image: a chip that opens it in the browser, never loaded in place. Loading it on render would tell
 *   whatever host the text names (an agent quoting a PR, a Slack thread or an issue) that the developer looked, and
 *   when (a tracking pixel), with no click from them.
 * - Anything else (another local path, blob:): a chip, inert.
 *
 * A thumbnail opens the image viewer (client/image-viewer.tsx). One whose read fails (Paseo cleared its temp folder on
 * restart) or whose bytes don't draw falls back to the chip.
 */

const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export type ImageSource = { kind: "attachment" | "data" | "remote" | "other"; src: string };
export function imageSource(src: string): ImageSource {
  const s = src.trim();
  if (attachmentImagePath(s)) return { kind: "attachment", src: s };
  if (DATA_IMAGE.test(s)) return { kind: "data", src: s };
  if (/^https?:\/\//i.test(s)) return { kind: "remote", src: s };
  return { kind: "other", src: s };
}

/** The chip's words: the alt text when it says more than "Image" (shortened), else "Image". */
export function chipLabel(alt: string): string {
  const a = alt.replace(/\s+/g, " ").trim();
  if (!a || /^image$/i.test(a)) return "Image";
  return a.length > 60 ? `${a.slice(0, 59)}…` : a;
}

// Attachment reads, by source, so a re-render (the Chat section re-reads its turn) never asks twice. Bounded by size:
// the oldest go once the kept data passes CACHE_BYTES.
const CACHE_BYTES = 24 * 1024 * 1024;
const cache = new Map<string, Promise<string | null>>();
const sizes = new Map<string, number>();
function remember(src: string, p: Promise<string | null>) {
  cache.set(src, p);
  void p.then(url => {
    if (!url) { cache.delete(src); return; } // a failed read may succeed later (a retried message re-attaches it)
    sizes.set(src, url.length);
    let total = [...sizes.values()].reduce((a, b) => a + b, 0);
    for (const key of cache.keys()) {
      if (total <= CACHE_BYTES || key === src) break;
      total -= sizes.get(key) ?? 0; cache.delete(key); sizes.delete(key);
    }
  });
}

/** The thumbnail's height; its width follows the image's shape, within these bounds. */
const THUMB_H = 96; const THUMB_MIN_W = 56; const THUMB_MAX_W = 220;

const neutral = "rgba(127,127,127,0.16)";

/** The quiet chip: inline, in the text's own size, muted. A remote image's chip is a link that opens it. */
export function ImageChip({ alt, src, colors: c, linkColor, open, style }: { alt: string; src: string; colors?: Colors; linkColor?: string; open?: (url: string) => void; style?: StyleProp<TextStyle> }) {
  const label = chipLabel(alt);
  const source = imageSource(src);
  const look: TextStyle = { color: c ? c.foregroundMuted : undefined, backgroundColor: c ? withAlpha(c.foregroundMuted, 0.14) : neutral, borderRadius: 4, ...(Platform.OS === "web" ? { paddingHorizontal: 5, whiteSpace: "nowrap" } as object : null) };
  if (source.kind === "remote" && open) {
    return <Text accessibilityRole="link" accessibilityLabel={`Open image: ${label}`} accessibilityHint="Opens in your browser"
      {...(Platform.OS === "web" ? { href: source.src, hrefAttrs: { target: "_blank", rel: "noopener noreferrer" } } : {})}
      onPress={(e: { preventDefault?: () => void; stopPropagation?: () => void }) => { e?.preventDefault?.(); e?.stopPropagation?.(); open(source.src); }}
      style={[style, look, { textDecorationLine: "underline" }, linkColor ? { color: linkColor } : null]}>{label}</Text>;
  }
  return <Text accessibilityLabel={label === "Image" ? "An image" : `An image: ${label}`} style={[style, look]}>{label}</Text>;
}

/**
 * A thumbnail on its own line, or the chip when the source can't load here. `style` is the text's, for the chip's size.
 */
export function TextImage({ alt, src, colors, linkColor, open, style }: { alt: string; src: string; colors?: Colors; linkColor?: string; open?: (url: string) => void; style?: StyleProp<TextStyle> }) {
  const source = imageSource(src);
  const read = useRpc(attachmentImageRpc);
  const [shown, setShown] = useState<string | null | undefined>(source.kind === "data" ? source.src : source.kind === "attachment" ? undefined : null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const aspect = natural ? natural.width / natural.height : null;
  const [viewed, setViewed] = useState<ViewedImage | null>(null);
  const viewer = useImageViewer();
  const self = useRef<View>(null);
  useEffect(() => {
    if (source.kind !== "attachment") return;
    let live = true;
    let p = cache.get(source.src);
    if (!p) {
      p = read({ src: source.src }).then(r => `data:${r.mimeType};base64,${r.data}`, () => null);
      remember(source.src, p);
    }
    void p.then(u => { if (live) setShown(u); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.kind, source.src]);
  const label = chipLabel(alt);
  if (shown === null) return <Text style={style}><ImageChip alt={alt} src={src} colors={colors} linkColor={linkColor} open={open} style={style} /></Text>;
  const c = colors;
  const width = aspect ? Math.round(Math.min(THUMB_MAX_W, Math.max(THUMB_MIN_W, THUMB_H * aspect))) : Math.round(THUMB_H * 4 / 3);
  const frame = { width, height: THUMB_H, borderRadius: 6, borderWidth: 1, borderColor: c ? withAlpha(c.border, 0.9) : neutral, backgroundColor: c ? withAlpha(c.foregroundMuted, 0.08) : neutral, overflow: "hidden" as const };
  // Still reading: the frame alone, at the thumbnail's size, so nothing below moves when it lands.
  if (shown === undefined) return <View accessibilityLabel={label === "Image" ? "An image, loading" : `An image, loading: ${label}`} style={[frame, { alignSelf: "flex-start" }]} />;
  const image: ViewedImage = { url: shown, label: label === "Image" ? "Image" : label, width: natural?.width ?? null, aspect: aspect ?? 4 / 3 };
  const show = () => { if (viewer) viewer(image, self.current); else setViewed(image); };
  return <>
    <Pressable ref={self} accessibilityRole="button" accessibilityLabel={label === "Image" ? "View image" : `View image: ${label}`} accessibilityHint="Shows the image larger"
      onPress={show} {...(Platform.OS === "web" ? { title: label === "Image" ? "View image" : label } as object : {})}
      style={state => ({ alignSelf: "flex-start", borderRadius: 6, opacity: state.pressed ? 0.85 : 1, ...(Platform.OS === "web" ? { cursor: "zoom-in" } : null),
        ...((state as { focused?: boolean }).focused && c ? { outlineStyle: "solid", outlineWidth: 2, outlineColor: c.accent } : null) } as object)}>
      {state => <View style={[frame, (state as { hovered?: boolean }).hovered && c ? { borderColor: c.foregroundMuted } : null]}>
        <Image source={{ uri: shown }} accessibilityIgnoresInvertColors resizeMode="cover" style={{ width: "100%", height: "100%" }}
          onError={() => setShown(null)}
          onLoad={e => { const s = (e?.nativeEvent as { source?: { width?: number; height?: number } } | undefined)?.source; if (s?.width && s?.height) setNatural({ width: s.width, height: s.height }); }} />
      </View>}
    </Pressable>
    {/* Its own Modal everywhere: a chat row sits inside panes whose layout traps a fixed-position layer (2026-11-29 render:
        the inline viewer drew inside the Chat card, clipped). A notes dialog's viewer (the context) stays its own. */}
    {viewed && <ImageViewer image={viewed} inline={false} onClose={() => { setViewed(null); refocus(self.current); }} />}
  </>;
}
