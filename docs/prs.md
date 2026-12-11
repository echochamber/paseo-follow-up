# PRs: workflow, actions, reviewers, deployments, Send to Paseo

## PR workflow: Graphite or plain GitHub

- **Detection** (`shared/pr-workflow.ts`, `server/pr-workflow.ts`, stored in `pr-workflow.json`). `auto` picks
  Graphite only where it's set up: a `gt` executable on PATH, a sign-in token from `graphiteAuthToken`
  (`server/graphite.ts`), and the repository's `.graphite_repo_config`. The shared token reader checks `<config>/graphite/user_config`,
  `<config>/graphite/auth`, then `~/.graphite_user_config`, skipping missing or invalid files. `<config>` is
  `$XDG_CONFIG_HOME` or `~/.config`; Graphite API requests use the same reader. Detection reads only files, never runs
  `gt`, and caches for 10 minutes.
- **What the setting holds.** Workflows (below), the rule, each repository's pick and its deploy check. The first
  start seeds `/fix-pr` into every workflow on the built-in steps when that command or skill exists.
- **Review comments** (`reviewComments`, a workflow's setting; **Fix with**, the
  review-fix command, follows it and hides when it is Off): **Fix and reply** (`reply`, the default and what every install did before) fixes,
  pushes, then answers and closes the threads it addressed; **Fix only** (`fix`) pushes the fix and leaves every GitHub
  comment and thread to people, so no repair title, hook or batch text asks for a reply (`FIX_ONLY_LINE`, invariant
  245); **Off** (`off`) sends no review-comment repairs, and the threads still show on the PR. One workspace's hook text
  covers every repository it touches: any Fix only repository keeps every reply out (`workspaceReviewComments`). With a
  custom command and Fix only, a team's command can open a PR against the feature branch instead.
- **RPCs and tools.** `follow.pr-workflow` and `follow.set-pr-workflow`; tools `pr_workflow` and `set_pr_workflow`.
- **Where the workflow is used.** `scopes.json` carries each agent's workflow, so the hook's and the tools'
  instructions match (`describeAction` in `server/mcp.mjs`). The engine words repairs per repository
  (`TaskWording` in `server/tasks.ts`).
- **UI:** Settings → Following → Shipping PRs (`client/shipping.tsx`). Tests: `tests/pr-workflow.test.ts`.
  End to end: `npm run test:github-mode`.

## Repositories, keys and links (GitHub and GitLab)

`shared/forge.ts` is the one place that knows what a repository and a PR key look like (invariant 334,
`one-forge-module`). A repository is GitHub's `owner/name` or a GitLab project `host/group/…/project` (the host comes
first, with a dot; any depth of subgroups). A PR key is `<repo>#<number>` on both, so `gitlab.acme.dev/platform/app#18`
is merge request !18. Callers parse with `parsePrKey`, `repoOfKey`, `numberOfKey`, `prRef` and `prOfUrl`, validate
with `repoSchema` (or `githubRepoSchema` for GitHub-only features: reviewers, PR stats, Graphite, the browser
companion, Compass trackers) and build links with `prUrl`/`repoUrl`. GitLab's API id for a project is its path,
URL-encoded once (`gitlabProjectId`).

A project's repository (`gitProjectRepo`, `server/daemon.ts`) comes from Paseo's remote key, else the checkout's
`origin`, through `repoOfRemote`. A github.com remote reads as before. Another host counts as a GitLab when it is
gitlab.com, the host in `GITLAB_HOST`, or one `glab auth status --hostname <host>` knows (`server/gitlab-hosts.ts`,
`gitlab-host-check-is-lazy`): asked once per host after the worker's first tick (a no is asked again after an hour),
never for github.com and never during the cold start; until then the project has no repository, as before.
`FOLLOW_UP_GLAB_BIN` points the check at another glab (tests use a fake).

### Reading GitLab merge requests

`Github.observe` is the one funnel every PR read goes through (the engine's ticks, Refresh, Done, PR actions). It hands
GitLab PRs to `server/gitlab.ts` (invariant 335, `gitlab-reads-load-on-demand`), which it imports with a dynamic
`import()` the first time one is observed, so a host with only GitHub PRs never loads it. GitHub's off state, budget,
Graphite and the deploy check don't apply to them; a workspace whose PRs are all on GitLab never says "GitHub off".

The reader runs `glab api --hostname <host> <path>` (an argument array, never a shell; auth is glab's own per host,
`glab auth login` or `GITLAB_TOKEN` with `GITLAB_HOST`; paths from `gitlabMrApi`/`gitlabProjectApi` in
`shared/forge.ts`; a host with a port goes in `GITLAB_HOST`, since glab refuses it in `--hostname`; glab's own update
check is off, `GLAB_CHECK_UPDATE=false`, and so is its usage telemetry, `GLAB_SEND_TELEMETRY=false` (otherwise every call
also POSTs an event to the host's `/usage_data/track_event`), and it runs outside any git directory; its own paging, since `--paginate`
prints each page as its own array) and fills the same Snapshot GitHub's reader does, with `prWorkflow: "gitlab"`:

| Snapshot | GitLab |
| --- | --- |
| `state`, `head`, `base`, `headBranch`, `draft` | `state` (opened and locked are OPEN), `sha`, `target_branch`, `source_branch`, `draft` |
| `trunk` | the project's `default_branch`, cached an hour |
| `conflict`, `mergeStateStatus` | `has_conflicts`; `detailed_merge_status` in GitHub's words (mergeable CLEAN, need_rebase BEHIND, conflict DIRTY, checking UNKNOWN, any other block BLOCKED) |
| `reviewDecision` | `/approvals`: APPROVED, REVIEW_REQUIRED while approvals are left, CHANGES_REQUESTED from `requested_changes` |
| `threads` | `/discussions` that are resolvable and not resolved, every page |
| `failedChecks`, `otherFailedChecks`, `checksPending`, `checksRunning`, `checksSeen`, `checksHead` | the head pipeline's jobs: every failed or canceled job counts, an `allow_failure` one as optional; manual and skipped jobs are nothing reported; a pipeline on another commit is nothing reported on the head yet |
| `mergeWhenReady` | `merge_when_pipeline_succeeds` / `auto_merge_enabled` |

It backs off like GitHub's reader (`dueForRead`, merged and closed MRs aren't read again). A due MR, hot or not,
costs the MR and its approvals (`gitlab-hot-reads-cost-two-calls`): two calls a tick when nothing else changed, not
five. Approvals are read every time because gitlab.com moves no MR field on an approval (checked live; nor on a
resolved thread). The head pipeline's jobs are read again only while the pipeline runs or when it moved
(`pipelinePrint`: head, id, status). Discussions are read again while the last read had an unresolved one (only then can
a resolve change anything), when what tells of a new one moved (`notesPrint`: user_notes_count, updated_at, head, merge
status, state, target), on Refresh (a fresh read), or when the last full read is `FULL_READ_MS` (10 min) old. So an
approval or a resolve shows at the next tick. A Refresh costs three calls an MR (the MR, approvals, discussions; a
finished pipeline's jobs and the project's default branch stand), and a Refresh within `REFRESH_REUSE_MS` (30 s) of an
MR's last read reuses that read (`gitlab-refresh-reuses-a-recent-read`), so pressing it again and again can't spend the
host's pace or get a write rate-limited. An action's own reads read, except during a rate-limit pause, when they keep
the last status with the pause's line like every read; that line is never an unread status, so it never blocks Merge
or When ready (`realPrError`, `gitlab-pause-keeps-the-limited-line`).
A failed read keeps what is known; a 404 says the merge request is
unavailable; no glab says so. A rate limit (HTTP 429, `gitlab-rate-limit-pauses-the-host`) pauses reads on that host,
like GitHub's out-of-budget: each MR keeps its last snapshot with a plain line, "GitLab is rate-limiting requests; status as of HH:MM UTC" (a
Refresh during the pause answers at once with it and makes no call; the line isn't a failed read, so it never makes an
MR hot or forces a full read afterwards), one never read
says when reads resume, and nothing on that host is read, even fresh, until the pause ends. glab 1.132.0 prints only `glab: HTTP 429` (no Retry-After), so the pause is one minute,
doubling while 429s repeat, up to 15; a successful read starts over. When GitLab's 429 carries RateLimit headers, glab
prints `rate limited by <name>, retry after Ns`, and the pause is at least that long.

GitLab has no budget to read, and self-hosted limits vary widely, so Follow-up paces each GitLab host itself
(`gitlab-reads-are-paced-per-host`, `Pace` in `shared/poll.ts`), in the same budgets map as GitHub's accounts (keyed
per forge host, `paceKey`). A host starts at `PACE_START` (60) calls a minute, spent a tick (15 s) at a time; calls
spent past a window come off the next. A 429 halves it (down to `PACE_MIN`) and starts the pause above; after
`PACE_QUIET_MS` (3 min) with no 429 in which the pace held a read back, it grows by a quarter (up to `PACE_MAX`). The
developer's Refresh, foreground reads (agent tools, actions) and writes never wait on it and go first; they still
count. Background reads go to hot MRs (never read, moving, busy or watched) before settled ones, longest unread first,
while the window has the MR's likely cost left; an MR held back keeps its last snapshot, so its age shows as GitHub's
does, and one never read says its first read is coming. There is no setting.

A host that sends GitLab's RateLimit headers paces background reads by its own numbers instead of that guess
(`gitlab-reads-follow-the-host-budget`, `ServerRate`, `paceRoom` in `shared/poll.ts`). gitlab.com's limit is per user
(`burst_traffic_per_user_free_plan`, 100 a minute) and shared with everything else on the account: agents' own glab
calls, a browser tab. Every Follow-up `glab api` read runs with `-i`, and `glabInclude` strips the status line and
headers before the JSON, keeping RateLimit-Limit, -Remaining and -Reset (Unix seconds) on the host's pace. Background
reads go while Remaining, less the calls they reserve, stays at or above `GITLAB_RESERVE` (20), and stop below it until
Reset, so the developer's own actions keep that much; after Reset they assume the full Limit until the next answer
says otherwise. Refresh, foreground reads and writes never wait on it. A host that sends none (self-managed may not)
keeps the fixed pace and its 429 halving, and a 429 still pauses any host. Under the reserve, an action (Merge, When
ready on or off, retarget, reviewers: prepare and confirm, and When ready's own pipeline check) reuses an MR read 30 s
old or newer (`REFRESH_REUSE_MS`) instead of reading it again, so the reserve goes to the write
(`gitlab-actions-spare-the-reserve`, `ObserveOptions.action`); the merge is pinned to the reviewed head either way.

`wait_for_checks` follows GitLab merge requests from these reads. The PR sheet links the
merge request on GitLab (never Graphite, `viaGraphite`). Tests use `tests/fixtures/fake-glab.mjs` with
`tests/fixtures/glab/` (`tests/gitlab.test.ts`). The fake answers per method too (`"<host> <METHOD> <path>"`),
logs each JSON body (`--input`) and upload (`--form`), answers raw bytes (`{"$file": path}`) and counts new ids
(`{"$next": "id"}`), which `tests/pr-review-gitlab.test.ts` uses for draft notes, uploads and approvals.

### Acting on GitLab merge requests

Every surface writes a GitLab merge request as `!49` (on GitLab `#49` is an issue) and a GitHub PR as `#49`: the
reference comes from shared/forge.ts (`refOf`, `prRef`, `fullRefOf`; invariant 346, `forge-refs`), never a
hand-built `#${…}`. Counts say "MR" when every change counted is on GitLab ("Merge 2 MRs", "0 of 2 MRs merged",
`changeNoun(...).short`), else "PR"; a bare `!49` in text links a tracked merge request.

Invariant 336 (`gitlab-writes-go-through-glab`). A GitLab merge request ships the way GitHub mode does: the forge
merges it, with no Graphite between (`forgeMerges` in `shared/pr-actions.ts`, true for `prWorkflow` github and
gitlab; `forgeName` says which in every sentence). So merge readiness is GitLab's own verdict through the same
`mergeBlockers` (a blocked `detailed_merge_status` with nothing else named reads "A GitLab merge check"), and Needs
you offers Merge on an approved, mergeable MR. Every write goes through `Github`'s write funnel, which hands a GitLab
key to the GitLab module (`gitlabWriter`, the same on-demand `import()` as the reader), so `server/pr-actions.ts`
never imports GitLab code and GitHub's off state never gates a GitLab action (`needGithub`, `githubFirst` take the
repository):

| Action | glab (an argument array, `--repo <project URL> --yes`) |
| --- | --- |
| Merge | `glab api --method PUT …/merge_requests/<iid>/merge -f sha=<head>` (`-F squash=true` when chosen), bottom to top like GitHub mode |
| When ready on | the same call with `-F auto_merge=true -F merge_when_pipeline_succeeds=true` (the older key for self-managed GitLab before `auto_merge`): merge when the pipeline succeeds. Never `glab mr merge --auto-merge`: glab 1.132.0 asks for auto-merge only while the deprecated `pipeline` field runs, which gitlab.com leaves null, so it merged at once. GitLab itself merges at once when no pipeline runs, so When ready is refused up front without a pipeline running on the MR's head; one on an older commit counts as none (`GITLAB_NO_PIPELINE`, `gitlabPipelineOnHead`, `gitlab-when-ready-needs-the-head-pipeline`; `Gitlab.autoMerge` reads the MR fresh before the call). Should GitLab merge it at once anyway, that counts as a merge ("Merged !N.") and a stack's next MR still gets When ready (`gitlab-merged-at-once-is-a-merge`) |
| When ready off | `glab api --method POST projects/<id>/merge_requests/<iid>/cancel_merge_when_pipeline_succeeds` |
| Retarget a stacked MR | `glab mr update <iid> --target-branch <trunk>` after its parent merges, when GitLab didn't |
| Add reviewers | `glab mr update <iid> --reviewer +<username>` (usernames only; GitLab has no team reviewers) |
| Approve | `glab api --method POST …/merge_requests/<iid>/approve -f sha=<head>` (invariant 409): a push since is GitLab's 409, "New commits on it since you looked, so nothing was approved. Look again first." (`GITLAB_PUSHED_SINCE`) |
| Undo Approve | `glab api --method POST …/merge_requests/<iid>/unapprove` (`pr_batch unapprove`, GitLab only) |
| Submit a review | one `POST …/draft_notes` per comment, then `POST …/draft_notes/bulk_publish` (invariant 410; see [GitLab reviews](#reviews-on-a-gitlab-merge-request)) |

The merge method is the repository's saved one: squash sends `squash=true`; merge, rebase or none saved sends nothing,
so the project's own merge method and squash setting apply. Auto-merge needs no repository switch (`autoMergeAllowed`). A refusal is
certain only with evidence (`gitlab-write-certain-only-with-evidence`): a 4xx from GitLab quotes it ("GitLab refused
it: …"), and when GitLab wasn't reached (glab missing, "no such host", "connection refused") it says so: "Couldn't
reach <host> (connection refused), so nothing was merged." Everything else is uncertain and the follow-up read
decides: every 5xx (500, 502, 503, 504), glab killed on the timeout, "context deadline exceeded", and a Go error after
the request went out (EOF, a GOAWAY, a broken pipe). A 429 (`glab: … (HTTP 429)`) on any write is certain too, since
GitLab refused before doing anything: "GitLab is rate-limiting requests right now; nothing was merged. Try again in a
minute." It also starts the host's read pause (`gitlab-rate-limit-pauses-the-host`), and a stack's child merge isn't
retried into the pause. The
reader fills `reviewers` (asked, approved, the author), so Add reviewers is confirmed from the MR and a team-review
repository's MR with nobody asked shows Add reviewers. Reviewer suggestions stay GitHub-only: the picker takes typed
GitLab usernames and says "Suggestions aren't on GitLab yet."

Agents in a GitLab workspace get PR-workflow mode `gitlab` (`AgentMode`, `PrWorkflowStore.agentMode`; agent-facing
only, never a Settings choice): `glab mr create --fill --yes`, `glab mr update --ready` / `--target-branch`, the merge
request's unresolved discussions through `glab api`, and a checks line and polling nudge in glab's words
(`checksLineFor`, `pollsGitlab`). `register_pr` takes the merge request's `url` in place of `repo` and `number`, and
submissions count `glab mr create`'s URL line as ownership evidence (`server/submissions.ts`). Still GitHub-only, each
said where its control would be: Graphite, merge queues and deploy checks (Settings → Shipping PRs' row: "aren't on
GitLab yet"), PR statistics ("PR statistics aren't on GitLab yet."), and reviewer suggestions. Guarded by `tests/gitlab-writes.test.ts`.

## Without GitHub (optional integration)

GitHub is optional (invariant 110, `works-without-github`). `GithubSetup` (`server/github-setup.ts`, one per worker:
`githubSetup()`) says whether it is on: a `gh` binary (`FOLLOW_UP_GH_BIN`, `/usr/bin/gh`, else PATH) that hands out a
token (`gh auth token`), or an explicit `GH_TOKEN`/`GITHUB_TOKEN`. It checks once on first use; while off it looks
again at most every `LOOK_MS` (30 s) with stat calls only, and checks again (one spawn) only when something that could
turn it on changed: a `gh` on PATH, gh's `hosts.yml` (written by `gh auth login`), a token variable. A token GitHub
later refuses (`invalidate`) checks once more. So nothing spawns, retries or logs while it's off, and installing gh and
signing in is picked up without a restart.

- **Reads.** `githubApi()` takes the setup: while off every call (`graphql`, `rest`, `restAs`, `accounts`, `send`)
  throws `GithubOffError` (`shared/github-setup.ts`) before any token lookup or request.
- **The poller.** `Github.observe` reads nothing while off; each PR keeps what was known, with `PR status needs
  GitHub. …` as its error, and the engine sets `Workspace.githubOff` (`missing` or `signed-out`) on a workspace with
  PRs. The Pull requests card says it in the budget line's slot (`githubOffLine`), `workspace_status` carries
  `githubOff`, and no repair is made from a status nobody read.
- **Actions and tools.** Merge, Merge when ready, Add reviewers, reviewer suggestions and `wait_for_checks` answer in
  one line (`githubOffText`: what needs GitHub, what's missing, how to turn it on) before waiting on the worker's start;
  writes also need the `gh` binary (`writeOff`). Remember on Add reviewers still saves.
- **Background.** PR stats' sync doesn't start, the ranker's review requests count as off (not failed), the brief's
  GitHub source says how to turn it on, and the Summary leaves out PR bodies quietly.
- **Setup.** The readiness check's GitHub row is `off` (optional) with Get the GitHub CLI and `gh auth login`.
- **On screen.** The panel header's line says "Not checking GitHub" and its Refresh ("Check GitHub again") checks
  once at once (`follow.refresh` runs `GithubSetup.check` first); Home's Sources line says GitHub isn't connected or is
  signed out.

Guarded by `tests/works-without-github.test.ts`, `tests/works-without-github-worker.test.ts` (the real worker with no
gh) and `npm run test:no-gh` (a real daemon, gh missing and signed out).

## Workflows

A **workflow** (`shared/workflows.ts`, `pr-workflow.json` version 2) is one named bundle of every shipping setting:
the shipping tool (`ship`: Auto, Graphite, GitHub), the merge method (`mergeMethod`; null is each repository's own
default on GitHub, and a method a repository doesn't allow falls back to it), Review (`review`, below), Review comments
and Fix with. Each repository uses exactly one workflow, with no per-field overrides: a repository that should differ
gets a workflow of its own (Duplicate, then edit). The deploy check stays per repository, since it names that
repository's services.

Which workflow a repository uses (`workflowFor`, with why: `repo`, `own`, `other`):

- **Picked for it** (`repos[x].workflow`): always wins.
- **Else the rule** (`rule.own`, `rule.other`): repositories whose owner is one of the developer's GitHub logins (every
  gh account, read from `gh auth status` through `githubApi().accounts()`, never waited on by a reply;
  `PrWorkflowStore.refreshLogins`) get `rule.own`, every other repository `rule.other`. A login is a user account, so
  an org's repository is never your own; a fork under your account is, while a PR from it into an org's repository
  belongs to that repository. A repository Follow-up hasn't seen yet follows the rule with no entry. Until the logins
  are read, every repository counts as other.

A fresh install has **Team review** and **Agent merges** (the same with No review), and the rule puts both kinds of
repository on Team review: opt-in, so nothing starts merging itself (`own-repos-are-opt-in`).

**The move from version 1** (`fromV1`, on read; the file is rewritten on the next change): the default becomes Team
review (and both rule slots), and each repository that set anything is grouped with every repository whose settings
come out the same into one workflow, named after what differs ("Graphite · Rebase"; 16 repositories set to No review
become one Agent merges). Every repository, and every new one, ships exactly as before
(`a-repository-keeps-its-settings-across-the-move`, `tests/workflows.test.ts` over a varied invented config).

**Changes** (`applyChange`, the one path for a Settings control and a confirmed `set_pr_workflow`): `define` (a copy of
`from` with changes), `edit` (rename or change a setting; every repository on it follows), `delete` (its repositories go
to `moveTo` or back to the rule; one the rule uses needs `moveTo`; the last one stays), `repo` + `workflow` (null: back
on the rule) and `rule`. The older per-repository fields still work (`setting`, `mergeMethod`, `review`,
`reviewComments`, `reviewFix` with `repo`; null is the rule's value): the repository moves to a workflow equal to its
own with that change, an existing one or a new one named after the difference, and back to the rule when that equals
the rule's. Setup's shipping step and the Needs-you "Let the agent merge" link use them. Without `repo`, `default`,
`reviewComments` and `reviewFix` edit the rule's workflow for other repositories.

**Settings** (Settings → Following → Shipping PRs, `client/shipping.tsx`): Workflows, one fold each (Ship with, Merge
method, Review, Review comments, Fix with; Rename, Duplicate, Delete, with Delete refused up front and the reason when
the rule uses it), New repositories (the rule's two pickers and whose accounts count), then Repositories, each a
workflow picker ("By the rule · Team review" first) with why and what it ships with. `pr_workflow` reads the same
(`workflows` with counts, `rule`, `logins`, rows with `workflow` and `workflowFrom`).

## Review mode

A workflow's Review is **Team review** or **No review**:

- **Team review:** Follow-up asks you to add reviewers and to merge.
- **No review:** The agent merges its own PRs once checks pass. Follow-up never asks for reviewers or a merge there,
  and a merge flags nobody.

`agentMerges(pr)` (`shared/pr-workflow.ts`) is the one rule: the PR's register_pr `agentMerges` answer wins
(false hands one merge back), else the review of the repository's workflow decides. It reads the process-wide review
rules (`setReviewRules`, from `configReviewRules`: the rule's two reviews, the logins, each picked repository's review
and workflow id); `reviewOf(repo)` returns the mode and why (`repo`, `own`, `other`). `reviewersMissing(pr)` builds on it: the panel's PR rows and the PR sheet show "No reviewers" only for
a PR someone will be asked to review. The worker fills it from `pr-workflow.json` first thing in `ready`, before the first tick, and on
every save. The client fills it from `follow.reviewer-settings` (`review`; an older worker sends only `noReview`), and from each `follow.inbox-list`
answer the PRs that hand their merge back (`handedBack`). The daemon withdraws an add-reviewers flag on its next tick;
the client doesn't wait: its inbox store hands every surface rows through `withoutWithdrawnAsks` and the brief cards
read the daemon's brief through `liveBrief` (`shared/brief.ts`, which `briefAsks` builds on, so the done-brief rule and this one compose in one place; both keyed by `agentMergesKey`), so the ask leaves the pill, the
inbox row, Home and the panel count the moment the repository flips, and comes back on Undo. The agent's instructions
follow the mode: `scopes.json` carries `workflow.noReview`, true only when every repository the workspace touches is
No review, and the hook and the tools say "merge your own PR once CI is
green" instead of "Merging and archiving remain the developer's actions."

Set it on the workflow, by picking a workflow for the repository, from the Needs-you reviewers or merge row ("Let the
agent merge in <repo>", with Undo: `useSetReviewMode`, `client/review-mode.tsx`), or with `set_pr_workflow` (a dry run
first, then `confirm`). Undo puts back the workflow the repository had picked, or the rule. Invariant
`a-no-review-repo-never-asks-for-review-or-merge`, `tests/review-mode.test.ts`, `tests/workflows.test.ts`.

## Who merges

`whoMerges(pr)` (`shared/pr-workflow.ts`) says who merges a PR, and only `developer` is ever asked:

- **maintainers:** the developer's GitHub permission in the PR's repository is below WRITE (READ or TRIAGE), so
  neither they nor their agent can merge it; a registry or upstream repository is the usual case. `Github.observe`
  reads `repository.viewerPermission` in the query it already makes (no extra request), in both workflows, and stores
  `snapshot.maintainersMerge`. Review mode and register_pr don't change it.
- **agent:** `agentMerges(pr)` ([review mode](#review-mode)).
- **developer:** everything else.

`developerMerges(pr)` gates every ask: Needs you's Merge and Add reviewers, the inbox's reviewers flag, held merges
and the "No reviewers" fragment. A merge by anyone but the developer is `quiet` (`prEndEvent`): it flags nobody, and
still wakes "until this PR merges" snoozes and merge-triggered tasks. When every open PR in a workspace waits on maintainers, its live line says so
(`maintainersWait`: "Waiting on <repo>'s maintainers"). The PR row reads "Waits on maintainers"; the PR
sheet shows `maintainersLine` ("Waits on <repo>'s maintainers. Your GitHub access there can't merge it.") instead of
Merge and the auto-merge switch, and a merge plan (`PrActions.prepare`, the agent's `merge` too) refuses with the same
line. `pr_workflow` reports `canMerge` per repository, from its newest fully read PR (null until one is read).
Invariant `a-pr-you-cant-merge-never-asks-you` (AGENTS.md 201), `tests/who-merges.test.ts`.

## Observing PRs

`server/github.ts` (`Github.observe`) reads tracked PRs with one aliased GraphQL query per repository per tick
(15 PRs per query): state, checks, review threads, merge state, the repository's merge settings, and each base
branch's ruleset checks (`Ref.rules`, ACTIVE rulesets only, the same set REST `rules/branches/<branch>` returns).
A partial response fails only the PRs its errors point at. REST `rules/branches` is a fallback for a branch whose
rules didn't come back whole, cached 10 minutes. `server/graphite.ts` adds Graphite's status, only in Graphite
repositories. GitHub repositories make no Graphite calls.

**No process per read.** Polling talks HTTPS in-process (`server/github-api.ts`, `httpApi`). Each owner's token is
resolved once, like the developer's gh wrapper: an explicit `GH_TOKEN`/`GITHUB_TOKEN`, else the account
`~/.config/gh/account-map` names for the owner (`gh auth token --user`, run on the real gh with a dead
`DBUS_SESSION_BUS_ADDRESS` so no keyring daemon leaks), and it's resolved again after a 401. Writes (merge, retarget,
reviewers) still run `gh`, with the token that repository's reads use (`tokenFor`). With no map line and several
accounts signed in, an owner is read as them in a fixed order, the login equal to the owner first, and the first
that can see it is kept for the owner; never gh's active account (invariant 394). `FOLLOW_UP_GITHUB_API` points the client at a fake for harness runs.

Every worker read shares that one client (`githubApi()`): PR polling, the deploy probe's ancestry compare
(`server/deployments.ts`), Summary's PR read (`server/about.ts`), reviewer suggestions (`server/reviewer-config.ts`)
and the Pull requests page's search, which the ranker's review requests share (`server/pr-inbox.ts`, `graphqlAs` once
per logged-in account, invariant 373; the account list comes from `gh auth status` once an hour). 2026-11-12: the rc.3 live check still saw ~50 `gh api …/compare/…`
spawns after a start or a deploy; `tests/worker-reads-github-in-process.test.ts` (invariant
`worker-reads-github-in-process`) runs every read path with its default wiring and fails if one spawns gh, and scans
`server/` for new gh spawns that aren't writes or token lookups. The setup flow's readiness check still runs
`gh api user` on demand: it checks gh itself. `FOLLOW_UP_DEPLOY_REGISTRY` points the deploy probe's registry reads
at a fake (`scripts/poll-cost.mjs --deploy-merged`).

**Change-first reads** (`server/github.ts`, `shared/poll.ts`; invariant `github-reads-scale-with-change`). A full
read costs about one GraphQL point per PR (15 PRs = 16 points), from the developer's 5000-point hourly budget that
every agent, gt and other plugins share. So a due PR that was read in full before is first *probed*: one query per
account for all its due PRs, across repositories, asking only scalars (`updatedAt`, head, state, base, draft,
mergeability, review decision, merge queue, auto-merge), unresolved thread ids and check counts by state
(`checkRunCountsByState`, `statusContextCountsByState`). That is about three requests per PR, so 100 PRs cost 3
points (measured with `rateLimit(dryRun:true)`). The full read runs only for PRs whose probe moved something it
decides on (`probeVerdict`): anything outside checks, a change in failures, checks starting or all finishing. Running
checks whose counts moved otherwise wait `RUNNING_FULL_MS` (5 min; a required check passing moves
`mergeStateStatus`, which reads at once). A probe that finds nothing new refreshes the observation's `observedAt`, so
the completion gate's freshness holds. Every open PR still gets a full read `SAFETY_READ_MS` (30 min) after its last,
for what a probe can't see (a reviewer request, branch protection, a stack parent). The developer's Refresh, opening a
panel and foreground reads (agent tools, PR actions, Done) always read in full, and a PR whose threads run past one
page, or a host without these fields, stays on full reads. A probe that fails falls back to full reads; one that hits
the limit stops that account's reads for the tick. 2026-11-19 live: 100 open PRs cost 4300-6400 points an hour re-read
in full, plus ~2000 per pushed 60-PR stack, and the budget ran out in five hours that day; the same mix in the
harness now costs ~370-550 an hour, and a pushed 60-PR stack ~320 (3400 before; `tests/github-change-first.test.ts`).
Following a workspace reads its own PRs fresh and the rest with the usual backoff (before, every tracked PR fresh).

**Backoff** (`shared/poll.ts`). Only PRs that are due go into a tick's probes and reads.
The engine ticks every 15 s. On a timer tick a PR is due when it's moving (every 30 s when only checks are running), its workspace is busy, the developer
refreshed or opened its workspace, or its interval passed: 60 s for settled open PRs (merged and closed are final, below;
deploy state is probed separately every tick). Otherwise its last observation stands in.
Moving means: not read yet, an error, an incomplete read, a check actually running (finishing checks don't bump a
PR's `updatedAt`; a required check that never reported isn't running), a merge queue, merge when ready on, unknown
mergeability, or a content change in the last 5 minutes. The developer's Refresh reads fresh. A turn end, an action or an agent tool nudges only its own workspace
(`engine.nudge`): that workspace's PRs, with the same backoff, and nudges within 2 s share one read (invariant
`a-turn-end-never-reads-other-workspaces-prs`; until 2026-11-12 each one re-read every tracked PR fresh). A settled open PR's change shows within 75 s, inside the completion gate's 120 s
freshness; the `poll-backoff-never-hides-a-moving-pr` invariant holds both. Opening a workspace's panel refreshes it.

**Waited-for PRs.** A PR an agent waits on with `wait_for_checks` is due once after its wait began, then at the
running-checks cadence even when it looks settled, inside the reserve; the agent hears from these reads, never from one
of its own ([wait-for-checks.md](wait-for-checks.md)).

**Long-running checks.** Checks still running 10 minutes after a PR's last change (or since Follow-up first saw it)
are read every 2 minutes instead of 30 s (invariant `long-running-checks-read-every-2-min`; 2026-11-12, 25 stacked
PRs with checks running for hours cost ~3000 GraphQL points an hour).

**Budget.** Each query asks for `rateLimit { cost remaining resetAt limit }`. PR statistics feed the same per-owner budget (`Github.noteRateLimit`, `Github.noteLimited`) and stop already under 40 % (invariant 67, [pr-stats.md](pr-stats.md)). Under 40 % of the limit (2000 of 5000),
settled PRs wait 5 minutes and only in repositories with something moving. Under 20 % (the reserve, 1000), Follow-up's
background reads stop until the reset, so agents, gt and other plugins keep the rest (2026-11-19 live: Follow-up read
the account down to 100 left and agents' `gh` calls failed first); the developer's Refresh and foreground reads (agent
tools) still read their own workspace. The workspace then carries `githubWait` (`{ until }`, from `Github.waitUntil`,
set by the engine's pass), its Pull requests card says "GitHub limit low · updates again at <time>" and that its
statuses may be behind (`githubWaitLine`, `shared/presentation.ts`; renders in `docs/evidence/github-wait/`, `scripts/screenshots.mjs --only panel --github-wait-review`), and `workspace_status` returns it as `githubWait`. Under 100, or when GitHub
answers with a rate limit (GraphQL's `RATE_LIMIT` or `RATE_LIMITED` error, or a 403/429 with `retry-after` or no
remaining budget), nothing is read until the reset (10 minutes when GitHub doesn't say) and the last observations
stand in instead of errors.
- **Per token.** The in-process client (`server/github-api.ts`) rests a token whose budget is spent: no request goes
  out on it until the reset, whichever owner asks (one account's token serves many owners). At most 4 requests are in
  flight per token. Every failed read is logged (`[follow-up] GitHub read failed: <repo> HTTP <status>: …`).
- **Never blanks a known PR.** Any failed read (a limit, a timeout, a 5xx) keeps each PR's last known status: the last
  observation, else the stored snapshot (after a restart nothing is in memory). Only a PR never read says why it has
  none (invariant `a-github-limit-never-blanks-a-known-pr`, `tests/github-rate-limit.test.ts`). 2026-11-12: the
  account's GraphQL budget ran out, GitHub answered `RATE_LIMIT`, and every PR on it showed Unknown.
- **Merged (and closed) is final.** A merged or closed PR with a known status isn't read again, not even on a cold start (closed joined merged on 2026-11-19: closed PRs were re-read every minute forever); only the
  developer's Refresh of its workspace reads it. A stored error doesn't change that: the skip reports no error, and
  parsing the state (load included) drops an error from a merged PR with a complete snapshot (`prSchema`), so an
  install heals without a Refresh. The developer's Refresh of a dormant workspace reads that workspace's PRs (only its PRs:
  no agent observation, repairs or sends); before 2.0.1-beta.2 it read nothing there.
- **A complete snapshot shows its own status.** Every surface reads a PR's status from its last complete snapshot
  (`statusKnown`, `shared/model.ts`); a failed read after it only turns the PR sheet's Checked line into "Last checked
  <age>" (`staleHint`, `shared/presentation.ts`). "Status unavailable" (Unknown in rows) means no complete read yet.
  2026-11-12, live 2.0.1-beta.1: 13 merged PRs kept an error from beta.0's limit failures and read Unknown for good
  (`tests/stale-pr-error.test.ts`). Gates that act on a PR (merge, reviewers, repairs) still want a fresh read.
Cost per tick is pinned by `tests/github-poll-cost.test.ts`; `scripts/poll-cost.mjs` measures it in a harness
(`--deploy-merged K` adds K merged PRs in the deployment repository, with a fake fleet and registry; `warmup` reports
the cold start's spawns and compares).

## PR actions (merge, merge when ready, reviewers)

`server/pr-actions.ts` (`PrActions`, with shared types in `shared/pr-actions.ts`):

- **Merge flow.** `follow.prepare-pr-action` builds a plan, re-checking the stack and blockers.
  `follow.confirm-pr-action` runs it (target or downstack), and `follow.check-pr-action` polls progress.
- **Add reviewers is one click** (`a-click-on-add-reviewers-asks`, `a-clicked-row-holds-its-place`). A Needs-you row
  "Add reviewers to #240: Ravi and Mina", Catch up's card and a brief's Add reviewers move ask exactly the people the
  row names at once (`follow.request-reviewers` with no `reviewers`: the saved list, minus the author), through
  `useReviewerButtons` (`client/reviewers-button.tsx`). `reviewersScope` (`shared/reviewers-click.ts`) reads the same
  list as the row's title; it is null only when nobody is set (or only the author), and only then the button opens the
  PR sheet's picker ("Add reviewers…"). Each PR keeps its own pending and outcome (no shared busy lock), so a run of
  clicks down the list all go out; the button reads "Requesting…", then "Requested" (`reviewersWords`), and a refusal
  keeps "Add reviewers" with why under it. A clicked row holds its place after the next read drops it
  (`keepInPlace`, `shared/keep-in-place.ts`), so the rows under it never move up under the cursor. Agents keep
  `add_reviewers`' dry run, then confirm.
- **Merging.** Graphite repositories merge through saved Graphite CLI auth. Elsewhere, `gh pr merge`, with GitHub
  auto-merge for "When ready".
- **One click** (`a-click-on-merge-merges`). Every Merge button (Needs you, the pill, Home, a brief, the PR card)
  goes through `useMergeButtons` (`client/merge-button.tsx`). `mergeScope` (`shared/merge-click.ts`) names what the
  click merges when the button draws: the PR and its unmerged downstack (`downstack`), "Merge #N", "Merge N PRs" or
  "Add #N to merge queue". `mergeClick` prepares, and confirms the plan at once only when `planBlockers` finds none:
  no plan or row blocker, the same PRs, the same heads the button showed. Otherwise nothing merges and the row says
  why. `mergeScope` is null only when `downstack` throws (a parent cycle, a PR outside the inventory); that button
  opens the PR sheet's confirm instead. Merge is offered only when every PR it would merge can merge, and once per stack: on the highest ready PR, whose
  button names the PRs under it (a lower PR's own merge stays in its PR sheet). An approved PR
  held by one under it isn't an ask (that PR is the agent's repair) but never goes quiet: `heldMerges`
  (`shared/attention.ts`) puts "#143 approved · waits on #142 (checks failed)" in the panel's Pull requests card and
  Home's detail pane (`HeldMerges`, `client/merge-button.tsx`), both numbers linked.
  After a click the button, the toast and Activity read one outcome (`mergeWords`, `shared/merge-click.ts`): Merged
  only when GitHub merged, Queued, or Merge requested (Graphite). A GitHub merge also marks its PRs merged in the
  store at once, so the header, rows and progress agree before the next PR read confirms it. The same write re-derives
  the queued message (`Engine.settleTasks`), so a repair for a PR that just merged leaves Tasks and Needs you too. On
  the client, the merge's fresh read reaches every live store before the toast (`readWorkspace`, `acceptWorkspace`,
  `client/live-copies.ts`), so Home and the pill drop the row with the panel; a store keeps the newer copy by updatedAt
  (`a-merge-outcome-reads-the-same-everywhere`, `tests/pr-workflow.test.ts`).
- **Agents** use `merge`, `enable_merge_when_ready` and `disable_merge_when_ready`, which plan and then confirm.
- **Interrupted sends.** A reload mid-send marks the action `uncertain`.

## The Pull requests page

Since 2.8 Follow-up has a page of its own for pull requests: screen `prs`, opened from its sidebar row ("Follow-up: Pull requests",
`enable_prs_sidebar_row`, switched in Settings → Chats & display → In the sidebar), Home's header icon, ⌘K "Follow-up: Pull requests" and agents'
`pr_inbox`. One switch turns it off (`prs`, Settings → Following → Pull requests; invariant 242): then the row, the icon
and the ⌘K item go, ⌘K offers "Follow-up: PR stats" again and the worker reads nothing for it. It says "merge requests"
where every repository is GitLab's (`changeNoun`, `shared/forge.ts`).

- **What it lists.** Every open PR the developer authored, reviewed, is assigned or is asked to review (themselves or a team), plus
  their PRs merged in the last 24 hours, read with one GitHub search per signed-in account (`server/pr-inbox.ts`,
  `graphqlAs`). Not only tracked workspaces' PRs: a colleague's PR waiting on the developer's review is here too.
- **GitLab merge requests** (invariant 347). The GitLab merge requests the developer is on are listed beside them:
  authored, asked to review, assigned, merged in the last day, and the open ones they approved, read from each GitLab
  host of a repository Follow-up follows with a few `glab api` list reads (`listMine`, `server/gitlab.ts`, loaded on the
  first list). With GitLab and no GitHub sign-in the page is still offered, as "Merge requests". A GitLab row has
  Merge, Auto-merge, Add reviewers and Approve with Undo (through glab, invariant 409); draft or ready aren't built for
  GitLab yet, so those buttons are absent (`FORGE_ACTIONS`). Its pane shows the description from the list with the
  review box (invariant 410) and its uploaded images (invariant 411), without Conversation or Files,
  and its row leaves the checks and review slots blank (no dash) and draws no threads or line counts, which GitLab's
  list doesn't give.
- **Sections** (`shared/pr-inbox.ts`, invariant 326): Needs your review, Returned to you, Ready to merge, No reviewers,
  Waiting on others, Waiting on the author, Drafts, Merging and recently merged (folded), then All and up to 6 custom
  sections (`set_pr_sections`). Each section keeps its sort, fold and hide per host (`pr-sections.json`). The sections
  column names each by its short name (`SECTION_NAV`), which wraps instead of being cut; a press shows only that section.
  Needs your review holds someone else's PR only while it asks the developer's review (`needsYourReview`, invariant
  399): asked, not a draft, not reviewed since its last push, and its review requirement not met. Once GitHub says
  approved (or, with no requirement, someone else approved and no change request is open) it moves to Waiting on the
  author with "Approved by Dana" and no Approve at rest; the sidebar's count, `pr_inbox` and the review requests read
  the same rule.
  A stack sits whole in its lowest open PR's section, and each stacked row says its own state then the PR below it
  (`stackedWord`): "Ready · after #2220" in green only when it is approved, else "Needs review · after #2220" or
  "Checks failed · after #2220". A narrow row (pane open, phone) leaves out muted words that repeat its section, but
  keeps one that names the PR below it (`narrowWord`), so a stacked row in Ready to merge still says it needs review.
- **Rows.** The title takes the free width and the page leaves out every column no row of a visible section fills
  (`pageColumns`: one template for the whole page, so each column sits at the same x in every section; a section with nothing in a column leaves it blank). The columns are Reviewers, Status, Changes and Updated, then the action; a stack's place (1/3) and the review threads ("2 open", `threadsShort`, counted as the pane's Conversation counts them; "3 resolved" once none is open) are sparse, so they ride on the row's meta line after its word, as on a phone. The second line names the author only on someone else's PR (`rowSubLine`: the developer's own PRs leave their name out, so the repository stays readable), and a narrow row (pane open, phone) keeps a short repository name before the number when the page mixes repositories ("web#318", `compactRef`). On a phone a title takes up to two lines. The Status column's three glyphs are checks, review and
  mergeable, each with its words (`statusGlyphs`) as its hover tip and in the row's accessibility label; the pane's
  Status block says the same words (`paneFacts`), less what the pane's head says and the checks its Checks block (or folded Checks line) says. A review decision is said once, with who (`reviewWords`: "Changes requested by Dana", "Approved by Dana and Rin", "Review required from Kai"; the developer is "you", never their own name: "Needs your review", "Approved by you", the same in `pr_inbox`'s status), never again as a merge "Blocked" or on the reviewers line, which lists only the rest (`reviewersBesideWords`): the pane's Reviewers block and folded line keep the decision's own reviewers by name with no state word (`reviewerStateWord`), and every other state in full ("Changes requested"). A dot marks a PR updated since the developer last opened it
  (`pr-seen.json`, `follow.pr-seen`).
- **Actions** (invariant 327): a row's primary (Approve, Merge, Add reviewers, Auto-merge, Ready for review; Open opens
  it on GitHub), shown at rest on every size the same way (Approve, Merge, Add reviewers and Send fix; the others on
  hover on desktop, and on a phone, which has no hover, from the pane and the row menu), the pane's buttons, the stack's Merge stack and the batch bar for selected rows all run
  `follow.pr-batch`, which `pr_batch` runs too. The batch bar says what each action skips, each reason once after its
  PRs ("Auto-merge skips #318, #2215 (not yours)", `refusedLine`). A tracked PR goes through its workspace's PR actions; any other through
  `PrActions.inboxAct`, pinned to the head the row showed.
- **Add reviewers in one click** (invariant 395, `add-reviewers-is-one-click-everywhere`; `shared/reviewer-preset.ts`).
  Every row on No reviewers yet knows whom its click asks and says where they came from in its word ("Rin Quill, asked
  on #3095"): the repository's saved list (Settings → Reviewers), else the default list, else the people last asked on
  that repository, from the developer's newest other PR on the page with reviewers or Follow-up's own record of a
  request (`lastAskedFromHistory` over the workspaces' PR actions, plus the page's own requests), whichever is newer,
  at most `RECENT_MAX`, never the author or the developer. The worker's read carries the lists it asks from
  (`PrInboxView.reviewers`, `lastAsked`), so the page, `pr_inbox` (`addReviewers`: whom and why) and the batch read one
  answer (`reviewerPreset`). With nobody to suggest the button reads Pick reviewers… and opens the picker; the pane
  keeps Pick others… beside Add reviewers. Bulk: the batch bar offers Add reviewers N for the selected rows that name
  someone, and the No reviewers yet card's header Add reviewers to all N (`sectionAsks`); each PR asks its own people
  (`batchPlan` runs carry `reviewers`), a PR with nobody is refused ("nobody to suggest: pick reviewers"), and one
  Undo toast takes each back. Not used: GitHub's suggested reviewers (in the list read they timed the search out; per
  PR about a second each and often empty) and CODEOWNERS (GitHub already asks code owners itself). 2026-12-10, the
  developer: "for PRs with no reviewers assigned, make sure I can add (and bulk add) reviewers in one click"; the
  row's click sent no names and failed on every repository without a saved list ("No reviewers set").
  **Home asks the same people.** The worker keeps one record of who was last asked per repository (`lastAsked`,
  `mergeAsked` in `shared/reviewers.ts`): its recorded requests on every state change, the page's own PRs with people
  on them (`ownAsked`) and every submitted request (`noteAsked`). `askedFor` reads the saved list, the default, then
  that record, and Needs you's ask (`asksForReviewers`, its title with ", asked on #N" for a recent pick), the brief's
  names, `reviewersScope`, and `follow.request-reviewers` / `add_reviewers` with no names all read it, so a repository
  without a saved list asks on Home too, the same people the page names. The client gets the record with the reviewer
  settings (`follow.reviewer-settings` `lastAsked`). **Who may ask:** GitHub lets Triage and up request reviews, Read
  not, so the page's Add reviewers follows `canRequest` (`viewerPermission` TRIAGE or higher, `canAsk`), never merge
  rights: a Triage row keeps its button, a Read row has none and says "Only maintainers can add reviewers here", and
  `pr_batch` refuses it ("can't request reviews here").
- **Send fix** (invariant 397, `a-tracked-pr-sends-its-fix-from-the-page`; `server/pr-send-fix.ts`). A tracked PR whose
  workspace has a repair queued about it carries `repair` (how many of the queued repairs are about it, read from
  stored state at every view, so a send or a new repair shows without a GitHub read). Its row's primary is Send fix on
  Returned to you, and on Waiting on others when its checks failed, shown at rest, not only on hover; the pane adds Send fix to its agent beside Open
  workspace. The click is `follow.pr-batch` `send_fix`: the workspace's queued message goes to its main agent, the
  same send as Send now and `send_repairs` (`engine.sendPending`; it leaves once the agent is free, invariant 56). A
  selection offers Send fix N and sends each workspace's message once however many of its PRs were picked. `pr_batch`
  `send_fix` is the agent's path, with the dry run and confirm; `pr_inbox` rows show `repair`. Refusals: someone
  else's PR, "not in a workspace", "no fix queued". No Undo: a sent message can't be taken back.
- **Undo** (invariant 372; `shared/pr-undo.ts`): after Auto-merge, Turn off auto-merge, Ready for review, Mark as draft,
  Add reviewers or Pick reviewers…, one toast for the whole batch ("Auto-merge on for #12", "Reviewers asked on 3 PRs")
  offers Undo for 8 s (`UNDO_MS`, Follow-up's own ToastHost: Paseo's toast carries no button). Undo runs the inverse
  through `follow.pr-batch` (`UNDO_OF`): auto_merge ↔ auto_merge_off, ready ↔ draft, add_reviewers → remove_reviewers,
  which takes back exactly who each PR was asked (the batch answers `reviewers` per PR; GitHub `DELETE
  …/requested_reviewers`, GitLab `glab mr update --reviewer -login`). An agent undoes the same way: each inverse is a
  `pr_batch` action with the same plan → confirm. On GitLab Approve's toast offers Undo too, which is `unapprove`
  (invariant 409). Merge has no Undo, nor has Approve on GitHub. A batch's plan reads the page's own
  writes for `WRITE_KEEP_MS` (`afterWrite`), since GitHub's search lags a write and a row read as before would refuse
  the Undo ("auto-merge is off"); the rows stay as read, so none jumps section under the developer. The toast shows the
  moment the action is pressed (`undoFlow`), naming every PR the batch asked for, and the forge's answer narrows it to
  what changed or takes it away; an Undo pressed before the answer runs once it says what to take back. Its `UNDO_MS`
  window starts when the answer lands, so a slow write still leaves all of it (`UNDO_WAIT_MS` caps the wait). Add reviewers'
  toast waits for the answer, which says who was asked. While a row's action runs, its word says what it is doing
  ("Turning on…") and its button keeps its own name, spinning (`outcomeButton`); once done, the cell only marks it.
- **The pane** opens beside the list (a resizable split; on a phone, its own screen): the title, branch and changes, the
  actions, the stack, and the description (`follow.pr-detail`). GitHub bodies mix in HTML, which the page never renders
  as HTML: `bodyMarkdown` turns `<img>` into Markdown images, keeps `<details>` and `<summary>` for the parser and drops
  other tags, keeping their words. The parser (`shared/markdown.ts`, invariant 374) reads GitHub's extras: a table is a
  grid whose cells wrap, aligned by its delimiter row, and on a box too narrow for its columns (`tableFits`) each row
  stacks as "head cell" lines, never a sideways scroll; a task item shows a read-only box (checked or not); a
  `<details>` is a fold, its summary line with a chevron, closed unless the tag says `open`. Every other surface that
  reads Markdown (chat, Home, briefs) gets the same. Images GitHub
  signed load through `follow.pr-image` as data URLs (`SIGNED_HOSTS`, at most 5 MB, image bytes; `IMAGES_MAX` a
  description); any other image is a link chip (invariant 185). Files come in a later release.
- **Facts** (invariant 376): beside the description on a wide pane (720 px and over), a 280 px column: Status (the
  merge words and Merge when ready, on the developer's own PR, or someone else's only while it is on so it can be
  turned off: `mergeWhenReadyShown`), Checks (a pass/fail/running bar, the failed by name, View all: up to 100 checks in
  place a page at a time, failed first, each opening its run, the rest a link to the forge's checks; else the forge's
  Checks tab), Reviewers (people and bots with their state, Add with the reviewer picker in place on your own open PR,
  asking only those not already asked, so Undo takes back just them; Refresh), Linked (the issues it closes, its branch's
  Linear keys, only those whose team prefix is on a Linear item Follow-up already holds, so "kai/change-2210" is no
  key, and its workspace's linked issues, each opening where it lives; its state in sentence case, `issueStateWord`,
  green when done and muted otherwise, `issueTone`, never the merged purple), Assignees and Labels. Everything rides
  the pane's one request or linked.json; nothing reads Linear for it. On a narrow pane or a phone the column folds into
  Checks · Reviewers · Linked · Assignees lines under the head, each opening in place (with nothing left for Status to
  say, the lines start right under the head's divider, without a second rule). Your own open PR's Description has Edit (a pencil
  in its header row, like Reviewers' Refresh), which opens the forge's editor (GitHub's PR page, GitLab's edit page). `pr_detail` returns the same assignees,
  linked issues and checks.
- **Conversation** (invariants 329, 330): under the description, the PR's review threads, read in the same request as
  the description (`detailQuery`, 1 point measured either way) and kept per head and per the list's update time.
  Open threads come first, oldest first, each with its file and line ("· outdated" when its lines are gone), its
  comments and Reply and Resolve; resolved ones fold under "N resolved", each with Unresolve. Past 50 threads,
  Show more reads the next page (`follow.pr-detail` with `after`). Reply (⌘↵ sends, Esc closes the field), Resolve and
  Unresolve run `follow.pr-thread` on a thread the read returned, never an id alone; a resolve that changes nothing
  writes nothing. Agents read the same threads in `pr_detail` and act with `pr_reply` and `pr_resolve`, planned first
  (`follow.pr-thread-plan`); an agent's reply or resolve is refused where the repository's Review comments setting is
  Fix only or Off (invariant 245), while the developer's own click always runs.
- **Files** (invariant 331): under the conversation, the PR's changed files with what changed and their +/−, read in
  the same request as the description (`files(first: 100)`, still 1 point measured). A file opens its patch in place:
  `follow.pr-patch` reads the REST files page that holds it (`repos/<repo>/pulls/<n>/files`, 100 a page, the list's
  order) once for the PR's head, so every other file on that page opens without a read; nothing is read for a path
  the read didn't list. Patches draw as lines with their numbers (`patchGutter`: on desktop two gutters, old | new, as a unified diff reads; on a phone one gutter of new numbers, a removed line showing its old number dimmed), wrapped (nothing scrolls sideways; a continuation hangs under the line's own indent, `hangingIndent`, tabs to the next 4-column stop, at most 40 columns, 16 on a phone; drawn from the line's own whitespace, so a copy gives the patch line as written; the phone app's text can't size that box, so there a line wraps from the code's edge), the first 400
  and then "N more lines · Open on GitHub"; a file GitHub shows no patch for (binary, too large) says so. Past 100
  files, Show more files reads the next page (`follow.pr-detail` with `filesAfter`). No line comments yet. A line
  under the head, held at the pane's top while it scrolls, reads Description · Conversation N · Files N and jumps to
  each, landing the section's heading below the line's drawn height (`ANCHOR_GAP` under it). Agents read the files in `pr_detail` (`files_after` pages them) and one file's patch with `pr_patch`
  (clipped at 20,000 characters).
- **One PR detail** (invariant 377, `one-pr-detail`): the description, conversation, files and facts are one component,
  `PrDetailBody` (`client/pr-detail.tsx`), drawn by the pane and by the workspace view's PR sheet
  (`client/pr-sheet.tsx`, Home, the panel, the pill and the brief open it). Each brings its own facts: the pane its
  status glyphs, checks, reviewers and labels; the sheet its workspace's facts (required and optional checks with Add to
  repairs, threads, reviewers drawn as the page draws people, a face, a name where the detail read knows one and
  Requested or Reviewed, `sheetReviewers`, the deploy, how fresh the read is) and its merge and reviewer controls, kept in its
  `DialogFrame` with the links under the body (invariant 43). The facts column (invariant 376) lives there too, one
  place per fact: the sheet's own lines already say the checks and reviewers, so under them it shows only what the
  detail read alone knows, Linked and Assignees; Description's Edit is the same on both, shown on the sheet only when
  the read says the developer opened the PR (GitHub's `viewerDidAuthor`, GitLab's author among their logins). The read
  carries the head the caller knows (`follow.pr-detail` `head`), so the sheet never shows an older head's files, and a
  tracked merge request the list never read gets its description from GitLab once. In a box 680 px and over the facts stand in a column beside
  the reading, else above it. The sheet reads `follow.pr-detail` only while it is open and the Pull requests feature is
  on (invariant 328; off, it shows its status as before), keyed by the PR's head and newest thread
  (`subjectOfWorkspacePr`, `shared/pr-subject.ts`), the same read, cache and budget as the pane's. A GitLab merge
  request shows its description only, as in the pane.
- **Reviews on the description** (invariants 384, 385; `shared/pr-review.ts`, `server/pr-review.ts`,
  `client/pr-review.tsx`): on a GitHub PR, select text in the description (the pane and the workspace PR sheet, one
  `PrDetailBody`) and a **Comment** button shows at the end of the selection; `C` does the same. The composer opens under
  the paragraph the selection ends in (the description is drawn a block at a time, `descriptionBlocks`): the quote in a
  ruled block, the words, Add to review (⌘↵) and Cancel (Esc). The comment then stays there as a **Pending** card with
  its number, Edit and Delete ("Added by <agent>" for an agent's), and its quote stays highlighted (the CSS Custom
  Highlight API on web; no DOM change). On a phone a long-press on a paragraph, list or table offers **Comment on this**;
  the composer docks in Paseo's sheet with that block as the quote, which a tap lets the developer trim. Comments live
  per host in `pr-review-drafts.json` (a text-quote selector: the quote plus 32 characters each side, `quoteOf`,
  `locateQuote`), so they survive a reload and every device shows them; nothing reaches GitHub until Submit. A quote no
  longer in the description says "This text isn't in the description anymore" and still sends. The pane's **Approve**
  is a split button (`ReviewButton`): one click approves while nothing is written; its chevron offers Request changes…
  and Comment…; once a comment or a summary is written it reads **Submit review · N** (docked under a phone's pane, **Submit · N**, so the count always shows, `submitShort`) and opens the **review box** (a
  popover; a sheet on a phone): each comment (a click goes to it), Summary, Comment / Approve / Request changes, Submit
  and Discard review (two clicks). It starts on Approve where the developer's review is asked and on Comment on their own
  PR, where Approve and Request changes are off with GitHub's reason. **Submit** sends one review (design option A,
  2026-12-10): the body is the summary, then one `> quote` plus words section per comment in description order, rules
  between (`reviewBody`), with the verdict and `commit_id` pinned to the head the developer saw; a push since refuses
  Approve and Request changes ("Commits were pushed since you looked") and keeps everything, while Comment still sends. A pending
  review the developer started on github.com (the viewer's PENDING review, read in the pane's request and again at
  Submit) is sent along with `submitPullRequestReview`, its words after the summary; else `addPullRequestReview`. One
  read of the PR and one write per Submit. A toast follows ("Approved #2210 with 2 comments", Open on GitHub; no Undo:
  GitHub can't take a review back), and a failure keeps everything and quotes GitHub. A row with unsent comments reads
  **Submit review · N** and opens the pane's review box; batch Approve, `A` and `pr_batch approve` skip it and say why
  ("has 2 comments not sent", `unsentWhy`). Agents: `pr_review` (planned; its plan shows the exact body GitHub gets and
  any refusal; an agent's quote must be in the description as written; refused where Review comments is Fix only or Off,
  like `pr_reply`), and `pr_detail` returns `review`. Image files in Files come later (the design's part 3).
- **Reviews on a GitLab merge request** (invariants 409, 410, 411; `server/gitlab-review.ts`, loaded on demand like the
  rest of GitLab, invariant 335): the same comments, box, review box and `pr_review`. The pane's one read is the MR, its
  approvals (`user_has_approved`), the developer's draft notes, and GitLab's version and user
  (each cached an hour per host). Submit, through glab (invariant 336):

  | Step | glab |
  | --- | --- |
  | Each comment, in description order | `glab api --method POST …/merge_requests/<iid>/draft_notes --input <json>` with `note` only (no position); the JSON body keeps glab from reading `:branch` or `@file` in the words |
  | A box on a GitLab upload | read the image (`GET projects/<id>/uploads/<secret>/<file>`, image bytes only, at most 5 MB). A PNG up to 4K (3840 × 2160 pixels): draw the box into its pixels (`drawBoxOnPng`, `server/png-box.ts`, Node's zlib only, async), `POST projects/<id>/uploads --form file=@<name>-box.png`, and the note embeds the new upload, then "**In the box drawn above (area):**", the words and the marker (`gitlabNote`). Any other type, or a PNG past 4K: no upload; the note embeds the original, then "**In the image above (area):**", the words and the marker |
  | Publish | `POST …/draft_notes/bulk_publish` with `note` (the summary), `reviewer_state` (`reviewed` for Comment, `requested_changes`; none for Approve) and, on GitLab 19.7 and later, `ids` with only ours |
  | Approve | then `POST …/approve -f sha=<head>`, unless the developer already approved |

  An older GitLab publishes every draft the developer has, so the review box says "and N you started on GitLab" and
  the plan lists them. A failed draft deletes the ones made before it and keeps everything local; a publish that may
  have landed reads the drafts back. An approval refused after the publish keeps the comments sent and says so in the
  toast ("The review was sent, but GitLab didn't take the approval: …"). Approve is always sent, your own merge request too: GitLab decides,
  and a refusal shows its own words ("GitLab refused it: …"); its approvals read (`user_can_approve`) decides nothing,
  since gitlab.com answers false for authors it lets approve. Your own merge request never takes Request changes. The toast says Open on GitLab. Not built: the pane's Conversation
  on GitLab (sent reviews aren't read back there, so a box isn't redrawn on its image). An SVG is never uploaded:
  gitlab.com serves one as an `application/octet-stream` attachment, which a browser won't draw.
- **Boxes on description images** (invariant 386; `client/image-viewer.tsx` `DrawMode`, `shared/image-fit.ts`): in the
  pane a description image (one GitHub signed and the pane loaded) opens in the viewer's drawing mode. On desktop the
  pointer is a crosshair over the image; drag a box and the composer opens beside it (left of it when the right has no
  room, `composerSpot`): the image's name and where the box is ("box at the top right"), the words, Add to review (⌘↵)
  and Cancel. Earlier boxes on that image show numbered, and a click on one opens its comment (Save, Delete). **Comment
  on the whole image** at the bottom comments with no box. Keys (`PRS_KEYS`, `boxKey`): B drops a box in the middle,
  arrows move it, ⇧ arrows resize it, ↵ comments on it; Esc closes the composer, then the viewer. Clicking the image
  no longer closes the viewer there (outside it, the X and Esc do). On a phone the viewer opens as before (zoom and
  pan); **Comment** turns drawing on (the zoom pauses until Cancel), Whole image sits under the picture, and the
  composer docks at the bottom above the keyboard. One color marks a box everywhere, drawing to sent: the theme's
  pending color. The description's thumbnail draws each box with its number (`coverRect`), and the Pending card sits
  under the image. A comment stores the image's place (1-based), its alt, the source the body writes and the box as
  fractions; an image that moves keeps its comment (found by its source), and one gone from the description keeps it
  with its name ("This image isn't in the description anymore") and still sends. On Submit, each box is one section of
  the review body: the image again from its raw source (never the signed link, which expires) at width 360,
  "**In the image above, top right, about a third of the width:**" and the words (`areaWords`), and the hidden marker
  `<!-- follow-up:box v1 image=1 x=0.62 y=0.08 w=0.32 h=0.24 -->`; the whole image reads "**On the image above:**".
  `pr_review add` takes `image` and an optional `box` {x, y, w, h}.
- **Sent reviews in Conversation** (invariant 386): the pane's one read also asks for the last 20 sent reviews
  (`submitted`, `reviewsOf`; a bare approval with no words isn't drawn), so the developer's and others' review bodies
  show in Conversation above the threads, each with who, the verdict, when and Open on GitHub. Follow-up's own
  sections are drawn back (`reviewSections`, `ReviewBodyView`): a marked box on its image (its words without the "In the
  image above, …:" lead, GitHub's stand-in for the box; `drawnWords`), and a quote still in the
  description jumps to its place there; anything else is Markdown. `pr_detail` returns them as `reviews`. The request
  stays at 1 point. The developer's own reviews and thread comments read "You" (`reviewerName`, as on the reviewers
  line), with the logins the inbox row already has (`subjectOfInbox(p, row.me)`), never a new read.
- **Keys** (desktop web, invariant 370; `shared/prs-keys.ts`): J/K or ↑/↓ move a row cursor (Home/End jump), G jumps
  to the next section's first row, ↵ or O opens the row in the pane (with the pane open, the cursor carries it), X
  selects the row, ⇧J/⇧K and ⇧click select up or down from where the selection started, M merges and A approves the
  row, or the selection when there is one, and Esc closes the pane, then clears the selection. M and A run exactly
  what the row's button or the batch bar would (`keyBatch` over `batchOf`, the same `follow.pr-batch` path and
  `pr_batch` plan), and do nothing where no row offers it. The walk is Home's (`useListKeys`, invariant 27); the page
  adds its keys through the hook's `onExtra`, so they share its guards: never while typing, never under a menu or
  dialog, only while focus is on the page. / opens the search (below). S (or the header's keyboard icon) shows the keys sheet, which lists only
  the keys that work right now, from `PRS_KEYS`. Every key is plain; none is a combo Paseo binds (`PASEO_BOUND`) and
  none means something else on Home. On Home, P opens this page while it is on (`homeKey`, `HOME_KEYS`).
- **Row menu** (invariant 371; `shared/pr-menu.ts`): a row's ⋯ (beside its action on desktop, drawn while the pointer
  or focus is on the row), right-click, the menu key or ⇧F10, and a long-press on a phone open one list
  (`prRowMenu`), drawn by Home's row menu (`RowMenu`, invariant 13). Every row has Open on GitHub (or GitLab), Copy link
  and Send to an agent, or Open workspace instead when a tracked workspace owns the PR. Each section adds its others
  from the design's table, never its own primary: Pick reviewers… on No reviewers yet, Auto-merge on No reviewers yet
  (Turn off auto-merge while it is on, Ready to merge too; a ready PR merges instead, as `pr_batch` refuses), Mark as draft on Waiting on others. An action the forge can't
  take (`FORGE_ACTIONS`) or Dispatch off leaves its item out. Auto-merge and Mark as draft run `follow.pr-batch`; Pick
  reviewers… opens the pane with the reviewer picker (`ReviewerPicker`, Remember saves the list) and asks the picked
  logins through `follow.pr-batch` `reviewers` (`pr_batch` takes the same). Each item's `ROW_ACTIONS` entry names its
  tool (`runPrAction`, `client/row-actions.ts`).
- **Custom sections and the gear** (invariant 375; `shared/pr-sections.ts`): Add section, at the end of the sections
  column (after the last card once a PR is open, and on a phone), asks for a name and a filter in GitHub's search words
  (`author:dana`, `base:release`, `repo:example/app label:billing`), at most 6. The filter is searched as
  `is:pr is:open archived:false <filter>`, one more alias in the page's one request, and the section shows the
  developer's open PRs that match, as a card after the built-in ones. It searches GitHub only: GitLab merge requests
  never show in one, the form says so on a page that lists GitLab, and a GitLab-only page offers no Add section. Each
  card's gear holds Sort (the four orders, the current one checked), Start folded or Start open, and Hide (the sections
  column brings it back); a custom one adds Rename…, Edit filter…, Move up and Move down, and Delete (with a confirm).
  Every item sends the whole sections value through `follow.set-pr-sections`, as `set_pr_sections` does. A filter
  GitHub refuses (a login or repository that doesn't exist, say) comes back as an error on its alias: that card says
  "GitHub couldn't search this filter" with GitHub's words and an Edit filter button, and `pr_inbox` carries it as the
  section's `filterError`. A new or changed filter is read at once (`filtersChanged`: the page reads again after the
  save, the worker searches on that read), and until its search lands the card and the sections column show a spinner
  where the count goes (`sectionTally`), never an empty count; `pr_inbox` marks it `reading`.
- **Search** (invariant 379; `searchInbox` in `shared/pr-inbox.ts`): "/" or the header's search icon opens one field
  under the header. It matches a PR's title, number (`#4101` or `4101`), author (name or login), repository and the
  name of the tracked workspace it belongs to, with Home's matcher (`filterItems`), and filters the sections in place:
  each keeps its matches, the counts follow, sections with none hide, All stays in the sections column so each hit shows once, a row found by its workspace's name says
  "Workspace · <name>" on its second line, and the field says how many it found. Esc clears
  and closes it. `pr_inbox` takes the same `query`. A custom section's PRs also stay in their built-in sections; the
  gear's Edit filter… says so under the filter.
- **Send to an agent** (the menu and the pane's actions row, "Send to agent" in a phone's dock, where a tracked PR shows Open workspace instead): opens
  Dispatch's form with the PR's link as the source and "Fix review comments" (the developer's own with unresolved
  threads or changes requested), "Work on this PR" (the developer's own with nothing to fix) or "Review this PR"
  (someone else's; "MR" on GitLab) in its note (`sendWords`, `NewRequest.note`). It starts nothing; the developer picks
  the action there (docs/dispatch.md). Agents do the same with `pr_send_to_agent`: dispatch's dry run and confirm,
  with the PR as the source and the same words unless they give a note.
- **Copy stack** (the stack rail's copy icon): the stack as one `#N title` line per PR, head first as the rail draws
  it (`stackLines`, `refOf`, so GitLab reads `!N`). It only copies text; agents read the stack from `pr_inbox`.
- **Stats** is the page's header switch, List | Stats (the host bar and the heading already name the page): PR statistics ([pr-stats.md](pr-stats.md)) under the same header
  (`?view=stats`). Every way to PR stats opens it there while the page is on, including Home's older `?view=stats`.
- **Reads** (invariants 328, 398): every 60 s while it is on screen, never while it is hidden. With the feature on, the
  worker also reads every 10 minutes in the background (from a minute after start-up) and saves the last search to
  `pr-inbox-cache.json`, so the page opens on its last list at once, even after a restart, and reads again in place. A
  saved list is shown only for the accounts and custom filters it was read with. Every account is searched at once.
  The sidebar row's count reads the worker's copy (`follow.pr-inbox-badge`). Off, nothing is read or saved. Under
  GitHub's reserve it waits and says until when.
- **Ids first, then the PRs** (invariant 400): each account's read is an ids-only search, then the PRs' fields by id in
  chunks of 20 (`nodes(ids:)`, in parallel, each retried once), so no request runs into GitHub's 10 s timeout. A chunk
  that fails keeps its PRs' rows from the last read and the error line says so; under the reserve no chunk is read and
  the rows stay until GitHub's reset. About a point per PR (63 for 59 PRs; the one search cost 138).
- **One review-requested search** (invariant 373): the ranker, the daily message and Settings → Sources' Retry read
  the page's search (`PrInbox.reviewRequests`), never one of their own: its copy while under 10 minutes old
  (`BADGE_MS`), else that same search once, joined with one in flight; Retry reads fresh. With the feature off, that
  read is GitHub only and never wakes the page or its badge (the copy is marked partial,
  so the page reads again before it shows it). An account whose search fails keeps its rows from its last answer,
  and the page says so; an account list gh can't give fails the read, never a search as the active account
  (invariant 394). Measured with
  a fake GitHub over an hour, two accounts: page open 124 calls before, 120 after; page closed 16 before, 12 after;
  feature off 4 before, 4 after (the ranker's two reads, now through the same search).

### Faces

Every person the page draws (a row's author and reviewers, the pane's Reviewers, Assignees and threads, the stats page)
is one face, `Disc` (invariant 393): the person's GitHub or GitLab picture over their initials. The worker reads each
picture once from the forge itself (`server/avatars.ts`: GitHub's avatar host by login; for GitLab, the host's user
record names the picture, fetched only from that host or Gravatar), checks it is an image under 64 KB, and keeps it in
memory for hours, at most 8 MB of pictures in all (the oldest dropped first); the client asks for the faces on screen in batches (`follow.avatars`, `client/face.tsx`) and draws the
`data:` URL, so it never loads a remote image itself. The initials show while a picture loads and whenever there is none
or it fails; a team request keeps the team glyph.

## Reviewers

- **Lists.** `shared/reviewers.ts` and `server/reviewer-config.ts` keep `reviewers.json`: per repository plus a
  default.
- **Suggestions.** `ReviewerSuggestions` reads collaborators and teams with `gh api` only when the picker opens,
  caches them for 10 minutes, and never polls.
- **RPCs:** `follow.request-reviewers` (a pick for this PR, optionally remembered), `follow.reviewer-settings`,
  `follow.save-reviewers`, `follow.reviewer-suggestions`.
- **Tools:** `add_reviewers`, `reviewer_settings`, `reviewer_suggestions`, `save_reviewers`.
- **UI:** `client/reviewers.tsx` and `client/pr-controls.tsx`.

## Deployments

`server/deployments.ts` reports deploy state only for repositories with a **deploy check**: a per-repository `deploy`
entry in `pr-workflow.json` (`deployConfigSchema` in `shared/pr-workflow.ts`: GCP project, service label and name
prefix, roles, registry, image path and names, an optional build-SHA env var). It is host settings, never code
(invariant `public-code-carries-no-host-identifiers`): an agent sets or clears it with `set_pr_workflow` (`deploy`,
planned and confirmed), `pr_workflow` returns it, and Settings → Following → PR workflow → the repository's fold shows
it read-only (Deploy check: Production · project, or Not set up). With no config there is no gcloud call.

A fleet read (at most once a minute per configuration) is one Cloud Run services list, filtered by the configured label
and read in process over REST; each serving revision is read once, from its region, since a revision's image never
changes. gcloud runs only for the access token, reused for 45 minutes (invariant `cloud-run-reads-in-process`): a 401
or 403 drops it and retries once, and every read is aborted after 8 s. Tasks with `trigger: deploy` wait for it
([workspaces.md](workspaces.md)).

**No deploy check** (a fresh install, or the window between an install and the private seed that writes it):
`server/github.ts` keeps each merged PR's last observation and evidence, marks it `notSetUp`, and a deploy-triggered
task waits with "Deploy check not set up for owner/repo" without firing, erroring or changing state
(`shared/task-trigger.ts`). When the config returns, the next read replaces the mark. Tests:
`tests/deployments.test.ts`, `tests/github-poll-cost.test.ts`.

## Send to Paseo (browser companion)

`server/browser-bridge.ts` and `server/pr-owner.ts`:

- **The integration surface.** The optional integration uses only:
  - `follow.pr-owner`: the recorded registering agent;
  - `follow.pr-workspaces`: the read-only browser view (titles, ids, main-agent status and the Home one-line state,
    at most three, nothing for repositories outside the advertised scope). Each row also carries `tone`
    (`attention | danger | success | accent | muted`), the color Home paints that state with (its first badge's tone,
    else its headline's; running and sending are `accent`), so the extension colors the GitHub button without parsing
    the English. A claim whose main agent is closed stays as `agentStatus: "closed"`, group `needs`,
    "Needs you · Agent closed" (`attention`), or "Done · ready to archive" when the work is done; a claim whose agent
    couldn't be read at all is left out, since unknown isn't closed. Both fields are additive: older extensions
    ignore them;
  - the scoped exchange `follow.browser-exchange`.

  No inventory, messages, paths or credentials cross these RPCs.
- **Scope.** The exchange advertises at most 100 repository identities from active tracked PRs. It starts with no
  repository scopes until the extension echoes its selected exact scopes.
- **Graphite's Merge when ready** is toggled through the paired extension, confirmed in Chrome
  (`follow.pr-control-status`, `follow.browser-status`; tools `pr_controls`, `browser_status`).
- **Unknown toggle state never means off.**
- **Long stacks go in batches** (invariant `pr-scale-lists-batch-not-throw`). One exchange command carries at most
  `BROWSER_BATCH` (50) PRs, a bound the extension enforces too. `BrowserBridge.request` splits a longer list into
  consecutive commands and merges the results; a write that stops after changing earlier batches reads `uncertain`.
  PR numbers in a result say the first few and "+N more" (`prRefs`), so a result never outgrows its 2000-char text.
- **Checks:** `scripts/check-browser-controls.mjs` with `scripts/browser-control-fixture.mjs` and
  `scripts/browser-control-preload.cjs`.

### Setting it up

Send to Paseo is optional: a Paseo plugin (`send-to-paseo`, the local bridge) plus a Chrome extension. A developer who
doesn't know it exists learns it in two places that draw the same card (`client/send-to-paseo.tsx`): setup's step ends
with an optional "On the pull request" group, and Settings → Chats & display has an "On pull requests" section. The card
says what it gives in one line, shows Follow-up's own README picture of it (synthetic data, the theme's variant), and
then two steps, each with its detected state (invariant 260, `send-to-paseo-setup-says-what-is-true`):

1. **The plugin.** `server/send-to-paseo.ts` reads Paseo's plugin list (`listPlugins`) for the `send-to-paseo` row and,
   when it runs, the plugin's own cheap `send-to-paseo.summary` RPC (`{ serverId }`, the daemon's id from
   `PASEO_SERVER_ID` or `$PASEO_HOME/server-id`) for its bridge state and pairing. Not installed: a one-click
   **Install** (`follow.set-up-send-to-paseo` `install`: Paseo's own `installPluginSource` with `npm:send-to-paseo`,
   what `paseo plugin install send-to-paseo` runs), with the command beside it. It answers `installing` at once and the
   card's check reads the result back; a failed install says why. Turned off in Paseo: **Turn on** (`enablePlugin`).
   Failed to start, or its bridge isn't running: says so and where to look.
2. **The Chrome extension, paired.** A link to the Chrome Web Store and send-to-paseo's own three pairing steps (open
   Send to Paseo in the sidebar, Copy the pairing token, paste it into the extension's options). Paired is what the
   plugin reports (`paired`, set by the first authenticated request from the extension).

States: `absent`, `installing`, `off` (`disabled` when Turn on fixes it), `unpaired`, `working`, `unknown` (installed
and its pairing unreadable, or the plugin list unreadable: never read as absent) and `checking` (no answer within
`REPLY_MS`, 300 ms; the read finishes into the 10 s cache, so the RPC always answers in time). The card checks every
5 s only while it is on screen and until it works; nothing else polls. Once it works Settings shows one quiet
"Working: paired with Chrome" line, and setup's done page says so; while it doesn't, nothing nags: never in Needs you,
Home or a notice. Agents: `send_to_paseo_status` and the planned `set_up_send_to_paseo` (pairing stays the developer's).
Renders: `scripts/screenshots.mjs --only send-setup` installs `scripts/send-to-paseo-stub.ts` (same id and summary
RPC, no bridge) through the real Install (`FOLLOW_UP_SEND_TO_PASEO_SOURCE`, harness only) and shoots each state.
Tests: `tests/send-to-paseo-setup.test.ts`.

Tests: `tests/pr-actions.test.ts`, `tests/pr-scale.test.ts`, `tests/pr-owner.test.ts`, `tests/github.test.ts`, `tests/graphite.test.ts`,
`tests/reviewers.test.ts`, `tests/reviewer-config.test.ts`, `tests/deployments.test.ts`.
