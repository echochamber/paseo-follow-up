import { appendFile, readFile, writeFile } from "node:fs/promises";
import type { z } from "zod";
import type { clientDropSchema } from "../shared/contracts";

/**
 * The parts of the workspace view a client's boundary left out (one-row-never-blanks-the-view, invariant 266):
 * `client-drops.jsonl` in plugin-data, newest last, at most DROPS_KEPT lines. A phone's console never reaches the
 * host, so this is where a failure on a phone is read. Each line holds code-side facts only (the part, its section,
 * the error and its first stack lines, the plugin version, the platform), never text the developer or an agent wrote.
 */
export const DROPS_KEPT = 200;
export type ClientDrop = z.infer<typeof clientDropSchema>;

export async function recordDrop(file: string, drop: ClientDrop, version: string | null, now = Date.now()): Promise<void> {
  const line = JSON.stringify({ at: new Date(now).toISOString(), version, ...drop });
  await appendFile(file, `${line}\n`, { mode: 0o600 });
  const lines = (await readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean);
  if (lines.length > DROPS_KEPT) await writeFile(file, `${lines.slice(-DROPS_KEPT).join("\n")}\n`, { mode: 0o600 });
}
