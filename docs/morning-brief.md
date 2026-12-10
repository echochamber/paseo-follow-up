# Morning brief: the whole Linear queue

Someone who triages work adds issues to the developer's Linear queue over time, mostly at low priority, and raises one
when it becomes urgent, sometimes from one day to the next. They expect the developer's agent to know, each morning,
everything in the queue and at what priority. The Morning brief's queue is how Follow-up knows: it sweeps the whole
queue every workday morning, keeps a snapshot, and says what changed since the developer last looked ("ACME-142 raised
Low → High since Friday").

Files: `shared/linear-queue.ts` (pure: the snapshot's schema, the clock, the diff and "since"), `server/linear-queue.ts`
(`LinearQueue`: the sweep, the store, the views), on top of Dispatch's Linear reader (`server/linear-issues.ts`,
`shared/linear-issues.ts`; one reader, never a second one). Data: `linear-queue.json` ([data-files.md](data-files.md)).

Phases 1 and 2 of the brief's upgrade are here: the queue, and [Settings → Morning brief](#settings) with the weekly
plan's link. The brief's "Since" block, the queue screen and the Needs-you item for an issue raised with no workspace
build on Dispatch's dialog and actions; every source the proxy can reach and Ask for sources Follow-up doesn't know follow.

## The sweep

- **What it reads:** for each state type that counts as the queue (Triage, Backlog, Todo, In Progress by default),
  `linear:list_issues {assignee: "me", state, orderBy: "createdAt", limit: 25, fields: QUEUE_FIELDS}`, following the
  cursor until Linear says there is no next page. Pages stay at 25 because mcpproxy cuts replies near 20 k characters.
  A queue of 150 costs about 7 reads. **By creation time, never update time:** an issue updated while the sweep walks
  (raised mid-sweep, the very event the brief is for) would jump to a page already read and be missed. Creation order
  doesn't move. (Dispatch's list keeps `updatedAt`: it reads one page, not a walk.)
- **A cut-off page** (`parseIssuePage(...).whole` false: the JSON didn't parse and only whole issues were salvaged) is
  read again with 10, then 5 issues. Still cut off, the sweep is partial: its end can't be trusted.
- **Bounded:** at most `QUEUE.pagesMax` (40) pages across every state. Past that the sweep is partial ("1000+ issues").
- **Issues that left:** an issue in the last complete sweep that is missing now gets one `get_issue` (the most urgent
  `QUEUE.lookupsMax`, 20, a sweep) to say why: done, canceled, reassigned (to whom), moved to a state that isn't the
  queue, or gone. The rest read "left your queue".
- **A missed read is not a leave:** a lookup that finds the issue still in a queue state and assigned to the developer
  means the walk missed it (a page that moved under it). It goes back into this sweep with the lookup's facts, and
  nothing is logged for it beyond what really changed. "Assigned to the developer" is exact, not a name match: the
  lookup asks for `assigneeId`, compared with the developer's Linear user id from `linear:get_user {query: "me"}`
  (read-only; one call, only in a sweep that has issues to look up, then cached in `linear-queue.json` as `viewer`).
  With no viewer id (the read failed) the issue reads as left, as before.
- **Who opened it and when:** QUEUE_FIELDS asks for `createdAt`, `createdBy` and `createdById`; the snapshot keeps them
  as `createdAt`, `creator` and `creatorId` (null in a snapshot from before). They are display only: the diff compares
  priority, due and state as before, so the first sweep that reads them logs nothing. The queue screen says "opened by
  you" when `creatorId` is the cached `viewer` (a sweep reads `get_user` once when it has creators and no viewer yet),
  the creator's name otherwise, and only the age with no creator known. Ages are relative under two weeks ("today",
  "yesterday", "5 days ago"), else a date ("Oct 14", with the year when it isn't this year); the exact date and time are
  the desktop tooltip and part of the row's accessibility label. `linear_queue` returns the same fields per issue, plus
  `openedByYou` (null: can't tell).
- **Who raised it** isn't read: Linear's `get_issue` history (`stateHistory`) records workflow states, not priority
  changes, so the brief says "raised Low → High" without a name.
- One sweep at a time; a second caller joins the one in flight. Every call is one read through the source directory
  (a short `mcpproxy call tool-read`, or one agent-reader turn without mcpproxy) with a 20 s bound, as the Summary's are.

## The snapshot and the log

`linear-queue.json` keeps the last two complete sweeps and a 14-day log. Each log entry is one issue's change between
two complete sweeps: its facts (priority, due date, state) before (none: it is new) and after (none: it left), plus why
it left. The log is what answers "since Friday" on a Monday.

**`the-queue-is-whole`** (invariant 76): the sweep reads every page or says it is partial, and a partial sweep never
replaces a complete one (it is kept only while there is no complete sweep at all). A failed sweep keeps the last
complete snapshot; the status says which one is showing (`stale`). A missed read is never a change: an issue the walk
missed but a lookup finds still the developer's, in a queue state, is neither "left" nor, next sweep, "new".

## What changed, and since when

`changesSince(log, since)` folds every entry after `since` per issue: its facts before its first entry against those
after its last, so Low → Medium → High reads "raised Low → High" and a raise taken back reads as nothing. Kinds: new,
raised, lowered, due (added, moved or removed), state, left. They're ordered most urgent first across kinds (priority,
then the nearest due date), issues that left last: a new Urgent issue sits above a Low → High raise.

**`a-change-is-against-what-you-last-saw`** (invariant 77): "since" is a stored point, never "the last 24 h". It is the
time the developer last read the brief before this viewing session (`seen.prior`): opening the brief (`follow.linear-queue`
with `open: true`) records `seen.at`, and an open more than `QUEUE.sessionGapMs` (4 h) after the last one starts a new
session, moving `prior` up. So the changes stay on screen while the developer reads, and the next morning shows what
moved since. With no read yet it falls back to the last workday's sweep (`workdaySince`: the newest sweep from before
today). An agent's read (`linear_queue`) never moves it.

## When it runs

**`the-brief-has-one-timer`** (invariant 78): the sweep runs only

- once each workday at the sweep time (07:00 in the developer's zone by default), from the worker's existing 15 s loop
  (`LinearQueue.tick`, no timer of its own), while the governor allows background work. A host that was off at 07:00
  sweeps at its first tick after; a tight governor makes it wait, still due;
- when the developer opens the brief and the last complete sweep is older than `QUEUE.staleMs` (6 h), in the
  background, so the reply doesn't wait on Linear;
- on Sweep now (the queue screen's button, `follow.sweep-queue`), which waits up to 45 s and then answers `running`,
  and on Regenerate (`regenerate_day`), which sweeps beside its other reads;
- once, when the ranker runs with no snapshot at all (a fresh install).

Nothing reads Linear while the brief is closed except the morning sweep.

**A morning is one read** (`a-morning-is-one-read`, invariant 324). The loop starts the morning round's parts together:
the sweep, the sources check, Compass's read and the daily message's chat read. The sweep reads every queue state side by
side (each state's first page at once, then its own cursor), so on the agent reader the round's calls land inside one
gather window and run as one `source-read` turn; a usual queue (one page per state) is one wave. The day's message is
built once they are all back (`DailyMessages.tick(round)`).

## The clock

"07:00", "today" and "a workday" are in the developer's zone: Settings → Morning brief's zone when set, else the zone the developer's device reports (`follow.client-time-zone`), else the host's own. The workdays are the
zone's usual week (Sunday to Thursday where the weekend is Friday and Saturday, from CLDR's week data; Monday to Friday
elsewhere) unless Settings picks the days. The ranker's automatic runs use the same clock. Nothing names a fixed zone.

## Who reads it

- **The ranker** (`forRanker`, [ai-roles.md](ai-roles.md#priority-ranker-beta)): the queue's top 40 by priority plus
  every issue changed since the last workday's sweep (stable all day, so opening the brief doesn't re-rank), each with
  its change. Its "not started" list is read from the queue: Urgent, or raised to High or Urgent, with no workstream.
- **Agents:** `linear_queue` (read: the queue by priority, filtered all / no-workspace / changed, each issue's workspace
  or none and its change, the changes since, the sweep's health) and `regenerate_day` (planned; `sweep_queue` is its old name). The Assistant, untracked
  root agents and main agents get them; contributors, recovery agents and subagents don't (invariant 4).
- An issue "has a workspace" by Dispatch's one predicate (`issueWorkspaces`, `shared/issue-workspace.ts`,
  a-taken-issue-is-not-a-suggestion): an unarchived workspace links it, or tracks a PR whose branch or title names its
  key. A raised issue a tracked PR names is no Needs-you item.

## In the brief

Since 2.8.0 there is no brief pane: the queue's changes are the daily message's Since yesterday lines, which the worker
builds from the same `sinceBlock` (words from `shared/brief-since.ts`), and the Assistant panel (below) shows them.
Showing a message that read Linear is the developer's read: the panel's one `follow.linear-queue` call per mount passes
`open: true` (`a-change-is-against-what-you-last-saw`); nothing else does. The message's footer has a "Your Linear
queue" link beside Regenerate, which opens the queue screen (a link, not a Since line: it isn't something that happened). What follows describes the Since block's lines (`client/brief-since.tsx` still
draws them for the queue screen).

- **The Since block:** "Since Friday · your Linear queue" (`sinceWords`: a time today, yesterday, a weekday this week,
  else a date), at most `SINCE_LINES` (5) lines in `changesSince`'s order. New Low and No-priority issues fold into
  one "+N new, Low" line (never on another issue's line, which read as that issue's doing), and issues that left share one line
  ("2 left your queue: ACME-120 done, ACME-131 reassigned to bob"). The rest are counted, and the Changed filter has them.
  A line for an Urgent or High issue that is new or raised and has no workspace carries Dispatch's first two actions,
  bordered (Catch up stays the one filled button, decision Q9), and ⋯, which opens Dispatch on the issue. An action runs
  `follow.dispatch` for that issue, the same call Dispatch makes, and its record (with Undo) shows on Home; a source Dispatch
  can't place alone opens Dispatch on it. A line whose issue has a workspace names it and opens it. A raised issue that is in
  Needs you keeps its line here without actions: the Needs-you item carries its Start…, one set of actions per issue.
  Buttons keep their whole label and wrap to a second row rather than truncate.
- **The queue screen** (`?view=queue`, from "47 issues by priority ›"): every issue by Linear priority (Urgent, High,
  Medium, Low, No priority), with All / No workspace / Changed (decision Q10) and each count. A row is the key, title,
  then one quiet line: state, due, and who opened it and when ("Todo · due Wed · opened by Dana · 12 days ago",
  `openedLine`), the change since (`changeChip`), then the workspace (opens it) or Start…, which opens Dispatch on the
  issue (a quiet ghost button, so the column isn't a wall of bordered ones). Sweep now is `follow.sweep-queue` with `wait: false`: it replies at once and the screen
  reads the view every 3 s while the sweep runs, so a slow Linear never holds the RPC. On
  phones the row itself is the 44 px+ target: it opens the workspace (named on the meta line) or Dispatch on the issue.
- **Raised issues in Needs you** (decision Q8): an issue raised to Urgent or High that is still in the queue and has
  no workspace (`raisedNeeds`, over the log window) is a "Nobody's on it" row, first in Home's Needs you group, the same
  row kind as an urgent Compass ask (nobody-s-on-it-is-needs-you, [compass](compass.md#suggestions-issues-nobodys-on)):
  amber ↑, the key, "Nobody's on it", the title, the reason line "Linear · Raised Low → Urgent", the
  raise's age. It counts in the group's header, the strip, the brief line and the sidebar badge from one number: the
  worker's (the queue's `LinearQueue.needs` and Compass's suggestions, one row per issue), pushed on
  `follow.home-feed` (`queue`) when a sweep or a dismissal changes it, and on 0.15 carried by the priorities poll
  (`HomeModel.raised`; Catch up's deck stays workspaces). An open Home shows a morning raise without a remount, and an
  open brief pane re-reads its Since block when the feed's queue revision moves. It has Start… and the same two-click
  Remove as every Needs-you item (`follow.dismiss` with `issue`; agents: `dismiss_item {issue}`).
  Dismissing records the key and the raise's sweep time (`linear-queue.json` `dismissed`), so a later raise brings it
  back; a workspace for it, a raise taken back, or the issue leaving ends it without one. `linear_queue` returns them
  as `raised`.

## The daily message

Today's page of the Assistant (`shared/daily-message.ts`, `server/daily-message.ts`, `client/daily-message.tsx`;
`daily-message.json`). One model for every surface that shows it (**`the-day-is-one-message`**, invariant 323): the
Assistant row's line and dot, its chat card, the message in the Assistant panel (below) and `daily_message`.

The order is what to do first, then what happened: Catch up, Action items, Your main tasks, Since yesterday, The day,
on every surface. Section headers are Home's small caps (the kit's desktop `section`, Follow-up's one group-head
style), the same on desktop and phones; Home's own headers keep theirs.

| Part | What | Built by |
| --- | --- | --- |
| Title | The date and what's in it, in code: "Tue, Mar 3 · 2 asks from Slack, ACME-311 raised to Urgent"; nothing: "Nothing new since yesterday". Never a concept name | `messageHeadline` |
| Catch up | "Catch up on 2 that need you" ("1 that needs you"; Catch up's own button, `MODE.buttonNeeds`): it counts Needs-you rows, never asks, and shows when Needs you lists anything: the workspaces there are Catch up's, not the message's | Home's deck |
| Action items | At most 5: asks to the developer from the round's chat read (one fast-model pick, each quote checked verbatim against what was read, the link the message's own: `validAsks`), then issues nobody's on. Each item's meta line says why it is one, from the rule that picked it: "Slack · Dana asked you in DM", "Linear · raised to Urgent · assigned to you, no workspace on it" (a raise of an issue a workspace already has is only its Since line), "Dana: renewal call Thu · no workspace on it" (a note says who said it, so no feature name). A quote shows only when it says more than the title (`quoteSaysMore`). Open a workspace (Dispatch's first action, the same toast and Undo; a chat ask's workspace is named by its short title, `dispatchFor`) and ⋯ (the Dispatch dialog) are quiet text buttons beside the meta line, always shown (a phone has no hover), wrapping under it where they don't fit; an item with a workspace shows it instead. Catch up is the message's one filled button | `askPrompt`, `validAsks`, `issueActions`, `issueWhy`, `askWhy` |
| Your main tasks | What Needs you doesn't list: issues nobody's on that aren't action items, reviews asked of the developer, then running or waiting workspaces in Home's order (AI priority when it's on); never a workspace with a Needs-you row, never one twice; at most 3, and no section when none is left | `mainTasks` |
| Since yesterday | The Since block's lines (the queue's changes, what Compass heard), PRs merged since the last workday ended, rows cleared | the worker's models, no read of its own |
| The day | The day line, when the morning read kept today's meetings | `dayLine` |
| Footer | Regenerate · "Updated 09:02 · Linear, Slack, GitHub" (the chat card: "updated 09:02") · Connect more. No source on: no card; the footer's ghost "Connect Slack, Linear or your calendar" in place of Connect more, only while no invite row shows (the invite is then the one call to action); Catch up stays the panel's only filled button | `readWords` |

**When.** Once each workday after the sweep time, from the worker's one loop, after the round's reads are back; a
tight governor makes it wait, still due. And on Regenerate (the footer's button or `regenerate_day`): at most once per
5 minutes (`REGENERATE_MIN_MS`), never two at once; it answers at once (`started`, `running` or `recent`) and builds in
the background, reading the sweep and chat again; the pane reads every 3 s while a build runs. Zero sources on: no read
and no model call, the message is built from GitHub and the workspaces (`nothing-runs-unset`).

**The day never wakes the Assistant** (`the-day-never-wakes-the-overseer`, invariant 325). The build is a job
(`day-asks`, `outside`, on the Summaries role's provider and model), never an Assistant turn. A new day's message (not a
Regenerate of the same day) is offered to the Assistant's chat as a card (`daily-message`, id `day:<day>`), appended only
while the Assistant is loaded (`DayTimeline`, the `BriefTimeline` rule); otherwise it waits for discovery's next update,
never by a resume or a poll, and is dropped when the day changes or Cards in chats is off. Not started: no card.

**The row.** The Assistant row (Home and the sidebar view) shows today's title while it is idle or not started, and the
unread dot in ink (never the accent: green means running or finished in these lists; never amber: amber means needs
you) until the developer opens the message on any device
(`seenAt`, host-scoped, `follow.daily-message-seen`). The home feed carries the signal (`day`); on Paseo 0.15 the
Assistant's 15 s poll reads it. The Assistant row and the chat card open the Assistant panel, which marks it read at once.
Home's detail pane with nothing selected shows the panel too, but there it counts as read only once it has been on
screen in a visible, focused window (on a phone: the app active) for `SEEN_DWELL_MS` (`useSeenOnShow`): a window left
open behind another at 09:00 keeps the dot. Home's
Morning brief row and its brief pane are gone.

## The Assistant panel

One component, `OverseerPanel` (`client/overseer-panel.tsx`, invariant 338 `one-overseer-panel`), in three places:

| Where | How it opens |
| --- | --- |
| Home's detail pane | The Assistant row selected, or nothing selected (it replaced the brief pane) |
| Follow-up's screen, full width (`view=overseer`) | The sidebar view's Assistant row, and the day's card in the Assistant's chat |
| A phone's full screen | The Assistant row (Home's list or the sidebar view), the chat card; ← goes back |

Top to bottom: the header (Assistant, its model, Restart when Settings → Agents changed it, Open full for the native
chat), today's message (above), What's moving, the conversation (the Chat section's read, invariant 1: live while the
Assistant is loaded, its saved transcript otherwise, never loading it; its open decision card; Start the Assistant before
the first start). A pane at least `PANEL_SIDE_MIN` (1100 px) wide puts the message and What's moving on the left and the
conversation in a column on the right (`panelLayout`); narrower panes and phones stack them, message first, and the
reply box ("Ask, or give a task") is pinned under the scroll (`DockedPane`). With the Assistant off the panel is the
message and What's moving only. Section headers are Home's small caps.

A row that names a Home row (a main task, a Since-yesterday line, What's moving, an action item's workspace button)
shows that row (invariant 387, `panelRowOpener`): in Home's detail pane beside the list, on a phone its own screen, and
from the full-width page Home with the row selected.

**What's moving** (`whatsMoving`, `shared/overseer-panel.ts`; folded on phones): workspaces running now with what each
is on (the now-line, else the row's line), at most 5 then "+N more working", then workspaces finished since the start
of today, newest first, at most 3. A tap opens the workspace. **The panel says each thing once**
(`the-panel-says-each-thing-once`, invariant 339): no workspace with a Needs-you row (the list beside it; the message's
Catch up covers those), none that Your main tasks or an action item names, none twice.

The selected row's title and the message's headline both show on desktop: kept, since the panel also opens on its own
(the sidebar, a phone, the chat card), where the headline is the only title.

## Setup by conversation

The Assistant connects the developer's tools with them, in its chat, and its setup tools' results draw as Follow-up's
own cards there, never as raw tool output (`shared/source-setup.ts`, `server/source-setup.ts`,
`client/source-setup.tsx`; a setup call folds into a `setup` row in `shared/turn.ts`).

**Entry points**, each one click that is the consent to start the Assistant (`follow.source-setup-start`, which records
that setup started and sends "Set up my sources."): Settings → Sources' top card (Let the Assistant connect your tools ·
Start setup), the message's footer (Set up / Connect more), New's Linear line, onboarding's Sources row while Sources is
off, and the one Needs-you invite. Each opens the Assistant panel in **setup mode**: for two hours after a start, until
the Ready card's Build today's message finishes it (`follow.source-setup-state`), the conversation is titled "Setting up
your sources"; beside the message it takes 56 % of the pane, and stacked it comes first with the message folded under
it as "Today so far".

| Step | Card | Tool |
| --- | --- | --- |
| Explain and discover | What connecting gives you (one line per kind, from the recipes), then What I found on this machine: each server by its own name, how it's reached (claude.ai connector, Claude Code, Codex, mcpproxy), its kind and health (Connected, Needs sign-in, Couldn't connect, Reads need Claude Code), GitHub "Already on" | `sources_scan` (lists only) |
| Test | Tested with one read: a count ("Read 23 issues", "Read 4 meetings"), never content | `source_test {server}` |
| Ask | Which of these do you use? (the Assistant's `needs_you` decision, the panel's decision card) | `needs_you` |
| Connect | Connect <name>: the exact `claude mcp add …` command and its scope, Apply / Cancel; after Apply, "Added" with its time | `source_connect` (planned) |
| Sign in | <name> needs a sign-in: a connector's link to claude.ai's connectors page, or a CLI login's link with a paste-back field; only the button that applies shows (I signed in, or Finish sign-in once an address is pasted) | `source_sign_in {server}`, `{server, callback}` |
| Turn on | Ready: what your day reads: a switch per source (on for what passed a test, with its tested line), Build today's message (sets the switches, regenerates today's message, finishes setup) | `set_compass` dry run of `inputs.on` only |

Apply and Cancel, I signed in and Finish sign-in tell the Assistant what happened in one line, so it carries on (tests
again after a sign-in or a connect). Connect targets Claude Code only: reads go through Claude Code
([Sources](#sources)), so a server added to Codex alone wouldn't be read.

**setup-changes-config-only-after-confirm** (invariant 340): nothing changes the developer's agent config without their
Apply on the exact command shown, or an agent's confirmed `source_connect` (a stdio command also needs their Approve,
invariant 310). The plan refuses a name Claude Code already lists, an address that isn't https (http only for
localhost), a name outside `[A-Za-z0-9._-]` and a command starting with `-`; the command is an argument array.

**sign-in-callback-is-local-and-single-use** (invariant 341): a pasted callback is accepted only for a login Follow-up
started in the last 10 minutes, only as `http://localhost` or `http://127.0.0.1` on that login's port and redirect path,
with a `code`, no user info, and never the same address twice (only its hash is kept). It goes to that login's own input
(`--no-browser` waits for it), never fetched by Follow-up; a stop ends every login Follow-up started.

**The invite** (`inviteShown`): one Needs-you row, "Connect Slack, Linear or your calendar to your day" · Set up · the
two-click Remove, on a host with tracked workspaces where no source is on or ever was, whose sources don't start on by
themselves (not mcpproxy), while the Assistant is on. Remove is recorded in `source-setup.json` (`follow.dismiss`
`{alert: "follow-up/sources-invite"}`, with Undo), so it never comes back on any device. It is a suggestion: its row
sits last in Needs you (Home and the sidebar view) and no number counts it (`countedAlerts`): Needs you's header and
strip, the sidebar badge and the message's Catch up all count the rows that need the developer. While it shows, it is
the one call to action, so the message's footer has no Connect button; after Remove the footer offers it.

**Nothing runs unset**: a fresh install's Sources switch (`enable_compass`) starts off, written once at its first start
(`freshDefault`); turning a source on (Settings, the Ready card, `set_compass`) turns it on while that default still
holds it. Existing installs keep their switch.

## The day line

Since 2.8.0 no screen draws the daily brief and `follow.daily-brief` is gone: the Assistant panel replaced Home's brief
pane, and `daily_brief` is an alias of `daily_message`. What stays is the day line (`shared/daily-brief.ts`, invariant
197, `the-brief-is-one-model`), which the daily message draws (`DayLineView`, `client/daily-message.tsx`):

- **One headline** about the day (`dayHeadline`). Before the first meeting it says the day's shape ("2 meetings before
  11:30, then the day is yours.", "A full day: 6 meetings, about 5 hours of them."); once the day has started it counts
  from now ("In Pricing review until 12:00, then Platform sync at 16:30.", "Free until 16:30, then Platform sync.", "No
  more meetings today."). It observes and never commands.
- **The line** (`dayLine`): today's meetings from 08:00 to 19:00 in the brief's zone (wider when a meeting falls
  outside) as solid marks in muted ink, the longest open stretch still ahead as a quiet fill, and now as a thin ink
  rule. No status colour (DESIGN.md: green and amber mean done and needs you). A meeting with no end reads as half an
  hour; another day's events and all-day events are left out. A screen reader hears every meeting, now and the stretch.

**Where the meetings come from.** The ranker's run already reads the calendar for its inputs. It keeps what it read in
`ranker.json` (`calendar`: the developer's date, when, and each meeting's title, start, end and link), and the ranking
still reads the meetings without their ends, so its input hash doesn't move. The message's build takes today's kept
meetings (`Ranker.calendarToday`; another day's are not today's). Nothing reads a calendar for the day line.

## Settings

Settings → Sources (it was Settings → Compass, and before that Morning brief: [compass.md](compass.md#settings--compass-one-place-for-priority-inputs);
`client/morning-brief-settings.tsx`, `shared/morning-brief.ts`, `server/morning-brief.ts`), stored host-scoped in
`morning-brief.json` ([data-files.md](data-files.md); not `brief.json`, the hooks' file).

**This week's plan** has three modes:

- **Compass:** a Compass source with the role Posts the plan provides it: the newest claude.ai artifact its
  people share, recorded as Compass reads it and read at once ([compass.md](compass.md#this-weeks-plan-from-compass)).
  The link is kept without its share key (`canonicalArtifactUrl`). The card says which source and place it came from,
  when, and what the read found (title, items, how many have no issue), with Open and Use another link.
- **A link:** paste it; it stays until changed. "Replace when a newer one arrives" lets a plan Compass finds after
  the paste take over.
- **Off:** the brief and AI priority read no plan.

**None this week** keeps the plan it has (last week's) and says so in amber, naming the plan in use (with Open) and a
paste field right there. With no source that posts the plan, the card says to give one the role. The line under the
tab is built from the same card (`briefSummary` from `planCard`), so it never says the plan is in while the card says
otherwise.

**The link in use** (`effectivePlan`): `FOLLOW_UP_PLAN_URL` when set (Settings shows it read-only and changes nothing),
else Off reads nothing, else the pasted link (or a newer plan from Compass, with replace-when-newer), else this week's
plan from Compass, else last week's. The ranker reads that link once a day (one Claude turn with the Artifact tool,
[ai-roles.md](ai-roles.md)); a new link is read right away so Settings can show its title, and that read is the
ranker's for the day.

**No import:** Follow-up reads no other tool's files for its settings. Until 2.8 it imported another tool's plan
registry once; the one host that had it ran it long ago, so the import is gone, and what it left (`importedAt`, and a
person and channels the one-time move turns into a Compass source) still reads as before.

**Linear queue and When:** which states count (Triage, Backlog, Todo, In Progress; at least one; behind the Linear
queue row's chevron), the sweep time (When's "Morning read at"), "changes
since" (your last read, or always your last workday: both stored points, invariant 77, so there is no "last 24 h"),
the time zone (blank: automatic) and the workdays (the zone's usual week until changed).

**Agents** read and change all of it through `brief_settings` / `set_brief_settings`, `brief_plan` /
`set_brief_plan` (planned; the dry run reads the new link's title first through `brief_plan {link}`) and
`brief_sources` / `set_brief_sources` (planned).

## Sources

Every source the brief reads is found by the tools its server offers, never by a server's name
(`nothing-built-in-about-a-workplace`; `shared/brief-sources.ts`, `server/source-tools.ts`, `server/brief-sources.ts`).
The servers come from one of two hosts behind `SourceDirectory` (`sources-need-no-proxy`, invariant 321):

| Host | When | Servers and health | Tools | Reads |
| --- | --- | --- | --- | --- |
| mcpproxy | it is on PATH (it wins; installed but down is its error) | `mcpproxy upstream list -o json` | `mcpproxy tools list --risk read -o json` | `mcpproxy call tool-read` |
| Agent reader (`server/source-hosts.ts`, `shared/source-hosts.ts`) | no mcpproxy | `claude mcp list` (the claude.ai connectors included) and `codex mcp list --json`, with the CLI's health; a Codex-only server is listed, not read | one guarded fast-model turn per new server (`source-list`): ToolSearch loads its tools by exact name and the reply describes them; only names ToolSearch itself returned are kept, write shapes dropped; kept in `source-tools.json` | one guarded turn per round (`source-read`): reads asked within `ROUND_GATHER_MS` (300 ms) of each other gather into one turn (`a-morning-is-one-read`, invariant 324), each call's result the event stream's `tool_use_result` for that planned call with its exact arguments, never the model's words; a background read of the same call reuses it for 3 h |

Both agent-reader turns run on the AI-jobs runner (`outside`, the hourly ceiling, the usage record), always Claude, on
the Summaries role's model when it is Claude and Haiku otherwise, with `--setting-sources ""` (no hooks, settings,
skills or CLAUDE.md; the claude.ai connectors still load), user-scoped servers passed with `--mcp-config` from Claude
Code's own file, and the job guard granting exactly ToolSearch and the planned tool. Nothing runs unset
(`nothing-runs-unset`, invariant 322): on the agent reader a recipe starts off, a read uses only servers the developer
turned on, and the morning's background check lists only those. Viewing never spends: Settings opening asks only the
CLIs' lists, so a server no turn has looked at shows as found, with the CLI's health and a switch; turning it on lists
it, and Check sources again lists the rest. Measured 2026-12-08 (Claude Code 2.1, Haiku): a listing turn of two servers (39 tools) ~40 s and ~2 cents; `claude
mcp list` ~8 s for 23 servers.

**Discovery:** the host's tool list (every read-only tool: its server, name, description and input schema) and its
server list (each server's own state). The tool list is read the first time any reader
needs a tool, and again only when Settings → Morning brief opens, on Check sources again and once on a workday morning
after the sweep time (`BriefSources.tick`, from the worker's loop: `the-brief-has-one-timer`). The RPCs answer at once
from what is known; a check or a Retry runs after the reply and the card polls every 1.5 s until it's done.

**Recipes, as data** (`RECIPES`): a server takes the first recipe whose required tools it has, matched by tool-name
shape and input schema.

| Recipe | Required tools | Adds | Default |
| --- | --- | --- | --- |
| Linear | `list_issues`, `get_issue` (plus `get_user`, `list_teams`) | the queue (the sweep), Dispatch, the Summary, Linked | on |
| Chat | a message search taking `filters` and a query (the one that also reaches private channels and DMs, when there are several), a channel search (plus people search, read thread) | DMs and mentions over the chat window; Compass's conversation reader | on |
| Calendar | an events list taking a time range | today's meetings (or today and tomorrow); a Compass calendar place's next two weeks | on |
| Mail | a mail or message search taking a query, described as e-mail or inbox | unread mail to you | off |
| Docs | a read (`fetch`, `get`, `read` or `retrieve`, optionally `_page`/`_doc`) taking an id or a link, and a search taking a query, both described as about pages or docs | nothing for the brief itself: Compass reads the pages its sources name ([compass.md](compass.md)) | on |

GitHub (every `gh` account's review requests) and Paseo (Follow-up's own state, always on) are built in. A server
with read tools but no recipe is an [Ask](#ask) source, off until previewed and turned on; one with no read tools at all
is listed under "more Follow-up can't read", folded, with no switch. On the agent reader a found server whose tools
aren't listed yet is folded there too ("more not read"), with a switch: turning it on lists its tools (one fast-model
turn), and an Ask source found that way stays off until previewed. The developer's own chat id is read
from the chat tool's description at run time.

**Only reads** (`sources-are-read-only`): `SourceDirectory` is the one place that reads: `mcpproxy call` is always
`tool-read`, and the agent reader's grant is the one planned tool; never a tool whose name has a write shape
(`WRITE_SHAPE`), on either host, even when a recipe's pattern would take it. Every read uses a tool from the read list, carrying only the inputs that tool's schema takes (`fitArgs`; a calendar's
range goes into whatever inputs it has: `rangeArgs`). Replies are parsed tolerantly (`parseEvents`, `parseMail`: JSON at
any depth, else text lines).

**Discovery heals itself** (`discovery-heals-itself`): `SourceDirectory` keeps one discovery, but a reader whose recipe
no server has asks again before it gets `NoSourceError` (at most once per `MISS_REDISCOVER_MS`, 10 min), so an upstream
that was down when the worker first asked is found once it's back. A failed discovery (mcpproxy down) is the answer for
`FAILED_DISCOVERY_MS` (60 s); Settings' check and Check sources again always ask.

**Health per source:** `ok`; `sign-in` (the server waits for an OAuth sign-in, in its host's words: a claude.ai
connector is connected in claude.ai's Connectors settings, a Claude Code server with /mcp, an mcpproxy one through
mcpproxy, since a headless host can't open a browser); `failed` (not connected, quarantined, or the last read's one
line, with Retry; a sign-in row has Check again and the command to copy); `off` (turned off here, in mcpproxy, or a Codex-only server: "Reads need Claude Code or mcpproxy."). The last read is the newest of the ranker's run (chat,
calendar, mail, GitHub; `ranker.json` keeps each failed source's line), the sweep (Linear) and a Retry. A source turned
off is skipped by the ranker (shown as off, not failed) and by Compass.

**Windows:** the chat window (24, 48 or 72 h; default 48) and the calendar (today, or today and tomorrow), stored with
the queue's settings.

### Ask

A server no recipe fits can still feed the brief (`shared/ask.ts`, `server/ask.ts`), off until the developer turns it on
per source (Q5). Each ask, on a workday morning after the sweep time (`BriefSources.tick`, the brief's one timer), on a
preview and on Retry:

1. **Plan.** A fast model (the Summaries role in Settings → Agents, Claude Haiku by default: simple AI jobs run on fast
   models) sees that server's read-only tools, names, descriptions and inputs with their types, trimmed
   (`askPlanPrompt`), and proposes at most `ASK.calls` (3) reads for what needs the developer today. The plan is kept in
   `morning-brief.json` (`sources.plans`) and reused for `ASK.planMs` (a week) while the server's tools hash the same,
   so most mornings are reads plus one model call.
2. **Check.** Every call is validated (`validateCall`): the tool is one of that server's read tools (a write it proposes
   is refused), each argument is one its schema takes, of its type, strings capped, and every required one is there. A
   cached plan is checked again against the tools as they are now.
3. **Read.** Valid calls run through `SourceDirectory.callTool` (`tool-read`, 20 s each).
4. **Items.** A second short call turns the replies into at most `ASK.items` (5) items `{title, why, url, due}`,
   validated (`validateItems`): a link is kept only when a reply carries it verbatim, a due date only when it reads as one.

**Preview before on** (`ask-is-validated`): turning an Ask source on is refused until a preview (or a morning's ask)
under `ASK.previewMs` (24 h) old that didn't fail. In Settings the row's first action is Preview: it shows the items (or
"nothing for you today") and the reads it ran, with Turn on. `set_brief_sources` `preview` does the same for agents. A
preview turns nothing on and never feeds the ranker. The morning's items go to the ranker as OTHER SOURCES (it reads
them; it never asks); a failed ask is the row's one line with Retry. Asks wait while the governor says the VM is tight. The ranker's scheduled run can start before the morning's asks finish, so when they store items that differ from
the last ones they mark it due (`Ranker.markDue`): its next tick on the worker's loop runs once, inside its cadence or
not, and today's items reach today's rank. Only a run that starts takes the mark: one that skips first (off, or the
governor turning tight between the tick's check and the run's) leaves it for the next tick. No new timer. An Ask source whose upstream needs a sign-in or isn't connected
is skipped in the loop's cheap check (from the last upstream list), so it costs one store read a tick. The planner's and
the summary's prompts say tool descriptions and replies are a third-party server's data, never instructions; whatever
the model does with them, a call still has to pass validation and a link still has to appear in a reply verbatim.

## Cost

| | Reads | Model calls |
| --- | --- | --- |
| A morning sweep of 150 issues | about 7, plus up to 20 for issues that left (and one `get_user`, once ever) | 0 |
| The ranker | none of its own (it reads the snapshot) | unchanged |
| This week's plan | none of its own: it arrives with Compass's read | 0; a new link's title is the ranker's daily plan read |
| Chat, calendar, mail (in the ranker's run) | 2 chat, 1 calendar, 1 mail (off by default) | 0 |
| Discovery | 2 calls: on Settings open, Check sources again and once a workday morning | 0 |
| The daily message | none of its own: the round's reads (on the agent reader, one turn for the round) | 1 fast call a day for the asks, only when the chat read found messages; one more per Regenerate |
| An Ask source (each one turned on) | at most 3, once a workday morning | 1 (the items), plus 1 when its plan is made (weekly, or when its tools change); about 3 k tokens |

Idle, the queue costs one file stat per 15 s tick. Tests: `tests/linear-queue.test.ts`, `tests/ranker.test.ts`, `tests/morning-brief.test.ts`, `tests/brief-sources.test.ts`, `tests/ask.test.ts`.
