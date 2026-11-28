import { createHash } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

/**
 * The scale seed's outside runs (docs/outside-runs.md): every other workspace gets a git checkout and a Progress 1.17
 * run file of a busy run (12 tickets, an open question, a blocked ticket, activity and deliverables), at the place
 * Progress keeps it under the harness HOME. Fictional data only. The worker must read them inside the same budgets
 * (one stat per workspace a tick, a read only when a file moves).
 */
export async function seedProgressRuns(home, dirs) {
  const at = k => new Date(Date.now() - k * 60_000).toISOString();
  let seeded = 0;
  for (const [i, dir] of dirs.entries()) {
    if (i % 2) continue;
    await mkdir(join(dir, ".git"), { recursive: true });
    const real = await realpath(dir);
    const folder = join(home, ".local", "state", "paseo-progress", `${basename(real)}-${createHash("sha1").update(real).digest("hex").slice(0, 8)}`);
    await mkdir(folder, { recursive: true });
    const line = (k, type, fields) => JSON.stringify({ v: 1, ts: at(k), by: "synthetic-agent", type, ...fields });
    const lines = [line(300, "run.start", { title: `Synthetic run ${i}` })];
    for (let t = 1; t <= 12; t++) lines.push(line(290 - t, "ticket.add", { id: `T${String(t).padStart(2, "0")}`, title: `Ticket ${String(t).padStart(2, "0")}: synthetic step ${t} of the coupon flow`, estimateMin: 30, status: t < 5 ? "done" : t === 5 ? "working" : "todo" }));
    lines.push(line(200, "ticket.update", { id: "T06", status: "blocked", note: "The sandbox gateway rejects every test card" }));
    for (let a = 0; a < 40; a++) lines.push(line(190 - a, "activity.add", { id: `A${a}`, text: `Synthetic activity ${a}: ran the coupon tests and updated the fixtures` }));
    lines.push(line(120, "deliverable.add", { id: "D01", title: "Coupon report", path: "docs/coupons.md", kind: "report" }));
    lines.push(line(60, "question.ask", { id: "Q1", title: "Coupon stacking", question: "Can two coupons stack on one order?", options: [{ letter: "A", label: "No" }, { letter: "B", label: "Yes" }], recommend: "A", mode: "work-around" }));
    await writeFile(join(folder, "progress.jsonl"), lines.join("\n") + "\n");
    seeded++;
  }
  return seeded;
}
