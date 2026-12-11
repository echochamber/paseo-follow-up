import { z } from "zod";

/**
 * Pasted images (every-agent-field-takes-images, docs/client.md#pasted-images). Every field that sends words to an agent
 * takes images through one component (client/image-attach.tsx); they ride the field's message to the agent.
 *
 * Follow-up's own caps, far below Paseo's (MAX_PROVIDER_IMAGE_BYTES, 128 MB): 5 MB per image is Claude's API limit.
 */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES = 6;
export const MAX_MESSAGE_IMAGE_BYTES = 20 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type ImageType = typeof IMAGE_TYPES[number];
export const IMAGE_EXTENSIONS: Record<ImageType, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** Decoded size from base64 length (padding counted), without decoding. */
export function base64Bytes(data: string): number {
  const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(data.length * 3 / 4) - pad);
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** An image the client or a tool hands the server: its bytes as base64. Capped from the base64 length. */
export const imageUploadSchema = z.strictObject({
  name: z.string().trim().max(200).default("image"),
  mimeType: z.enum(IMAGE_TYPES),
  data: z.string().min(4).max(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4).regex(BASE64, "Not base64 image data."),
}).superRefine((v, ctx) => {
  const bytes = base64Bytes(v.data);
  if (bytes > MAX_IMAGE_BYTES) ctx.addIssue({ code: "custom", message: tooBig(v.name, bytes) });
});
export type ImageUpload = z.infer<typeof imageUploadSchema>;
/** One message's images: the count and total size capped. */
export const imageUploadsSchema = z.array(imageUploadSchema).max(MAX_IMAGES, `${MAX_IMAGES} images is the most one message takes.`).superRefine((list, ctx) => {
  const total = list.reduce((n, i) => n + base64Bytes(i.data), 0);
  if (total > MAX_MESSAGE_IMAGE_BYTES) ctx.addIssue({ code: "custom", message: `These images add up to ${mb(total)}; the most one message takes is ${mb(MAX_MESSAGE_IMAGE_BYTES)}.` });
});

/** A stored image (server/image-store.ts): what queue.json and dispatch.json keep, never the bytes. */
export const imageRefSchema = z.object({
  id: z.string().regex(/^[\w-]{8,80}$/),
  mimeType: z.enum(IMAGE_TYPES),
  bytes: z.number().int().min(0).max(MAX_IMAGE_BYTES),
  name: z.string().max(200),
});
export type ImageRef = z.infer<typeof imageRefSchema>;

/** "1 image", "2 images": the count a summary line shows. */
export const imagesWord = (n: number) => `${n} image${n === 1 ? "" : "s"}`;
export const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1).replace(/\.0$/, "")} MB`;
const tooBig = (name: string, bytes: number) => `${name && name !== "image" ? `${name} is` : "That image is"} ${mb(bytes)}; the most is ${mb(MAX_IMAGE_BYTES)}.`;
export const WRONG_TYPE = "Only PNG, JPEG, GIF and WebP images.";

/**
 * Whether `adding` may join `current` (refuse up front, invariant 8): the plain sentence for the first cap it passes,
 * or null. `adding` lists what the paste or drop carries; one refused item refuses the whole paste.
 */
export function imageRefusal(current: readonly { bytes: number }[], adding: readonly { bytes: number; mimeType: string; name?: string }[]): string | null {
  for (const a of adding) if (!(IMAGE_TYPES as readonly string[]).includes(a.mimeType)) return WRONG_TYPE;
  if (current.length + adding.length > MAX_IMAGES) return `${MAX_IMAGES} images is the most one message takes.`;
  for (const a of adding) if (a.bytes > MAX_IMAGE_BYTES) return tooBig(a.name ?? "image", a.bytes);
  const total = [...current, ...adding].reduce((n, i) => n + i.bytes, 0);
  if (total > MAX_MESSAGE_IMAGE_BYTES) return `These images add up to ${mb(total)}; the most one message takes is ${mb(MAX_MESSAGE_IMAGE_BYTES)}.`;
  return null;
}

/** The image type from a file's first bytes (magic numbers), never its name. Null: not one Follow-up takes. */
export function sniffImageType(head: Uint8Array): ImageType | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/**
 * An image's size in pixels from its header, without decoding it (PNG's IHDR, GIF's screen, JPEG's first SOF, WebP's
 * VP8/VP8L/VP8X): what a box drawn over it needs. Null when the header doesn't say.
 */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const type = sniffImageType(b.subarray(0, 16));
  const u16 = (i: number, le = false) => le ? b[i]! | b[i + 1]! << 8 : b[i]! << 8 | b[i + 1]!;
  const u24le = (i: number) => b[i]! | b[i + 1]! << 8 | b[i + 2]! << 16;
  const ok = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : null;
  if (type === "image/png" && b.length >= 24) return ok((b[16]! << 24 | b[17]! << 16 | b[18]! << 8 | b[19]!) >>> 0, (b[20]! << 24 | b[21]! << 16 | b[22]! << 8 | b[23]!) >>> 0);
  if (type === "image/gif" && b.length >= 10) return ok(u16(6, true), u16(8, true));
  if (type === "image/jpeg") {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1]!;
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      // SOF0-15, less DHT (c4), JPG (c8) and DAC (cc): the frame header carries height then width.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return ok(u16(i + 7), u16(i + 5));
      i += 2 + u16(i + 2);
    }
    return null;
  }
  if (type === "image/webp" && b.length >= 30) {
    const chunk = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (chunk === "VP8 ") return ok(u16(26, true) & 0x3fff, u16(28, true) & 0x3fff);
    if (chunk === "VP8L") { const bits = (b[21]! | b[22]! << 8 | b[23]! << 16 | b[24]! << 24) >>> 0; return ok((bits & 0x3fff) + 1, (bits >>> 14 & 0x3fff) + 1); }
    if (chunk === "VP8X") return ok(u24le(24) + 1, u24le(27) + 1);
  }
  return null;
}

/**
 * What can take an image (server/image-support.ts decides; follow.image-support asks). `reason` is the field's line:
 * "<Provider> can't take images; remove them to send."
 */
export const imageSupportSchema = z.object({ ok: z.boolean(), provider: z.string().nullable(), reason: z.string().nullable() });
export type ImageSupport = z.infer<typeof imageSupportSchema>;
export const imageTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("agent"), agentId: z.string().min(1).max(200) }),
  z.strictObject({ kind: z.literal("workspace"), workspaceId: z.string().min(1).max(200) }),
  z.strictObject({ kind: z.literal("overseer") }),
  /** New: the provider the chosen action or agent picker starts (claude, codex, or a plugin provider's id). */
  z.strictObject({ kind: z.literal("provider"), provider: z.string().min(1).max(200) }),
]);
export type ImageTarget = z.infer<typeof imageTargetSchema>;
export const imageTargetKey = (t: ImageTarget) => t.kind === "agent" ? `agent:${t.agentId}` : t.kind === "workspace" ? `workspace:${t.workspaceId}` : t.kind === "provider" ? `provider:${t.provider}` : "overseer";
export const cantTakeImages = (provider: string) => `${provider} can't take images; remove them to send.`;

/** The plan line an agent tool's dry run shows for its images: names and sizes. */
export const imagesPlanLine = (images: readonly { name: string; bytes: number }[]) => images.length ? `With ${images.length === 1 ? "an image" : `${images.length} images`}: ${images.map(i => `${i.name} (${mb(i.bytes)})`).join(", ")}.` : "";

/**
 * Images in agent text (docs/client.md#images-in-agent-text). Paseo writes an attached or tool-made image into a
 * message as `![Image](<path>)`, the path a content-hashed file in its private temp folder: `paseo-attachments/` or
 * `paseo-attachments-<random>/` (sometimes one folder deeper, `user-<uid>/`), the name `<64 hex>.<ext>`, as a file://
 * URI or a plain (POSIX or Windows) path. This is the one shape `follow.attachment-image` reads; nothing else on disk is
 * readable through it.
 */
const ATTACHMENT_PATH = /^(?:\/|[A-Za-z]:[\\/])(?:[^\\/\0]+[\\/])*?paseo-attachments(?:-[A-Za-z0-9_]{1,40})?[\\/](?:user-\d{1,10}[\\/])?[0-9a-f]{64}\.(?:png|jpe?g|gif|webp)$/;
export const NOT_AN_ATTACHMENT = "Only an image Paseo attached to a message can be shown.";

/** The local path a Paseo attachment image source stands for (a file:// URI decoded), or null for any other source. */
export function attachmentImagePath(src: string): string | null {
  if (typeof src !== "string" || src.length > 4096 || src.includes("\0")) return null;
  let path = src.trim();
  if (/^file:/i.test(path)) {
    const m = /^file:\/\/(\/[^?#]*)$/i.exec(path);
    if (!m) return null; // file://host/... (a network share) or a query: not Paseo's form
    try { path = decodeURIComponent(m[1]!); } catch { return null; }
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1); // file:///C:/Users/... is C:/Users/...
    if (path.includes("\0")) return null;
  }
  if (path.split(/[\\/]/).some(seg => seg === ".." || seg === ".")) return null;
  return ATTACHMENT_PATH.test(path) ? path : null;
}
