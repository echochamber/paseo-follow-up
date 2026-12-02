import type { Obligation, Pr, Snapshot } from "../shared/model";
import { checksState } from "../shared/pr-status";
import { deployed } from "../shared/follow-up";

export function recordSnapshot(pr: Pr, snapshot: Snapshot, now: number, obligations: readonly Obligation[] = []): void {
  const before = pr.snapshot;
  // Poll timestamps alone are not progress. A new head or a change in the observed check run moves the wait's clock.
  if (obligations.length && before?.complete && snapshot.complete &&
      (snapshot.head !== before.head || checksState(snapshot) !== checksState(before) ||
       (snapshot.checksRunning ?? snapshot.checksPending) !== (before.checksRunning ?? before.checksPending) ||
       (snapshot.checksSeen ?? 0) > (before.checksSeen ?? 0))) {
    for (const obligation of obligations) {
      const wait = obligation.waitingOn;
      if (obligation.status === "waiting" && wait?.kind === "ci" && obligation.afterPrs.includes(pr.key) && now > Date.parse(wait.since))
        wait.since = new Date(now).toISOString();
    }
  }
  pr.snapshot = snapshot;
  if (snapshot.state !== "MERGED" || !snapshot.mergeCommit || pr.deploymentAnchor?.mergeCommit !== snapshot.mergeCommit || ["pending", "partial"].includes(snapshot.deployment?.state ?? "")) delete pr.deploymentAnchor;
  if (!pr.deploymentAnchor && snapshot.mergeCommit && deployed(pr, now)) pr.deploymentAnchor = { mergeCommit: snapshot.mergeCommit, at: snapshot.deployment!.observedAt };
}
