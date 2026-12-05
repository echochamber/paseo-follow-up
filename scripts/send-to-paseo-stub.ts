import { defineRpc } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * A stand-in for send-to-paseo in harness daemons (scripts/screenshots.mjs --only send-setup). Same plugin
 * id and the same `send-to-paseo.summary` RPC shape as the real plugin (its shared/contracts.ts), and nothing else: no
 * HTTP bridge, so it never touches the real bridge's port. Its answer comes from `$PASEO_HOME/send-to-paseo-stub.json`
 * ({ state, paired }), which the script rewrites to stage each state. Never shipped (package.json "files").
 */
const summary = defineRpc({
  name: "send-to-paseo.summary",
  input: z.object({ serverId: z.string().min(1).max(200) }),
  output: z.object({ state: z.enum(["starting", "running", "failed", "stopped"]), paired: z.boolean(), lastSendAt: z.string().nullable(), lastSendFailed: z.boolean() }),
});

export default function contribute(server: PluginServerContext) {
  server.handle(summary, async () => {
    const file = join(process.env.PASEO_HOME ?? "", "send-to-paseo-stub.json");
    const saved = await readFile(file, "utf8").then(t => JSON.parse(t) as { state?: "running" | "failed"; paired?: boolean }, () => ({} as { state?: "running" | "failed"; paired?: boolean }));
    return { state: saved.state ?? "running", paired: !!saved.paired, lastSendAt: null, lastSendFailed: false };
  });
  // Paseo requires a contribution to return its cleanup.
  return () => {};
}
