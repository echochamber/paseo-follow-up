// Outside runs (docs/outside-runs.md): the readers behind the one host switch, Settings → Agents → "Show Progress runs"
// (agents.json `enable_outside_runs`, agents: set_agent_settings outside_runs.progress). Nothing else in Follow-up reads
// another plugin's files. Read-only (an-outside-run-is-read-only); an unknown format turns a reader off and says so
// (an-outside-run-turns-off-when-unknown).
import { homedir } from "node:os";
import { fitOutsideRun, type OutsideRun } from "../../shared/outside-run";
import { ProgressReader } from "./progress";

/** What Settings → Agents shows about the reader: the switch, whether a Progress file was seen, why it stopped. */
export type OutsideRunsStatus = { enabled: boolean; seen: boolean; unknownFormat: string | null; answersUnknown: boolean; ownerQuestionMode: "stop" | "work-around" | "keep-building" };

type Holder = { id: string };
export class OutsideRuns {
  /** The switch (absent in agents.json means on: unknown is not off). */
  enabled = true;
  /** A Progress file was seen on this host (Settings shows the row only then). */
  seen = false;
  /** Why Progress's run file reads as a format this reader doesn't know; the reader stays off for the host until restart. */
  unknownFormat: string | null = null;
  /** answers.json has a shape this reader doesn't know: only "Answered in Progress" and its re-check are off. */
  answersUnknown = false;
  readonly progress: ProgressReader;
  /** The run file each workspace's run was read from, for the hook (scopes.json) and the stat a turn compares. */
  private files = new Map<string, string>();
  private composed = new Map<string, { base: object; answers: unknown; run: OutsideRun }>();
  /**
   * Called when a workspace's run file path appears, moves or goes. scopes.json carries it (Entry.runFile) but it isn't
   * store state, so the store's own change never rewrites scopes.json for it (index.server.ts wires the rewrite).
   */
  onFileChanged: (() => void) | null = null;
  private setFile(id: string, file: string | null): void {
    if ((this.files.get(id) ?? null) === file) return;
    if (file) this.files.set(id, file); else this.files.delete(id);
    this.onFileChanged?.();
  }
  constructor(home = homedir()) { this.progress = new ProgressReader(home); }

  /**
   * The workspace's outside run, or null (none, the switch off, the format unknown). One stat per call and a read only
   * when the file moved; the same object back while nothing changed, so a caller can skip by identity.
   */
  async read(w: Holder, cwds: readonly string[]): Promise<OutsideRun | null> {
    if (!this.enabled || this.unknownFormat) { this.setFile(w.id, null); return null; }
    const found = await this.progress.read(w.id, cwds);
    if (!found || "missing" in found) {
      this.setFile(w.id, found ? found.missing : null);
      this.composed.delete(w.id); return null;
    }
    this.seen = true;
    this.setFile(w.id, found.file);
    if ("unknown" in found) { this.unknownFormat = found.unknown; console.warn(`[follow-up] Progress's run file has a format Follow-up doesn't know (${found.unknown}); stopped showing Progress runs.`); return null; }
    if (!found.run) { this.composed.delete(w.id); return null; }
    const answers = found.run.asks.length ? await this.progress.answers() : [];
    this.answersUnknown = answers === "unknown";
    const hit = this.composed.get(w.id);
    if (hit && hit.base === found.run && hit.answers === answers) return hit.run;
    const there = (askedAt: string, id: string) => answers === "unknown" ? null : answers.find(a => a.workspaceId === w.id && a.questionId === id && a.askedAt === askedAt) ?? null;
    const run: OutsideRun = fitOutsideRun({
      plugin: "Progress", ...found.run,
      asks: found.run.asks.map(a => { const t = there(a.askedAt, a.id); return { ...a, answeredThere: t ? { state: t.state } : null }; }),
    });
    this.composed.set(w.id, { base: found.run, answers, run });
    return run;
  }
  /** The workspace's run file, or where it would be before a run starts; null while the switch is off or unknown. */
  file(workspaceId: string): string | null { return this.files.get(workspaceId) ?? null; }
  /** Drops what it holds for workspaces no longer tracked. */
  keep(workspaceIds: ReadonlySet<string>): void {
    for (const id of [...this.files.keys()]) if (!workspaceIds.has(id)) { this.files.delete(id); this.composed.delete(id); }
    this.progress.keep(new Set(this.files.values()));
  }
  async status(): Promise<OutsideRunsStatus> {
    return { enabled: this.enabled, seen: this.seen, unknownFormat: this.unknownFormat, answersUnknown: this.answersUnknown, ownerQuestionMode: await this.progress.questionMode() };
  }
}
