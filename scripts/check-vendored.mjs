// Vendored files stay byte-for-byte the kit's (paseo-plugin-kit is not on npm, and .npmrc allows no git
// dependencies, so the kit is never installed here). Each file starts with a header naming the kit commit; the rest
// must hash to what that commit holds. To update: copy the kit's file below a new header and record its new hash.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const VENDORED = [
  { path: "client/popover-canvas/index.ts", kit: "popover-canvas/index.ts", commit: "503a0a74", headerLines: 2,
    sha256: "2280febcbf132453ad940c20c9a3ef3513bbb9e5045cda8adce849d17131be89" },
];

export function check(root = new URL("..", import.meta.url)) {
  const problems = [];
  for (const v of VENDORED) {
    const lines = readFileSync(new URL(v.path, root), "utf8").split("\n");
    const header = lines.slice(0, v.headerLines).join("\n");
    if (!header.includes(`paseo-plugin-kit commit ${v.commit} (${v.kit})`)) problems.push(`${v.path}: header doesn't name kit commit ${v.commit}`);
    const hash = createHash("sha256").update(lines.slice(v.headerLines).join("\n")).digest("hex");
    if (hash !== v.sha256) problems.push(`${v.path}: edited (sha256 ${hash}, kit ${v.commit} is ${v.sha256})`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = check();
  for (const p of problems) console.error(p);
  if (problems.length) process.exit(1);
  console.log(`vendored files ok (${VENDORED.length})`);
}
