import { useContext, useEffect, useRef, useState } from "react";
import { Image, Platform, View, type StyleProp, type TextStyle } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "./text";
import { inkOn, isLight, withAlpha, type Colors } from "./theme";
import { ImageCommentsContext, ImageViewer, refocus, useImageViewer, type ViewedImage } from "./image-viewer";
import { coverRect } from "../shared/image-fit";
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
  return a.length > 40 ? `${a.slice(0, 39)}…` : a;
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

/** Why an inert chip shows no picture, on hover (web) and for screen readers. */
export function chipReason(source: ImageSource): string {
  return source.kind === "attachment" ? "This image is no longer on this machine." : "Can't show this image here.";
}

/**
 * The quiet chip: inline, in the text's own size, an image glyph before its words. A remote image's chip is a link that
 * opens it in the browser (a link glyph after its words, the link colour, no fill); any other chip is inert and muted,
 * and says why on hover.
 */
export function ImageChip({ alt, src, colors: c, linkColor, open, style }: { alt: string; src: string; colors?: Colors; linkColor?: string; open?: (url: string) => void; style?: StyleProp<TextStyle> }) {
  const label = chipLabel(alt);
  const source = imageSource(src);
  const remote = source.kind === "remote" && !!open;
  const ink = remote ? (linkColor ?? c?.foreground) : c?.foregroundMuted;
  const glyph = (name: string) => <Icon name={name} size={12} color={ink ?? "#888888"} />;
  // Light themes: an 8% tint keeps the muted words at AA (a 14% one measured 4.0:1); dark keeps 14%.
  const fill = remote ? null : { backgroundColor: c ? withAlpha(c.foregroundMuted, isLight(c) ? 0.08 : 0.14) : neutral, borderRadius: 4, ...(Platform.OS === "web" ? { paddingHorizontal: 5 } : null) };
  const look: StyleProp<TextStyle> = [style, fill, ink ? { color: ink } : null];
  if (remote) {
    return <Text accessibilityRole="link" accessibilityLabel={`Open image: ${label}`} accessibilityHint="Opens in your browser"
      {...(Platform.OS === "web" ? { href: source.src, hrefAttrs: { target: "_blank", rel: "noopener noreferrer" }, title: "Open the image in your browser" } : {})}
      onPress={(e: { preventDefault?: () => void; stopPropagation?: () => void }) => { e?.preventDefault?.(); e?.stopPropagation?.(); open!(source.src); }}
      style={look}>{glyph("Image")}{` ${label} `}{glyph("ExternalLink")}</Text>;
  }
  const reason = chipReason(source);
  return <Text accessibilityLabel={`${label === "Image" ? "Image" : `Image: ${label}`}. ${reason}`} {...(Platform.OS === "web" ? { title: reason } : {})} style={look}>{glyph("Image")}{` ${label}`}</Text>;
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
  // A PR description's image (the pane, invariant 386): its comments' boxes drawn on it, and it opens to draw.
  const comments = useContext(ImageCommentsContext)?.(src) ?? null;
  const self = useRef<View>(null);
  // The source can change under the same thumbnail (the PR pane draws a description's link, then its loaded data URL):
  // what shows follows it, never the first source's outcome.
  useEffect(() => { if (source.kind === "data") setShown(source.src); else if (source.kind !== "attachment") setShown(null); }, [source.kind, source.src]);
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
  // On its own line a chip gets the tap height a phone needs (44 pt, DESIGN.md: chips get hit slop); inline it can't.
  if (shown === null) return <View style={{ alignSelf: "flex-start", minHeight: 24, justifyContent: "center" }} hitSlop={{ top: 10, bottom: 10 }}><Text style={style}><ImageChip alt={alt} src={src} colors={colors} linkColor={linkColor} open={open} style={style} /></Text></View>;
  const c = colors;
  const width = aspect ? Math.round(Math.min(THUMB_MAX_W, Math.max(THUMB_MIN_W, THUMB_H * aspect))) : Math.round(THUMB_H * 4 / 3);
  const frame = { width, height: THUMB_H, borderRadius: 6, borderWidth: 1, borderColor: c ? withAlpha(c.border, 0.9) : neutral, backgroundColor: c ? withAlpha(c.foregroundMuted, 0.08) : neutral, overflow: "hidden" as const };
  // Still reading: the frame alone, at the thumbnail's size, so nothing below moves when it lands.
  if (shown === undefined) return <View accessibilityLabel={label === "Image" ? "An image, loading" : `An image, loading: ${label}`} style={[frame, { alignSelf: "flex-start" }]} />;
  const image: ViewedImage = { url: shown, label: label === "Image" ? "Image" : label, width: natural?.width ?? null, aspect: aspect ?? 4 / 3 };
  const show = () => { if (comments) comments.open(image, self.current); else if (viewer) viewer(image, self.current); else setViewed(image); };
  return <>
    <Pressable ref={self} accessibilityRole="button" accessibilityLabel={label === "Image" ? "View image" : `View image: ${label}`} accessibilityHint="Shows the image larger"
      onPress={show} {...(Platform.OS === "web" ? { title: label === "Image" ? "View image" : label } as object : {})}
      style={state => ({ alignSelf: "flex-start", borderRadius: 6, opacity: state.pressed ? 0.85 : 1, ...(Platform.OS === "web" ? { cursor: "zoom-in" } : null),
        ...((state as { focused?: boolean }).focused && c ? { outlineStyle: "solid", outlineWidth: 2, outlineColor: c.accent } : null) } as object)}>
      {state => <View style={[frame, (state as { hovered?: boolean }).hovered && c ? { borderColor: c.foregroundMuted } : null]}>
        <Image source={{ uri: shown }} accessibilityIgnoresInvertColors resizeMode="cover" style={{ width: "100%", height: "100%" }}
          onError={() => setShown(null)}
          onLoad={e => { const s = (e?.nativeEvent as { source?: { width?: number; height?: number } } | undefined)?.source; if (s?.width && s?.height) setNatural({ width: s.width, height: s.height }); }} />
        {comments?.boxes.map(b => { const r = coverRect(b.box, { width, height: THUMB_H }, aspect ?? 4 / 3);
          return r.width > 0 && r.height > 0 ? <View key={b.id} pointerEvents="none" style={{ position: "absolute", left: r.left, top: r.top, width: r.width, height: r.height, borderWidth: 2, borderColor: comments.color, borderRadius: 2 }}>
            <View style={{ position: "absolute", left: 1, top: 1, minWidth: 14, height: 14, borderRadius: 7, paddingHorizontal: 3, backgroundColor: comments.color, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: inkOn(comments.color), fontSize: 9, lineHeight: 12, fontWeight: "700" }}>{String(b.n)}</Text>
            </View>
          </View> : null; })}
      </View>}
    </Pressable>
    {/* Its own Modal everywhere: a chat row sits inside panes whose layout traps a fixed-position layer (2026-11-29 render:
        the inline viewer drew inside the Chat card, clipped). A notes dialog's viewer (the context) stays its own. */}
    {viewed && <ImageViewer image={viewed} onClose={() => { setViewed(null); refocus(self.current); }} />}
  </>;
}
