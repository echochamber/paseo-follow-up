import { useEffect, useSyncExternalStore } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { avatarsRpc } from "../shared/contracts";
import { AvatarLoader, avatarKey } from "../shared/avatars";

/**
 * Faces (invariant 393, `every-person-draws-one-face`): the one loader every `Disc` asks for its person's forge
 * picture, through `follow.avatars` in batches (shared/avatars.ts). Until a picture arrives, and whenever there is
 * none or it fails to draw, the disc keeps its initials.
 */
type Read = (input: { keys: string[] }) => Promise<{ avatars: Record<string, string | null> }>;
let read: Read | null = null;
export const faces = new AvatarLoader(keys => read ? read({ keys }).then(r => r.avatars) : Promise.reject(new Error("Not mounted yet.")));

/** The picture for a login on a repository's forge, or null (draw the initials). */
export function useAvatar(repo: string | null | undefined, login: string | null | undefined): { src: string | null; broken: () => void } {
  const call = useRpc(avatarsRpc);
  useEffect(() => { read = call; }, [call]);
  read ??= call;
  const key = avatarKey(repo, login);
  const src = useSyncExternalStore(l => faces.subscribe(l), () => faces.get(key), () => null);
  return { src, broken: () => { if (key) faces.broken(key); } };
}
