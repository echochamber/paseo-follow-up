// The reply box under an agent's question: words, pasted images and the agent's / commands, sent through Paseo.
// Its own module so the cards, the peek and the Assistant's panel use it without importing Home (invariant 357).
import { useEffect, useRef, useState } from "react";
import { Platform, View, type TextInput } from "react-native";
import { AttachImageButton, ImageAttachmentsRow, ImageField, useImageAttachments } from "./image-attach";
import { imageTargetKey, type ImageTarget } from "../shared/images";
import { dropUnsent, keepUnsent, unsent } from "./unsent-images";
import { useDraftText } from "./draft-text";
import { clearDraft } from "./reply-draft";
import { useGrowHeight } from "./grow";
import { REPLY_LINES } from "../shared/grow";
import { Text } from "./text";
import { useToast } from "@getpaseo/plugin/client/ui";
import { errorText } from "../shared/errors";
import { IconButton, SubmitScope, text, type Theme } from "./kit";
import { SlashCommandList, useSlashCommands } from "./slash-commands";
import { Field } from "./field";

/** The reply box. Sending is the developer writing to the agent, which clears Needs you (binding rule). */
const REPLY_HINT = "Sending clears Needs you. Read & next moves on without a reply.";
export function ReplyBox({ theme, compact, agentName, onSend, placeholder = "Answer in your own words", hint = REPLY_HINT, focus = 0, onFocusChange, docked = true, target, draft }: { theme: Theme; compact: boolean; agentName: string;
  /** `images`: the pasted images (every-agent-field-takes-images), sent with the words through Paseo's own send. */
  onSend: (text: string, images?: { data: string; mimeType: string }[]) => Promise<void>; placeholder?: string; hint?: string | null; focus?: number; onFocusChange?: (focused: boolean) => void; docked?: boolean;
  /** Who reads it, so a recipient that can't take images says so before Send. */
  target: ImageTarget | null;
  /** An agent whose draft this box keeps (client/reply-draft.ts): its words shared with the agent's composer where
   * Paseo allows, its images kept here, both surviving a fold, leaving and a reload, cleared on Send. */
  draft?: string }) {
  const c = theme.colors;
  // A send under way keeps its words and images under the recipient's key until Paseo takes it (client/unsent-images.ts):
  // after a failure the box shows them again, even if it was closed and opened again, and Send sends them again.
  const keep = target ? `reply:${imageTargetKey(target)}` : undefined;
  const img = useImageAttachments({ target, keep, draft });
  const inputRef = useRef<TextInput | null>(null);
  // The composer the `/` list floats above (the-slash-list-floats).
  const composerRef = useRef<View | null>(null);
  // Focus when asked to (⌘K), never on a plain mount. The closing command palette hands focus back to where it was,
  // after us, so keep claiming it for a moment until it sticks.
  useEffect(() => {
    if (!focus) return;
    const timers = [0, 150, 400, 800, 1400].map(ms => setTimeout(() => {
      const doc = (globalThis as { document?: { activeElement?: unknown } }).document;
      const input = inputRef.current as unknown;
      if (!doc || doc.activeElement !== input) inputRef.current?.focus();
    }, ms));
    return () => timers.forEach(clearTimeout);
  }, [focus]);
  const toast = useToast();
  const [own, setOwn] = useState(() => (keep && unsent(keep)?.text) || "");
  const kept = useDraftText(draft ?? null);
  // A kept draft holds the words until Send lands, so a failed send keeps them there too.
  const value = draft ? kept.value : own;
  const setValue = draft ? kept.set : setOwn;
  const size = compact ? REPLY_LINES.phone : REPLY_LINES.desktop;
  const grow = useGrowHeight(value, { min: size.min, max: size.max, pad: compact ? 26 : 12, resizable: !compact, remember: "reply" });
  const [sending, setSending] = useState(false);
  // The `/` list of the agent's commands (client/slash-commands.tsx); it takes its keys on the field itself.
  const slash = useSlashCommands({ agentId: target?.kind === "agent" ? target.agentId : null, text: value, setText: setValue, inputRef });
  const send = async () => {
    const text = value.trim();
    if (!text || sending || img.blocked) return;
    setSending(true);
    const uploads = img.uploads();
    if (keep) keepUnsent(keep, uploads, value);
    const images = uploads?.map(i => ({ data: i.data, mimeType: i.mimeType }));
    try { await onSend(text, images); if (keep) dropUnsent(keep); setValue(""); img.clear(); if (draft) clearDraft(draft); toast.show("Sent", { variant: "success" }); }
    catch (e) { toast.error(`${errorText(e)}${images?.length ? ` Your ${images.length === 1 ? "image is" : "images are"} still attached.` : ""}`); } finally { setSending(false); }
  };
  // Phones: a 48-tall box (46 + hairline) with the placeholder on one centred line; it grows as you type.
  // In a dock (the detail pane), the dock draws the hairline; on its own it draws one. Phones keep the hint as the
  // input's accessibility hint instead of small print under it, where it collided with the gesture bar.
  // Enter follows Paseo's composer (SubmitScope `message`): on desktop web it sends unless Paseo's "Send with" is ⌘↵.
  return <SubmitScope message compact={compact} enabled={!!value.trim() && !sending && !img.blocked} onSubmit={() => void send()} style={{ padding: compact ? 12 : 14, gap: 6, ...(docked ? {} : { borderTopWidth: 1, borderTopColor: c.border }) }}>
    {/* The images sit inside the composer, above the words, so they read as part of the message Send sends. */}
    <ImageField model={img} theme={theme} compact={compact} row={false} attach="inline">
    {/* The `/` list floats over the chat above this box (the-slash-list-floats): drawn out of the flow, so the card
        or pane keeps its size while it's open; the box raises itself so the list paints over what sits above it. */}
    <View ref={composerRef} style={{ borderRadius: compact ? 12 : 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, zIndex: slash.open ? 40 : undefined }}>
    <SlashCommandList model={slash} theme={theme} compact={compact} anchor={composerRef} />
    {(!!img.images.length || !!img.refusal) && <View style={{ paddingHorizontal: 12, paddingTop: 10 }}><ImageAttachmentsRow model={img} theme={theme} compact={compact} /></View>}
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingLeft: 12, paddingRight: compact ? 1 : 6, paddingVertical: compact ? 0 : 6 }}>
      <Field ref={r => { inputRef.current = r; grow.ref.current = r; }} onContentSizeChange={grow.onContentSizeChange} onSelectionChange={slash.onSelectionChange} accessibilityLabel={`Reply to ${agentName}`} accessibilityHint={compact && hint ? hint : undefined} onFocus={() => onFocusChange?.(true)} onBlur={() => onFocusChange?.(false)} value={value} onChangeText={setValue} placeholder={placeholder} placeholderTextColor={c.foregroundMuted} multiline
        numberOfLines={compact ? 1 : undefined}
        style={{ flex: 1, height: grow.height, color: c.foreground, fontSize: 14, lineHeight: 20, paddingVertical: compact ? 13 : 6, textAlignVertical: "top", ...grow.resizeStyle, ...(Platform.OS === "web" ? { outlineStyle: "none" } as object : {}) }} />
      <AttachImageButton model={img} theme={theme} compact={compact} />
      <IconButton theme={theme} compact={compact} icon="ArrowUp" label="Send" disabled={!value.trim() || sending || !!img.blocked} spinning={sending} onPress={() => void send()} color={value.trim() && !img.blocked ? c.foreground : undefined} />
    </View>
    </View>
    </ImageField>
    {draft && kept.shared && img.images.length > 0 && <Text style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15 }}>{IMAGES_STAY_HERE}</Text>}
    {!!hint && !compact && <Text style={{ color: c.foregroundMuted, fontSize: 11, lineHeight: 15 }}>{hint}</Text>}
  </SubmitScope>;
}

/** Under a shared draft with images: the chat's own box can't show images a plugin keeps (Paseo's API takes text only). */
export const IMAGES_STAY_HERE = "Images stay in this box; the chat's box shows only the words.";
