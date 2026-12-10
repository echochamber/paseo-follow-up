# Release notes

What changed in each version of Follow-up, newest first. Follow-up shows "What's new" after an update that brings new release notes: the curated part of each stable release since you last looked (betas install quietly; Settings → General can turn it off), and every version's notes from Home's version line.

## 2.7.5 (2026-12-09)

Fixes for 2.7.4.

- **Red labels stay in sight.** On Home, a label like Conflict or failed checks stays on its row while a long line of text shortens. Only a row too narrow for both the label and the time folds it into "+N".
- **Phones show the same labels.** Home rows on a phone show Conflict, Approved and the other pull request labels, just like on desktop.
- **The reply box fits after a resize.** After you drag Home's divider, the reply box keeps the right height instead of staying too tall or scrolling inside.
- **An agent's preview reads as that agent.** A dry run reads what it would change with the agent's own access, so it never shows the agent something its action couldn't read.

<details><summary>Full changelog since 2.7.4</summary>

### Home and Needs you

- On a phone, Home rows now show the same labels as on desktop, such as Conflict and Approved, next to the pull request.
- On Home, a red label such as Conflict or failed checks now stays on its row while a long line of text shortens. Only a row too narrow for both the label and the time folds it into "+N".
- The reply box keeps the right height when its pane changes width, such as after dragging Home's divider, instead of staying too tall or scrolling inside until you type.

### Fixes

- An agent's dry run reads what it would change as that agent, so it never shows the agent something its own action couldn't read.

</details>

## 2.7.4 (2026-12-09)

Fixes for 2.7.2.

- **Send shows wherever the message does.** A message that waits for your Send has its Send button everywhere it shows, including its row and its page in the new workspace view.
- **A busy main agent counts as in use.** When it works on its own cards, tasks or checks, its repairs go out on their own instead of waiting for your Send.
- **One Read.** An answer to your question, an agent's update and a notice that only informs have one Read everywhere, and a click takes it off the list at once. If Follow-up can't save it, it comes back with a note saying why.
- **Updates say what the agent said.** An update from an agent that didn't state what it needs shows the agent's last line instead of "No ask stated".
- **Times agree.** The status pill under a finished turn shows the same time as the card above it.
- **Steadier with several daemons or hosts.** Each Paseo daemon keeps its own agent hooks, and with two hosts in one window an answer survives a reload and display choices stay per host.

<details><summary>Full changelog since 2.7.2</summary>

### Questions and answers

- Changed: an answer to your question, an agent's update and a notice that only informs now have one Read everywhere, and a click takes it off the list at once. If Follow-up can't save it, it comes back with a note saying why.

### Agents and tools

- The Agents tab keeps a main agent's subagents in view when it goes idle. Before, the "N subagents" row vanished until its next turn.

### Fixes

- The status pill under a finished turn now shows the same time as the card above it, instead of when the agent was first flagged.
- Running two Paseo daemons under one user account no longer breaks Follow-up's agent hooks: each daemon keeps its own, and stopping one leaves the other's in place.
- With two Paseo hosts open in one window, an answer you send on one host is no longer lost if the page reloads before it is confirmed, and display choices made on one host no longer undo the other's.
- Fixed: a message that waits for your Send now has its Send button everywhere it shows, including on its row and its page in the new workspace view.
- An agent's card in a workspace no longer disappears when Paseo answers a refresh in an unexpected way.
- An update from an agent that didn't say what it needs now shows the agent's last line instead of "No ask stated", and the chat says it in plain words.
- Fixed: a main agent busy with its own work (its cards, tasks, checks it waits on, messages from other agents) now counts as in use, so its repairs go out on their own instead of waiting for your Send.

</details>

## 2.7.2 (2026-12-08)

Fixes for 2.7.1.

- **Paseo with a password just works.** Follow-up connects with nothing to configure when Paseo listens on a numeric address or a socket path. For a host name such as localhost, set PASEO_PASSWORD or PASEO_PASSWORD_FILE.
- **Hooks follow your home folder.** Follow-up's Claude Code and Codex hooks find your home folder through $HOME, so settings files shared between machines work for every user. Codex asks you to approve the hooks once more in /hooks.
- **What's new links work.** Each version ends with a link to its full changelog on GitHub, and links in the notes open instead of showing as plain text.

<details><summary>Full changelog since 2.7.1</summary>

### Repairs and PRs

- What's new ends every version with a link to its full changelog on GitHub, and links written in the notes now open instead of showing as plain text.

### More

- Follow-up connects to a Paseo that has a password set, with nothing to configure, when Paseo listens on a numeric address or a socket path. For a host name such as localhost, set PASEO_PASSWORD or PASEO_PASSWORD_FILE.

### Fixes

- Fixed: Follow-up's Claude Code and Codex hooks now find your home folder through $HOME, so settings files shared between machines work for every user. Codex asks you to approve the hooks once more in /hooks.

</details>

## 2.7.1 (2026-12-07)

Fixes for 2.7.0.

- **Agents ask before installing outside code.** Setting up Send to Paseo or installing an update from an agent now waits in Needs you for your Approve or Decline.
- **Home's brief matches Needs you.** It no longer says "Nothing needs you." while Needs you lists another plugin's ask, an issue nobody's on or an approval request.
- **An answered review isn't sent again.** Follow-up no longer re-sends /fix-pr for a change request the agent already answered; a new review still goes out.
- **Paseo 0.20:** the pill's pop-up has its margins back and scrolls when tall.
- **Catch up on a phone:** a question opened beside its card scrolls again, and Skip workspace, which never did anything, is gone (swipe left to skip).

<details><summary>Full changelog since 2.7.0</summary>

### Home and Needs you

- On Paseo 0.20 the pill's popover has its margins back and scrolls when tall, with Open Follow-up kept in view; the New tab list now names the side panel "Follow-up side panel".

### Questions and answers

- On a phone, a question opened beside its card in Catch up scrolls again, so a long question's last option and Send are always in reach.

### Fixes

- An agent can no longer install or start outside code on its own: asking to set up Send to Paseo or install an update now waits in Needs you for your Approve or Decline.
- A change request the agent already answered (a push after the review, or its acknowledged reply) no longer sends /fix-pr again while the reviewer hasn't re-reviewed; a new review still does.
- Home's brief no longer says "Nothing needs you." while Needs you lists another plugin's ask or an issue nobody's on, and its Needs you today list now lists those rows and approval requests too.
- Catch up no longer shows Skip workspace or lists Shift+J, which never did anything. On a phone, swiping left skips the card. The agent list keeps updating after the computer's clock is set back.

</details>

## 2.7.0 (2026-12-07)

Answer from Needs you, a quicker Dispatch, and Settings search.

- **Answer from Needs you.** Pick an option on the row, with a few seconds to Undo. Finished turns and merges go to a quiet Updates group that doesn't count toward the badge. Sign off is now Read.
- **Your other Paseo plugins** can ask you things in Needs you too.
- **Dispatch is quicker:** a pick closes it at once, with Undo in a toast. ⌘↵ runs the green action.
- **Settings has search**, even when you type on the wrong keyboard layout. Dispatch and Compass each have one switch to turn them off.
- **Shipping PRs has Workflows**: merge method, review and fixes per repo. Plus fewer tokens for agents and many smaller fixes.
- **Try the new workspace view (beta).** One list, what needs you on top, the item you pick open beside it. Turn on New workspace view (beta) in Settings → Chats & display.

![Home's Needs you: Billing retries with its lettered options on the row, and Large CSV exports sending option C with Undo beside it](https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/029ad0273daa86e473e60a3992c8232283bc9efd/docs/screenshots/follow-up-notes-270-answer.png#976x549)

Tip: Follow-up can be your sidebar. In Paseo's Settings → Sidebar, set View to Follow-up: Needs you.

<details><summary>Full changelog since 2.6.1</summary>

### The new workspace view (beta)

- The new workspace view is a beta for now: the previous view stays the default. To try it, turn on New workspace view (beta) in Settings → Chats & display.
- The workspace view puts what you reach for first: Needs you, then Resources and cards, with Agents, PRs and Tasks last and folded. Resources lists what you or an agent pinned, with pin and unpin on each row; found links sit under it.
- Beside a workspace's Follow-up tab, the side panel shows the view's list (Needs you, Resources, Cards, Agents, PRs, Tasks) instead of "Showing in the tab"; a click opens the item in the tab, whose reader takes the full width.
- A question open in the new view shows its Remove x again (desktop and phone), and so do the question dialog, the pill and the peek. Before, it stayed invisible until you hovered a spot nothing pointed you to.
- In the workspace view, a short question shows its answers right under it. A long one runs its first lines full width, then the rest beside the answers. Phones and the side panel always stack.
- On a large monitor the workspace view uses the width: a question's text keeps a readable line, its answers get more room, its context stands unfolded beside them, and a card's reply box sits beside the card.
- The workspace view's Overview says what each PR waits on and who moves it, groups alike PRs, folds the goal to two lines, never cuts the PR count to "0 of …", says why a queued fix waits, and paints a fix red only when nobody handles it.
- On a phone, the Overview's auto-send pause box puts Send now under its text, and the Agents list says a compacting main agent is compacting, as the Overview does.
- The workspace view's section buttons never cut their name, count or status: on a phone or a narrow side panel the status moves to its own line, so PRs keeps "1 to fix" and Tasks "1 waiting on you".
- The workspace view's list sits on the right and resizes, one plain Back follows history, lists show only unsettled items with "Show all N", and working agents spin.
- In the side panel and on a phone, the workspace view shows Needs you under a fixed row of tiles (Resources, Cards, Agents, PRs, Tasks) that open their lists in place. The tab shows at most 5 rows a section, then "Show all N".
- In the workspace view, the "N subagents" row only folds and unfolds the tree. It no longer opens the main agent's chat in the reader; the agent row above it does that. A click on it leaves the highlight on the row the reader shows.
- A resource row in the workspace view opens the resource; Details, Copy link and Unpin sit in one … at its end. Controls shown on hover no longer vanish under the pointer (that Unpin, a toast's Undo, the agent peek).

### Home and Needs you

- Other plugins can put what they need you for in Needs you: one row each, ranked with the rest, with a button that fixes it. Items with no workspace or agent you track show at the top of Needs you on Home and in the sidebar.
- Right-click a workspace (or long-press it on a phone, or open the workspace view's ⋯) to copy its name or its ID.
- The brief on Home now opens with your day: its shape and today's meetings. On a phone it lists what needs you today.
- Dispatch is quicker: picking an action closes it at once, and a toast follows the work with Open workspace and Undo, or says what went wrong. ⌘↵ runs the green action from anywhere; ⌥↵ and ⌥⇧↵ run the next two.
- Answer a question from its Needs-you row, on Home, in the sidebar and in the workspace view: pick an option, with a few seconds to Undo. Read shows the whole question, every option explained, first.
- The Overseer answers "when did we decide X?" from past conversations, using Transcript Search when that plugin is installed.
- In the sidebar, Home and the workspace view, hovering or focusing a cut question line or answer shows its full text, with the answer's consequence. Wrapped answer chips sit closer together.
- Report an issue is simpler: no agent to pick. Each report gets its own workspace that asks you in Needs you, files after your yes, shows you the link and tidies itself away.
- Search all of Follow-up's settings from the field on top of any settings tab: results from every tab as you type, and picking one opens its tab and points at it.
- With Follow-up's sidebar list showing, ⌘⇧K (Ctrl+Shift+K) first puts the cursor in its filter. Press it again to search all of Home with what you typed.
- A PR ready to merge in Needs you now offers "Let the agent merge in <repo>", the same one-click choice (with Undo) the add-reviewers row has.
- On Paseo 0.19, each workspace carries Follow-up's sidebar word ("Merge", "Question", "Done") as workspace metadata, so other plugins can show it too.
- A Review or Action an agent asked about pull requests leaves Needs you on its own once those pull requests merge or close. One asked about pull requests that had already merged or closed stays until you handle it.
- An agent that starts working on another agent's message reads as working in Needs you, on Home and in the panel at once, instead of idle or Finished for a few seconds.
- Removing a card, a Needs-you item or a "Nobody's on it" row is instant, with no confirm step and Undo in the toast; Undo is instant too, a card back where it stood. Either comes back with a short note only if the server refuses.
- Needs you counts and reads the same everywhere: one count, one row per ask with the right icon, Done on every Action card, and Merge on approved PRs while the agent still runs.
- Narrow Home rows no longer leave a lone "·" or a cut "1.", a PR summary names the first PR and how many more, a row no longer repeats its workspace name, and short options like "4%" show whole.
- Your questions: the chat card shows the answer's first line and opens the whole answer in place; the workspace view lists unread answers in Needs you, the rest behind one Your questions row.
- Questions lead with their title. The question number now follows it in small grey text instead of opening the title in bold, on Needs you, the workspace view, the question sheet, Catch up and search.
- "Waiting on you" counts only what Needs you lists, and an answered task reads "Answered · waits on the agent".
- News has its own quiet Updates group under Needs you: finished turns you asked for, merges and answers to your questions. Only Needs you counts toward the badge, and Read (or Read all) clears an update. Sign off is now Read.
- Search in Settings, a workspace's sections, your question history and Linked now finds what you meant when you typed on the wrong keyboard layout, like Home's search.
- Rows that would read the same in the workspace view show which is which, a workspace with another plugin's item stays in Needs you after a turn ends, and Read shows only where it clears something.
- Home and the sidebar list can each show only workspaces active in the last day, week or month (Display → Active), set separately like the sort. Anything that needs you, is working, snoozed or pinned still shows.
- Setup now offers "Use Follow-up as your sidebar": a picture of the spot and where to pick it (Settings → Sidebar → View). Shown only on Paseo versions with sidebar views, until Follow-up is the sidebar.
- On a phone, the sidebar's status badges fit on one row that scrolls sideways, and the filter above them is slimmer, so your first workspace sits 56 px higher.
- Short answer chips such as "CSV" now always show in full on Home and in the workspace view, instead of being cut to "C…".
- Phone sidebar status badges sit closer together, fitting more in view before you swipe.

### Questions and answers

- Agents can read back a card they showed you, so they update it without starting over, and a wrong tool call now tells them what was wrong with an example of the right one.
- The waiting line is a count that opens that group. Agents read the brief with daily_brief.
- A task waiting on you always comes with a way to answer it in Follow-up (Done, its options or your own words), including tasks saved by older versions, instead of only "Answer in chat".
- A Done check the agent answered without declaring Done isn't sent again. The row says Done not declared with its reason; Ask to finish again in the menu sends a new check in one click.
- When Paseo comes back after being unreachable, your answer leads the message to the agent, and Try now on a waiting answer responds at once even while Paseo is slow.
- Questions look the same in the chat and in the view, and take less room: lettered options, your note or own answer written inside the option, More context beside Send, and a link the question names shown once.
- A half-written answer to a question is kept: your pick, note or own answer and pasted images stay when the question leaves the screen and comes back, or after a reload, and the chat and the workspace view show the same draft.

### Repairs and PRs

- Turn off Summaries or Follow-up's cards in chats and nothing of them runs. Setup is one page, with each choice's cost. Review comments can be Fix only (people write every GitHub comment) or Off. AI priority starts off on new installs.
- Shipping PRs has Workflows: named bundles of tool, merge method, review and fixes. Each repo picks one; new repos get one by rule (your own vs the rest). Existing settings carry over unchanged. Agent changes report only what changed.
- Setup and Settings → Chats & display now show Send to Paseo: see each PR's workspace and what it needs on GitHub and Graphite. Install it in one click, then pair Chrome; Follow-up shows each step's state.
- A waiting task names the agent it waits on while that agent is running, next to its PR or re-check date.
- A workspace moved to another host with Transfer keeps its Follow-up tasks (timed ones too), linked items and PRs; the old host says where they went instead of "Didn't go out". A copy brings the links.

### Agents and tools

- Agents spend fewer tokens on Follow-up: its tool descriptions and instructions are a third smaller, no bookkeeping reminder after a turn that only answered, a chat question takes one call, and the first call no longer fails.
- Dispatch and Compass each have one switch at the top of their settings tab. Off turns the whole feature off: nothing runs, nothing shows, and its settings wait for you.

### Setup, Settings and updates

- Follow-up has its own language setting (Same as Paseo, or a language it ships). Agents read and set it with display_settings and set_display; Settings shows it once a second language ships.
- After an update, What's new shows the new version's notes and opens by itself, without reloading the app.
- Agents can update a task by its id without repeating its title, and a refused task update shows them a correct example.

### More

- Every "working" spinner now turns in step, at the same angle as the others, instead of each at its own point in the turn.
- The Working filter shows every workspace with an agent at work, including ones that also need you; its count matches. Each workspace is still one row in the list.

### Fixes

- A card an agent shows, a question it asks you, or one you ask in chat now shows in the chat as a live card that opens it in Follow-up (the workspace view's reader); its follow-on calls fold into it.
- A PR in a repository you can't merge in (read-only or triage access) no longer asks you to merge it or add reviewers. Its row says it waits on the repository's maintainers.
- Going Back, or switching workspaces with Workspace Switcher, no longer hides Follow-up for a moment: the header button, pill, sidebar view, Home and the workspace view draw at once with what they showed, then update.
- A "Nothing needed" line in the chat stays that one quiet line after you send the next message. It no longer turns into a card that says "You replied".
- Follow-up uses far less data on slow connections: a change in a busy workspace sends only what changed, and opening the app no longer downloads every agent's details.
- A fresh install no longer spends your Claude usage in a burst: Auto-send acts only on problems that show up after it is on, Follow-up's background AI work has an hourly budget, and Summaries and repairs go out a few an hour.
- A repair that reports back no longer gets an extra bookkeeping step at the end of its turn, and that step is much shorter when it does run.
- Answering a question on a phone no longer blanks the Follow-up tab, and an item Follow-up can't draw now leaves out just its row, not the whole view.
- A workspace that needs you while its agents are still working now says both: its Needs you row shows how many agents are running.
- A workspace's Chat section no longer spins forever for a closed agent with no saved chat; it says there is none.
- Setup no longer pops up again on the phone after it was finished or closed: a finished setup stays finished, Close holds on every device, and the app waits for its saved state before deciding.
- Needs you no longer says part of a PR waits on a person after that conflict, review or check is already fixed, and an agent can take back a part it flagged by mistake.
- A click on a question row's title opens it instead of answering it, phone options are easier to tap, and picking an option no longer blanks Home. "All pull requests, base to top" now reads "See all pull requests".
- Answer options are one compact list everywhere, tightest on phones, every consequence whole in the workspace view. On a phone, long answer lists no longer pin over the question; only Send stays pinned. Wide stacked answers stop at 720 px.
- Home and the sidebar view list a workspace once: a pinned workspace with a queued repair and a question no longer shows as two rows; its one row says "1 repair queued".
- Needs you no longer keeps showing a row that's already gone, such as a Deferred message not sent after Defer cleared it, and pressing a row that's gone now says so and refreshes the list instead of doing nothing.
- Put in the message box and Copy no longer mark a question answered. It stays open until you send the message, then counts as your pick.
- A chat message no longer marks an agent's card answered or done. Every card (questions, Actions, Reviews) has Reply, and settles only on Done, your Reply, or the agent recording that your message answered it.
- A finished workspace no longer shows "Send 1 task" with nothing to press. It shows Ready to finish with Ask to finish; with the main agent closed, it says so, the button opens it again, and Agents reads closed, not idle.
- Catch up works on the Android app again: its cards, question cards included, draw instead of "This card couldn't be shown", and one card that fails shows one line with Skip while the rest of the deck works.
- Home: a pinned update's Read button no longer draws over the row's time. The title and line now leave room for it.
- Fixed: an open question no longer drops out of Needs you while another agent works or is in Later, a question you put off is never offered through a linked card, and a removed question's old options never come back.
- A Needs-you card that only pointed at an open question ("Waiting on your answer to Q30") now shows that question itself, in the card's place.

</details>

## 2.6.1 (2026-12-05)

One fix for 2.6.0.

- **No more "Stop hook error occurred" under your agents' messages.** Follow-up's turn-end reminders now reach the agent quietly, never cut into your next message, and never pause the workspace as if you had stopped the agent.

<details><summary>Full changelog since 2.6.0</summary>

### Fixes

- Follow-up's turn-end reminders no longer show "Stop hook error occurred" in the chat, cut into your next message, or pause the workspace as if you stopped the agent.

</details>

## 2.6.0 (2026-12-01)

A new workspace view, a redesigned sidebar, agents that show you their work, and lots of fixes.

- **Clicking a workspace in the sidebar opens its new workspace view**, with all you need to run it: PRs and checks, what needs you, each agent's chat with a reply box, your questions, tasks and activity.

![The workspace view in its own tab: the workspace's PRs and their progress, a question waiting in Needs you, and the main agent's chat](https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/7790cf60072ca6a2c802761eca7a5d1299d13f63/docs/screenshots/follow-up-notes-260-view.png#1120x512)

- **The sidebar got a redesign.** It looks like Paseo's own list, with your pins on top and status counts you tap to filter.

![Follow-up as Paseo's sidebar: status counts under the filter, the Overseer and two pinned workspaces on top, then Needs you](https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/1e525ee3ebf415c5c8f173dc883326bdaff5bdc6/docs/screenshots/follow-up-notes-260-sidebar.png#321x380)

- **Agents can show you things.** Screenshots, benchmarks, tables or a report show up as cards in the workspace view, by the question they're about.

![An agent's card in the workspace view: before and after latency as bars for p50, p95 and p99, a table of endpoints with the change, and a link to a flame graph](https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/ea45a1394e99759323d7015e7f35810f51f8ad85/docs/screenshots/follow-up-notes-260-cards.png#550x441)

- **Works with the Progress plugin.** Its runs show on the agent's line, and their questions and stuck tickets land in Needs you, answerable right there.
- **Ask an agent something** from the panel or Home, or with /ask in its chat; the answer stays in Your questions. Rest the pointer on an agent's line for its latest steps.
- **Works with any agent Paseo runs**, and repairs reach agents Paseo put to sleep.

Agent cards, questions you ask in chat and Follow-up beside the chat can each be turned off in Settings.

<details><summary>Full changelog since 2.5.1</summary>

### Home and Needs you

- What an agent shows sits in the workspace view under its own title: a question's evidence right under Needs you, the rest after your questions. Each one folds, can be opened large, kept or removed with Undo.
- Rest the pointer on an agent's line in the panel or on Home to see what it is doing right now: its current steps, its latest reply and any permission waiting on you. On a phone, tap the line.
- Double-click a workspace in Home to open its chat, including from search results.
- Answering is instant: send, copy or put an answer in chat and the question leaves Needs you, with every count. If the send fails, it comes back with your pick, words and images, the reason, and Retry.
- Runs of the Progress plugin show in Follow-up: the agent line reads the Progress ticket and count, and Progress questions and stuck tickets appear in Needs you, answerable from there.
- Progress questions answer from Home, the panel, Catch up and the phone with Progress's own reply, and Copy gives that same reply.
- Follow-up's pill leaves Progress questions to Progress's own pill while Progress is on, and Activity shows when a Progress run started and finished.
- A one-time line on Home says Progress runs now show here, and Settings → Agents says which plugin's question setting applies to which questions.
- Every section of the workspace panel now collapses, like Agent's tasks, Needs you included.
- The sidebar view and Home each remember their own sort, so the sidebar can show Recent while Home shows Priority. Your current sort stays on both until you change one.
- The sidebar view looks and works like Paseo's sidebar: your Paseo pins are a Pinned section on top, with the Overseer first, and each row adds Follow-up's line under the title.
- Home and the sidebar view share one Display menu: group by status, project or nothing, sort, show the branch name as the title, pick what each row shows, and filter by project or label.
- The sidebar view shows a small row of status counts under the filter bar, like "12 Needs you" and "4 Working". Tap one to show only that status, tap it again to show everything.
- Home's status counts now match the list when a Project or Labels filter is on.
- Every running workspace says what each agent is working on and what it's doing now, on Home and at the top of the panel: "Capping the retry gap 2 of 4 · working 6m".
- A first install opens a welcome popup with what Follow-up does and a Set up button, and setup now runs inside it. Close it any time: Home shows Finish setup, which opens it again where you left off.
- One workspace view in Home's pane, the right side panel and a new main-area tab, laid out from its width (one to three columns). Each agent's Chat section and the reply box sit together, read without waking the agent.
- Opening a workspace from Follow-up's sidebar list opens its view or its main agent's chat (Settings → Inbox & display → Opening from the sidebar and Home); Cmd/Ctrl-click opens the other.
- Permissions appear in Needs you with Allow and Deny; amber now marks only what needs you, and section help sits behind a ? icon.
- Your questions: ask an agent from the panel or Home, or type /ask in its chat, and the answer stays with Done, Reply and Make a task for 30 days.
- An answer you haven't read shows in Needs you and Catch up. When the agent answers in its chat instead, Follow-up keeps its reply as the answer.
- An agent you unarchive and talk to again shows up in Follow-up again: its workspace is followed again, a Done workspace goes back to working when you give it new work, and its questions and decisions reach Needs you.
- When a workspace has an open question, its row, the pill and the pill's popover lead with the question instead of a merged PR, and Sign off steps back below it.
- Home rows say it once: no chip repeats the row's word ("Asks you" beside Question, "Approved" beside Merged), and in a narrow Home the line keeps its words while a failing check's chip stays whole.
- On a phone, Home's status counts wrap onto a second line when they don't fit, so the last one is never cut off at the edge. The Later choices in the pill wrap the same way.
- Agent text shows its formatting everywhere: questions and their titles, agent replies in Needs you, Activity notes, card and PR titles read code and bold instead of raw backticks and asterisks.
- Menus and popovers stay visible above the sidebar footer and other app chrome, flip at window edges, and scroll when space is tight.
- The Overseer on Home shows its recent conversation even while it's resting, read from its saved transcript, the same way an agent's chat shows in the workspace view. It is never woken just to show it.
- The agent peek on Home and in the panel now closes once your pointer is off the line and the peek. Before, it could stay open until you pressed Esc or clicked somewhere else.
- Later is named in Home's item pane at every width, and Catch up's key hint is one quiet "S keys".
- "Needs you" stays on one line in the messages strip, and Merge's blockers read as a plain list ("A missing approval, failed required checks").
- The reply box under Chat keeps your draft per agent through folds, leaving and reloads. On Paseo 0.16 and later its words are the agent's own composer draft, so the chat tab shows the same text; pasted images stay in the box.
- Opening Follow-up asks the server for less: settings, usage and your Linear queue are each read once when Home opens, not two or three times.
- Opening Home, Catch up, Settings or a chat is faster: Follow-up works out what needs you once per change instead of once for every place that shows it.
- Long lists open in pages now. Show all on Activity, tasks, pull requests and the long lists in Home, Settings and What's new shows 25 at a time with Previous and Next, instead of drawing every row and stretching the sidebar.
- Searching a list still finds matches on every page.
- Typing in Home's search keeps up with you: each key shows at once, and only the results whose highlight changed are drawn again.
- A workspace's Follow-up view opens at once, even in a big workspace: it shows what Follow-up already knows right away and fills in the rest, like task notes, in place a moment later.
- Open chat from the workspace view's More menu (Home's pane and the side panel) and the tab's Open chat now dock Follow-up in the side panel beside the chat, like Home's Enter. Before, they opened the chat alone.
- Settings → Inbox & display → Show Follow-up beside the chat: turn it off to open just the chat.

### Questions and answers

- Agents show you what they want you to see right in the workspace view: before and after renders, options side by side, benchmarks, a test matrix, migration steps or a report. It reads on phones too and stays current.
- A question can point at what it is about, so the evidence sits right under it.
- A question you ask an agent in its chat now lands in Your questions by itself: the agent puts it there before it starts answering, and its answer is kept with it.
- The chat shows one quiet line, "Added to Your questions". An answer that arrives while you're looking at that chat counts as read; otherwise it counts once you write in that chat again.
- On the card, a chat answer shows its first 3 lines, with Read all for the rest.
- Brief cards wait until their agent is loaded again, and outdated cards are dropped while waiting.
- Agent status keeps recent history visible in busy workspaces with many withdrawn or removed questions and cancelled or superseded messages. Closed PRs are included in paged history too.
- With a Codex agent, an answer Follow-up keeps from its chat is the whole final reply, without a stray line at the top.
- A question you ask in an agent's chat shows on Your questions without a leading "Also," or similar.
- Recent workspace history stays visible even when current tasks and questions carry long notes. Complete evidence stays available a page at a time.
- Activity shows an answer still on its way as "Sending · <answer>", without a "took" time.
- Question titles start with a capital letter, and a question shows one age everywhere: its row, Catch up and its card agree. On a phone or a narrow panel the age moves under the title so the title keeps its width.
- Enter in Follow-up's reply and answer boxes now works like Paseo's message box: on desktop it sends and Shift+Enter adds a line, or, if Paseo is set to send with ⌘↵, only ⌘↵ (Ctrl+Enter elsewhere) sends.
- The brief card drops lines that only say where it came from, such as "Stated by the agent". A line that says where to act stays, and on phones it shows under the header with no ⓘ to tap.
- Your questions is more compact: Add image and Send are small icons inside the ask field, and the note about where answers land sits behind a ? beside the title.
- More context matches: Add image is an icon inside its field, and its note about what happens while the agent answers sits behind a ? beside its title.
- The agent card in the workspace view has one header line: the agent and its state on the left, the chat's help, fold and open buttons on the right.
- An image you open from an agent's card now covers the whole window, above the other cards, with Previous and Next at the bottom. Before, in the two-column view it opened under the next column's cards, shifted and cropped.
- Agent cards and questions you ask in chat can be turned off in Settings → Agents → Questions. Off, agents aren't given the tool or told about it.
- A numbered or bulleted list in a question now puts each item's words right after its number, not halfway across the card.

### Repairs and PRs

- Repairs now go out on their own to any agent you messaged in the last 3 days, even one Paseo has put to sleep. Before, most repairs waited because the agent had been idle for an hour.
- At most 2 repairs run at once across your workspaces, so waking agents never overloads Paseo. The rest go out as those finish. Change both in Settings → Following → Advanced.
- A closed pull request now counts as done everywhere: it sits with finished work, fills the progress bar in a muted tone, and the counts say how many merged and how many closed.
- Codex agents get Follow-up's end-of-turn reminders before you approve its hooks in Codex's /hooks: they come as a message after the turn. Setup's checks say how to approve the hooks.
- In a short window, such as a phone turned sideways, a dialog's buttons stay on screen. Open on GitHub, Turn on, Rename and Send to agent sit under the content, which scrolls.
- Dispatch sends a GitHub issue or PR to the project that has its repository, and asks when none does, instead of guessing the last project you used.
- Dispatch shows the workspace already working on a GitHub issue or link you paste.
- The Auto-send switch has one name everywhere, and Settings says the default is for new workspaces.
- A PR whose required checks never started says "Checks not started" instead of "Waiting on CI".
- Scheduled check-backs and requested checks results now arrive after an hour idle, even when Paseo has unloaded the agent. Archived workspaces and agents still cancel delivery.
- A workspace waiting on a person says what part waits, such as part of the conflicts on a pull request, instead of repeating "waits on a person".
- The pull request chip counts every PR with failing checks, including one whose latest GitHub read was incomplete.
- Agent lines and pull request rows share the same status words and name the repository for PRs outside the workspace’s own repository.
- Internal: CI's scale check is steadier.

### The Overseer and AI priority

- Every helper and agent feature now works with any agent provider Paseo runs, not only Claude Code and Codex. With only Pi or OpenCode you get AI priority, Compass, Summaries' linked items, turn-end reminders and waiting for long commands.

### Providers and helper agents

- Setup lists only the providers you have or use, never Claude and Codex as missing.
- Settings → Agents → Show Progress runs turns it off.

### Agents and tools

- When a workspace is still archived, an agent's tools tell it so and what to do instead of quietly doing nothing.
- An agent that calls a Follow-up action from the command line where it can't run is now told why and where to run it, instead of "Unknown tool".
- Agents load far fewer of Follow-up's tools: each gets what its role uses and looks up the rest, so a main agent's tool list is about a quarter of its old size.
- Background jobs reliably report their result after the agent’s shell closes, including on Codex and the desktop app.

### Setup, Settings and updates

- The plugin listing keeps requirements and setup guidance without repeating installation instructions.
- The workspace view has one settings gear; Follow-up settings is also in its More menu.
- On a phone, Settings scrolls the tab you're on into view instead of leaving it cut off at the edge.
- Settings reads more plainly: the Compass warning says why in everyday words, and a few labels and notes were tidied.
- Agents can update a task by the short start of its id, and a wrong id now lists the open tasks to pick from instead of a dead end.
- What's new is wider on desktop, so screenshots in the notes are easier to read. It still fits small windows, and phones keep the full-width sheet.
- Progress 1.19 runs show correctly: when Progress rewrites its run file to keep only a job's latest report, Follow-up reads the new file again instead of losing the update.
- A release candidate now opens What's new with its version's notes, as a stable release does. Betas stay quiet.

### Performance

- Agents spend less of their context on Follow-up: its instructions are given once per session, not again after every compaction, every resume or, on Codex, every turn.
- Opening a workspace's Follow-up panel downloads its details once instead of two or three times, so a phone does much less work in the seconds after it opens.

### Phone

- Before and after images compare at a glance on a phone: one switch flips them in place, or press and hold the image.
- Dispatch on a phone asks for the project above the actions.
- On a phone, tapping an agent line in the side panel opens what the agent is doing, as it does elsewhere, instead of only selecting it.
- Catch up's button says what it counts ("Catch up · 6 asks"), and on a phone its bottom bar names each move.
- On a phone, Report an issue keeps Cancel and Send pinned at the bottom instead of below the fold.
- Rotating a phone or tablet, or resizing a window past the phone width, keeps open sheets and typed drafts instead of closing and clearing them.

### More

- You can see at a glance whether it is still current: a live dot while the agent works, an amber note when it stopped, and a thin edge on rows that just changed.
- Typing `/` in an agent's reply box lists that agent's commands and skills, like Paseo's own composer. Use the arrow keys and Enter or Tab to pick one, or Esc to close the list.
- Agents on Copilot, Cursor, Kimi, Kiro and other ACP agents now get Follow-up's instructions too.
- In Paseo's desktop app, a localhost link (such as http://localhost:8787) opens in Paseo's own browser, in its workspace, so it reaches pages served on the machine your agents run on. Other links still open in your browser.
- A collapsed section still shows its count and a short line, and stays as you left it on this device.
- Report a bug about a workspace from its ⋯ menu. The agent that files it looks at that workspace to diagnose, and the public issue gets only counts and states, never names or text.
- Pin to top and Unpin are in each row's menu, and the Running group is now called Working.
- Agents can name what they're working on, with the steps before and after it, when they sync. Nothing is shown when they haven't, and the line costs no AI.
- Internal test cleanup waits for Compass reads to finish.
- Disabled actions look disabled; "which project?" is muted.
- A project that isn't a Git repo starts in its folder.
- Bold around inline code at the start of a bullet now reads bold, not wrapped in asterisks.
- Codex agents are now reminded to say what they need from you when a turn ends, the same as Claude Code agents.
- A button you can't press yet is grey instead of a faded green, and drops its keyboard hint.
- Report a bug and Report an issue are one name: Report an issue.
- Recent steps shows agent replies and your messages as formatted text: inline code, bold and italics, links, lists, quotes and code blocks, instead of raw Markdown marks.
- Chat has a steady height and scrolls inside: it stays on the newest step (Latest takes you back if you scrolled up), Show earlier messages reads further back without waking the agent, and Show more opens a long message in place.
- Chat's header has a button that opens the agent's own chat tab. Beside that agent's chat, the side panel leaves Chat out, since the chat is already on screen.
- The reply box grows with what you write, then scrolls; on desktop you can also drag it taller.
- Reporting a bug about a busy workspace works again: the agent gets a short view of that workspace (open work in full, finished work as the newest few and a count) instead of a reply too big to read.
- While a workspace's Follow-up tab is showing, the side panel shows one line (its title and "Showing in the tab") instead of a second copy of the view. Behind another tab, the panel shows the full view.
- Typing `/` in a reply box no longer stretches the chat card: the command list now floats over the chat just above the box (or below it when there's no room above), and the box keeps its place and its keys.
- `/` now works mid-message too, after a space or a new line, as in Paseo's own composer: it lists the agent's skills, and picking one replaces just that word and keeps the rest of your message.
- Code in agent text draws in a monospace font on Linux, where it could fall back to a proportional one.
- What an agent shows you in the workspace view has a small ? beside its ⋯ menu. Hover or tap it to see which agent made it and that Remove in the ⋯ menu takes it away.
- Images you attach to a reply and New's dialog open the same way, at the top of the page.
- When Follow-up can't reach Paseo, its log and Report an issue's diagnostics now say why instead of "unreachable" or "unknown".

### Fixes

- An agent that asked through Progress, or only updated its Progress run, no longer gets the turn-end reminder.
- The larger view no longer fails when Spec, agent and recovery is open.
- A row that waits on someone else now says who: Reviewer or Person, instead of Blocked.
- An image attached to a message now shows as a small thumbnail in Chat, Recent steps, Your questions and every other place Follow-up shows an agent's or your words, instead of a raw image link. Click it to see it larger.
- When the image is no longer on the host, or comes from the web, it shows as a quiet "Image" chip; a web image opens in your browser instead of loading by itself.
- Waiting for checks no longer reports a result right after a push from the previous commit, or before the new commit's checks start. When a repository runs no checks, it says so.
- Done no longer waits for the agent to explain why a pull request was closed.
- When an agent compacts its conversation, Follow-up no longer marks it finished or replaces its last ask. The ask stays open as it was.
- A suggested project no longer flips after Paseo starts.
- The amber mark on blocking rows is one per row, so two asks side by side no longer read as one bracket; the sidebar view's group heads match Home's, and the Overseer row has one subtitle everywhere.
- On a phone, the keyboard no longer covers what you're typing: the Overseer's reply box, Home, the workspace panel and Settings move up above it, like Paseo's own message box.
- With another plugin that asks you questions, an agent no longer asks the same decision again as a Follow-up card at the end of its turn.
- A waiting task's line no longer repeats what it waits for when its title already says it.
- A question in the chat now shows its note, links and task, the same as in the panel.
- Recent steps is now called Chat, and it no longer collapses and loads again: folding, unfolding and the card moving column keep the messages on screen and refresh them quietly.
- Reporting an issue through an agent no longer files the same report twice. A repeat points at the issue already filed, and a lost answer from GitHub is checked before anyone is told nothing was filed.
- Answering, dismissing or scheduling through an agent no longer returns the whole workspace's history.
- On a phone with a large font size, Home's search hint no longer breaks onto a cut-off second line. A field too narrow for its hint shows a shorter one, like "Search or ask".
- Opening a workspace on its agent's chat now docks Follow-up in the side panel beside it, from the sidebar list and from Home. Home no longer opens a second Follow-up tab next to the chat.
- Filtering the sidebar now shows the same results as Home's search: one list, closest match first, archived workspaces included.
- A repair the agent is already working on now says "Sent", and the line above the repairs names the agent once instead of repeating its name on every row.
- An agent that asks you something through another plugin's question tool is no longer told to sync Follow-up for that turn on providers without Follow-up's hook.
- Waiting for checks no longer reports on a commit you already replaced. A result that waited for the agent's turn to end is dropped if a newer commit was pushed meanwhile, and the wait carries on to the new one.
- Follow-up stays quieter while you read: it no longer resends whole workspaces every time it checks your pull requests, so taps and scrolling no longer stutter when a check lands, most of all on phones and in big workspaces.
- Busy workspaces load faster: the app no longer downloads a workspace's whole question and message history to draw it.
- Picking or closing a question in Needs you no longer redraws the whole workspace view on the desktop: only the card you touched changes.
- A card in the workspace view that can't be drawn now shows "This card couldn't be shown" with the reason, and the rest of the view keeps working, instead of the whole Follow-up tab failing on a phone.
- Follow-up now connects when Paseo listens on a socket path, so answers and repairs no longer stay queued as "Paseo unreachable".

</details>

## 2.5.1 (2026-11-28)

One fix for 2.5.0.

- **Follow-up keeps working with Tailscale on.** With Tailscale on, Paseo listens on more than one address and Follow-up's tools failed to connect. Follow-up now uses Paseo's main address.

<details><summary>Full changelog since 2.5.0</summary>

### Fixes

- Fixed Follow-up’s tools failing after turning on Tailscale in Paseo. Follow-up now connects to the main address when the host listens on several addresses.

</details>

## 2.5.0 (2026-11-26)

Send a task at the time you pick, and read every release in one scroll.

- **Tasks can go out at a set time.** Pick At a time in Send on a schedule, or let an agent set its own check-back. The task reaches the agent once at that time, even with Auto-send off.
- **What's new is one scroll, like Paseo's.** Every version newest first, with its date and an Installed tag on yours. Nothing to open, and each version's full changelog is one click away on GitHub.

<details><summary>Full changelog since 2.4.2</summary>

### Repairs and PRs

- A task can be sent to its agent at a time: pick At a time in Send on a schedule, or let an agent set its own check-back. It arrives once at that time, even with Auto-send off.

### Setup, Settings and updates

- What's new is one scroll: every version's changes, newest first, with its date and an Installed tag on yours. Nothing to open, and each version's full changelog is one click away on GitHub.

</details>

## 2.4.2 (2026-11-26)

A shorter, current plugin page.

- **The plugin page says what Follow-up is today:** one inbox for every agent, what it does, how to install it, and a link to what it reads and writes.

<details><summary>Full changelog since 2.4.1</summary>

### More

- The plugin page is short and current: what Follow-up does today, how to install it, and a link to what it reads and writes.

</details>

## 2.4.1 (2026-11-26)

Two fixes for 2.4.0.

- **The search key always lands in the search.** Holding it a moment or typing before Home has drawn no longer leaves the cursor outside Home's search, and what you type goes into it.
- **What's new shows its bold.** The bold leads in release notes now reach the app, on desktop and on the phone.

<details><summary>Full changelog since 2.4.0</summary>

### Home and Needs you

- The search key now always puts the cursor in Home's search, even when you hold it a moment or start typing before Home has drawn. What you type goes into the search.

### Setup, Settings and updates

- What's new shows the bold in release notes. 2.4.0's fix dropped it on the way to the app.

</details>

## 2.4.0 (2026-11-26)

Start new work in one step, rank it by what the people you follow ask for, and use Follow-up with any agent provider, GitHub or not.

- **Dispatch starts new work** from a Linear issue, a link or a sentence: Follow-up makes the workspace, starts the agent and tracks it. Agents and the Overseer can start work too once you agree.
- **Compass ranks by what matters to your team.** Pick the people and sources whose words set your priorities. AI priority ranks by them, and the morning brief shows what moved in your Linear queue.
- **Any provider, GitHub optional:** agents on OpenCode, Pi, Copilot, Cursor and more get Follow-up's tools, and everything but the PR features works without the GitHub CLI.
- **PR statistics** show who opens, merges and reviews PRs, and how long PRs wait for a first review, for the repositories you turn on.
- **Setup fits your machine:** it skips what you can't use, shows each helper agent on one line, and its tour covers Dispatch.
- **Paste or drop images** into replies, Dispatch and the Overseer. Agents wait for CI without polling GitHub, and tasks come due on their own. Plus many smaller fixes.

<details><summary>Full changelog since 2.3.0</summary>

### Dispatch

- Dispatch: start work from your Linear issues, a pasted link or a sentence. Pick an action (Create PR, Plan as artifact, Investigate and more) and Follow-up creates the workspace, starts the agent and tracks it.
- Open Dispatch from Home's button, the sidebar's Dispatch row, ⌘K (typing "new" finds it too), or its key from anywhere: ⌘⇧N in the desktop app, ⌘⇧O in a browser tab (Settings → Display).
- Agents can start new work for you from a Linear issue, a GitHub issue or PR, a link or a sentence: they show what they would start and where, and start it only once you agree. A start can be undone for 10 minutes.
- The Overseer now starts new workspaces the way Dispatch does, so it picks the project your team's work usually goes to and says why.
- Home shows what Dispatch just started, with Undo for 10 minutes.
- In Dispatch's text box, Shift+Enter starts a new line, and the arrow keys move through a task of more than one line. Search all of Linear runs from its row.
- Dispatch's text box is the main element now: wide, at the top, and it grows as you write.
- Dispatch suggests only issues you could start. An issue another workspace already has, linked or with a PR that names it, folds into one row at the end of My issues, and Enter there opens that workspace.
- Settings → Dispatch: reorder, hide or reset its actions, pick which project each Linear team's work goes to, and set the base branch per project.
- Settings → Agents → Dispatch picks the agent Dispatch starts; it's the Overseer's until you choose one.
- The sidebar's Dispatch row is optional: switch it off in Settings → Dispatch. Dispatch stays on Home, in Command-K and on its key.
- Settings → Dispatch suggests hiding Paseo's own New workspace row, since Dispatch starts workspaces too.
- A new agent's first message is short: the issue, a line to read all of it itself, what to do, and your own words. Neither Dispatch nor the Overseer pastes the issue's description into it any more.
- Dispatch's first message to the agent no longer repeats your words, and branch names end on a whole word.
- Typing in Dispatch no longer makes the preview flicker, and a project or agent you picked stays while you type.
- On a phone, Dispatch's other actions wrap instead of cutting off their names.
- The Overseer starts only the issues you approved: picking Skip for one decision on its card keeps that issue from starting.

### Compass and the morning brief

- Compass: pick the people whose words set your priorities, like your product lead's DM. Each workday morning Follow-up notes what they asked for, in their words, and AI priority ranks by it.
- Settings → Compass is one list of everything that sets your priorities, the people you follow and your Linear queue, chat, calendar, mail and review requests, each with its role.
- Settings → Compass reads as one list: every source and built-in input has the same row, Add a source sits right under your sources, and Connections no longer repeats a row's failure.
- Compass reads more than chat: a doc or a notes file on this machine, a Linear project or milestone, a GitHub label or milestone, and your calendar's meetings, which date the work they match. Trackers and calendars need no model.
- A Compass source can read everyone in a team or customer channel, the newest 40 messages each read, and your reading notes can narrow it.
- Tell Compass how to read each source in your own words ("P0 means today"), and teach it your names for things with a glossary. Agents can set it up for you too.
- Compass also reads during the day while Follow-up is open: every 2 hours by default, or set it in Settings → Compass → When. The Overseer now knows what Compass heard.
- Compass on screen: the panel's new Why it matters shows where AI priority ranks the workspace and the notes behind it, with the quote, who said it and until when.
- From a Compass note you can open the message, ask the Overseer about it, tell the workspace's agent, change its date, move it or unpin it. An agent can pin a note in your words.
- Home's reason line and Catch up show a workspace's Compass note with the compass glyph.
- When someone you follow in Compass says an issue nobody has started is urgent, it shows in Needs you as "Nobody's on it", beside issues raised in your Linear queue. Less urgent ones sort first in Dispatch, with who asked.
- This week's plan comes from Compass: give a source Posts the plan and the newest plan they share is picked up as soon as Compass reads it, with how many items have no issue. Find it for me's person and channels move over on their own.
- In Settings → Compass, pick where this week's plan comes from. Find it for me looks for the newest artifact link from the person and channels you pick, or paste a link, or turn it off.
- When no plan shows up this week, the brief keeps last week's and says so, with a field to paste the new link.
- This week's plan is read and never changed: Follow-up now refuses any attempt to publish, edit or delete the plan, whatever the plan's text says.
- The morning brief shows what moved in your Linear queue since you last read it: new urgent issues, raises, due dates that moved, and issues that left. Urgent issues with no workspace come with Create PR and Plan right there.
- The morning brief says what Compass heard since you last looked, in the same "Since" block as your Linear queue, and Home's brief line says who it heard from.
- Follow-up reads your whole Linear queue every workday morning, not just the 75 newest issues, and tracks what changed: raised from Low to High, new and urgent, a due date moved, or left your queue and why.
- AI priority weighs what changed in your Linear queue, and an urgent or newly raised issue with no workspace shows as not started.
- Choose which Linear states count as your queue, when the morning sweep runs, your time zone and your workdays. Agents can change these too.
- The morning sweep and AI priority's hours follow your own time zone and its usual working week. Agents can read the queue and sweep it.
- "47 issues by priority" opens your whole queue, grouped by priority, with No workspace and Changed filters and Start… on every issue.
- Your Linear queue shows who opened each issue and how long ago, or "opened by you" for your own. Hover for the exact date and time.
- An issue raised to Urgent or High that has no workspace shows in Needs you until you start it or remove it.
- A raised issue that already has a PR in a workspace no longer shows in Needs you.
- Settings → Compass now lists every source the brief reads: your issue tracker, chat, calendar, GitHub and Paseo, each with what it adds and whether it's working. Mail is there too, off until you turn it on.
- The brief now reads today's meetings, and you can pick how far back it reads chat (24, 48 or 72 hours). Agents can turn sources on and off too.
- A source that failed says why and offers Retry. One that needs a sign-in tells you where to sign in.
- A server the morning brief doesn't know can still feed it: turn on Ask for it in Settings → Compass → Sources. Preview what it would find first, then turn it on.
- Ask uses a fast model to pick a few read-only lookups each morning and sums up what needs you. Every lookup is checked first, and it never changes anything.
- Follow-up finds each source by the tools mcpproxy offers, so a renamed server still works. It only ever calls read-only tools.

### Any provider, GitHub optional

- Follow-up now works when your agents run on OpenCode, Pi, Copilot, Cursor or any other provider Paseo supports, not only Claude Code and Codex: they get Follow-up's tools, the Needs you call and, on Paseo 0.17, its instructions.
- Helper agents never default to a provider you don't have: with no Claude installed, summaries, AI priority and the Overseer run on what Paseo has. Settings → Agents says in one line what agents on other providers don't get.
- On a provider other than Claude or Codex, jobs that read other people's words no longer run there, and Settings → Agents says which.
- On Paseo 0.17, agents get Follow-up's standing instructions once, in their system prompt, so Codex agents no longer get them repeated with every message.
- On Paseo 0.17.2 and later, a message Paseo holds until the agent's turn ends reads "Queued", and a message that had to stop the agent's turn says so.
- A new agent in a project Follow-up follows by default now gets Follow-up's tools from its very first session, and starts a little faster.
- GitHub is now optional. Without the GitHub CLI, workspaces, Needs you, questions, Catch up, the Overseer, tasks and Compass all work, and setup offers GitHub instead of failing.
- Each GitHub feature (PR status, merge, reviewers, waiting for checks, PR stats) says in one line what's missing and how to turn it on. Installing and signing in is picked up without a restart.
- While GitHub is off, a workspace's Refresh checks for it again at once.
- Setup skips steps with nothing to set on your machine, says Follow-up works with every agent Paseo runs, waits for a provider still loading, shows each helper as one line with Change, and its tour shows Dispatch.

### Home and Needs you

- The search shortcut (⌘⇧K by default), ⌘K "Follow-up: Search" and / now always put the cursor in Home's search, also from Catch up, PR stats or Settings, while Home is still loading, and when you opened Home before.
- On Paseo 0.17.1 or newer, Done shows as a green badge on the workspace's sidebar row instead of a label, with its own switch in the sidebar's Show menu.
- Archive a workspace from its row menu. It asks first and says what archiving does to that workspace, such as uncommitted changes in its worktree being lost.
- The row menu no longer offers Copy PR link.
- A closed agent's real ask with nothing new for 3 days moves to a folded Older group under Needs you, out of the count. It comes back if the agent runs again.
- Needs you no longer lists closed agents' flags that ask nothing, or flags from archived workspaces.
- The chat's "No ask stated" card now points at what Needs you is waiting on instead.
- An ask shows once in Needs you: when the agent's note at the end of its turn is about a blocked task, it folds into that task's card instead of sitting beside it.
- A blocked task that needs you to do something, not decide, now has a Done button instead of asking you to write a decision.
- Done on an action card is one click everywhere: the panel, Home and the chat card show one Done button, with Add note and Reply instead beside it, instead of an option to pick and then Send.
- On an action card, Sign off shows ✕ instead of ✓ and is never the main button, because Done is what tells the agent. The card has no Q1 chip.
- On an action card, Add note and Reply instead fit beside Done in the narrow panel. Done keeps its Ctrl ⏎ hint where there's room, and Ctrl+Enter sends Done on the chat card too.
- Sign off & next and `/ok next` skip the rows Needs you no longer shows.
- Report an issue and Rename title with AI also open on the screen you're looking at.
- Home with nothing followed offers Dispatch on desktop too.

### Agent's tasks

- Tasks no longer sit forever as "Manual". Each task now says what moves it: waiting for its pull request, due because it merged or deployed, due because you answered the question it waited on, or a re-check date.
- When a task comes due, its agent is reminded at the end of its turn to do the check and close it, or to set a new re-check date. It is reminded at most twice, and nothing is closed for it.
- A due task the agent ignores twice shows as stale. Finished tasks are cleared from storage after 30 days.
- The workspace panel's Tasks card is now "Agent's tasks": one line by default ("6 open · 2 due · 1 stale"), amber only when the agent let a task go stale. Open it to see what moves each task, due ones first with the agent's note.
- The workspace panel's header line names the task the agent owes next, and question cards in the panel show the question before its context.
- In the workspace panel, the next message to the agent and the PR repairs in it have their own card, and finished tasks are listed in Activity.
- Polish in the workspace panel: stale tasks are a clearer amber in light mode, "in Activity" under the tasks is a link, the Questions tab counts only real questions, and a question without options just asks for your answer.
- Adding a task that looks like one already open no longer makes a second copy. The agent gets the open task's id and updates it, or says it really is a separate task. Repeating its own exact title updates that task.
- The Follow-up skill no longer tells agents that tasks are manual. It says what the tool says: a task comes due when its pull requests merge or deploy, or on its re-check date.
- A task waiting on your decision no longer shows a second card for a question you already have or answered. The task shows which question it waits on, and an extra card from before closes as "Already asked as Q1."

### Repairs and PRs

- What Follow-up sends the agent (conflicts, review comments, failed checks) now reads "repairs" everywhere: Messages, Needs you, Home, Activity, Settings. "Tasks" means only the agent's own to-do list.
- When an agent says part of a repair waits on a person, such as one review thread that needs the reviewer's call, that part shows in Needs you and on the workspace's Home row, with Open #N and Hand back to agent.
- Later messages tell the agent to leave a part that waits on a person and count only the threads it acts on. An agent that says it is already on it keeps the part.
- An agent can say it is already on a repair. Follow-up then waits for that work instead of sending the same items again, and it no longer shows as a failure.
- A review that keeps getting new comments no longer sends "do this" then "never mind" seconds later: the agent gets an update saying what is new, and only a review that is really gone reads "No longer needed".
- Repairs keep going out on their own when a subagent is stuck in an error or never goes idle, and older stuck or duplicate repairs tidy themselves up after the update.
- Agents wait for CI without polling GitHub: they ask Follow-up once and get one message when the checks finish, so your GitHub limit lasts longer.
- Activity says which PR changed on GitHub ("#12 changed on GitHub") instead of "1 repair updated on GitHub".
- Long stacks are easier to scan: the stack bar groups PRs instead of drawing a thin line, and the Pull requests list folds runs of PRs that are just in review, so the ones that need fixing stay in view.
- Home's PR chip and the panel's status line now show the worst PR in a workspace, so a failing PR further up a stack is never hidden behind a green check.
- Home's PR chip now counts the PRs with failed checks, the same number the panel's status line shows.
- A PR that holds a merge now says "checks failed", in the same words as the PR rows.
- On a phone, the stack bar is no longer a row of tiny tap targets. Tap the PR rows below it instead.
- Home and the workspace panel stay fast on stacks with hundreds of PRs.
- Add reviewers asks the people the row names in one click, with no sheet in between. Click it on several rows in a row: each one goes out, and the rows stay where they are.
- Send to Paseo can now show when a PR's agent is closed, instead of the PR looking like nobody owns it.
- Send to Paseo can color its button by how a PR's workspace is doing (needs you, working, ready to merge), using the same colors as Home.

### PR statistics

- PR statistics: see who opens, merges and reviews PRs, and how long PRs wait for a first review, per repository you turn on. Open it from Home's header icon or ⌘K "Follow-up: PR stats".
- Sort the PR statistics leaderboard by PRs opened, merged, wait for a first review, reviews given or review turnaround, for this week, last week, 30 or 90 days. A person opens their PRs and the reviews they gave.
- Turn PR statistics on per repository in Settings → Following → PR statistics. It reads GitHub slowly in the background, stops whenever GitHub's limit runs low, and stays on this machine.
- Turning on PR statistics works while your machine is busy: the cost estimate still loads, and if it can't, the dialog says why and still lets you turn them on.
- Refresh on the PR stats page and on a workspace reads right away even when the machine is busy; only background work waits.

### Images

- Paste or drop images into Dispatch, the Overseer, More context, question and brief answers, and reply boxes on desktop. They go to the agent with your words.
- Every field that takes images has an Add image button that opens your file picker on desktop and in the browser.
- Each attached image shows as a small thumbnail you can remove. Past six images or 5 MB, or for an agent that can't read images, the field says so before you send.
- Agents can attach image files too when they answer or start work for you.

### Fixes

- What's new shows the bold in release notes, and a version's one-line preview no longer shows markdown.
- Dispatch opens again after you visit Home a second time. It used to land on Home with nothing open.
- Asking the Overseer to start workspaces in chat works again, including "create workspaces for these" with several issues. It no longer asks you again on a card.
- Workspaces with very long stacks work again: PR status, Merge when ready and Add reviewers no longer fail with "Too big: expected array to have <=50 items" past 50 PRs.
- When Follow-up does hit one of its own limits, it says what didn't fit in a plain sentence instead of showing raw error data.
- With a row menu open, Enter no longer opens the selected workspace behind it.
- A workspace whose agent is working again no longer sits in Needs you as "Finished · No ask stated".
- Follow-up gives back memory more reliably once a busy stretch is over.

</details>

## 2.3.0 (2026-11-22)

Clear what doesn't need you, find the workspace you meant, and spend far less of GitHub's limit.

- **Dismiss anything in Needs you**, questions included, with the small × in its corner. Remove and Keep sit side by side, the agent isn't messaged, and Undo brings it back. A removed item returns by itself when something about it changes.
- **Search finds what you meant**, even typed on the wrong keyboard layout, in any language. Search from anywhere is now ⌘⇧K (Ctrl+Shift+K), since Paseo 0.17 uses ⌘/.
- **Ask for More context anywhere:** the panel, Home, the question dialog, the chat pill or your phone.
- **Repairs reach your main agent as soon as it's free**, even while its subagents keep working, and a waiting repair says what it's waiting for.
- **Far less of GitHub's limit:** Follow-up reads a PR in full only when something on it changed, and pauses its checks if the limit runs low.
- **Settings are tabs** on Follow-up's own settings page on Paseo 0.16 and later, and Home lists its keys when you press S. Plus many smaller fixes.

<details><summary>Full changelog since 2.2.0</summary>

### Home and Needs you

- Dismiss anything in Needs you with the small x in its corner: an agent's ask, a merge or reviewers ask, repairs waiting on you, and the rest. The agent isn't messaged, and Undo brings it back.
- On Home, Enter opens the selected workspace's chat however you picked it, including pressing Enter again right after a search. O does the same, as in Catch up.
- Press S on Home (or the keyboard button by settings) to see every Home key.
- Ask for more context on a question from the panel, Home, the question dialog, the chat pill or your phone, not only in Catch up. The answer shows on the question wherever you look at it.
- Search finds workspaces typed on the wrong keyboard layout, with a quiet hint and your text kept intact. Desktop uses physical keys; Hebrew and Russian also work on phones and pasted text.
- On Paseo 0.16 and later, Follow-up's settings categories (General, Following, Reviewers, Agents, Inbox & display) are Paseo's own tabs on the Follow-up settings page, and every Settings link opens the right one.
- When the agent says only a person can move something, such as a stale review the reviewer must re-review, Needs you shows it as that PR waiting on its reviewer, with Ask for re-review, instead of "The tasks didn't finish".
- Search from anywhere is now ⌘⇧K (Ctrl+Shift+K): Paseo 0.17 uses ⌘/ for its model picker. If you picked ⌘/, you’re moved to ⌘⇧K; change it in Settings → Display.

### Questions and answers

- A dismissed item comes back by itself when something about it changes, like a new push or a new failure. In Catch up, Shift+D dismisses any card.
- The card for a new agent or workspace stays after it's created and opens it.
- With Claude agents, the Done card and a question's number now show in the chat.
- When the limit runs low, Follow-up pauses its checks and leaves the rest to your agents. The Pull requests card says when it updates again.

### Repairs and PRs

- Repairs reach your main agent as soon as it's free, even while its subagents keep working.
- A waiting repair says what it's waiting for, like the main agent's turn, a permission prompt or Session Guard, and Send now still sends it the moment the main agent is free.
- Follow-up checks your PRs with a small fraction of GitHub's hourly limit, even with lots of PRs: it reads a PR in full only when something on it changed.

### Setup, Settings and updates

- The panel's Project settings button now opens Following.

### More

- Keep is where the keyboard lands, so pressing Enter twice never removes anything, and neither does a double-click on the x.
- Dismissing asks for a second click on the same spot, so a stray click doesn't dismiss anything. The first click turns the x into a small red Dismiss button; clicking elsewhere, Esc, or waiting a few seconds puts the x back.

### Fixes

- Dismiss a question that no longer matters. The agent isn't messaged, and Undo brings it back. In Catch up, Shift+D does it.
- Removing an item from Needs you now shows Remove and Keep side by side, so backing out is one obvious click.
- A removed item now says Removed everywhere you see it, on its card and in question history, matching the toast.
- Needs you no longer shows a repair that stopped mattering: once its PR merges or the problem is gone, it clears on its own.

</details>

## 2.2.0 (2026-11-18)

Catch up walks you through everything that needs you, one card at a time.

- **Start Catch up from Home or ⌘K.** On a phone, swipe left to skip a workspace or right to go back; Skip on the bar skips one card. On desktop, use the keyboard and queue beside the card.
- **Ask for More context** right on a card. Your workspace's agent explains it, and the card comes back with the answer. More context and Later open beside the card, above the bar on a phone.
- **Write your own answer in one step:** pick Something else, type, and send. Use Add note to explain a picked option.
- **See what's new after stable updates.** Turn off Show What's new after updates in Settings → General if you prefer. Home also announces every available stable version when Updates is set to Tell me.
- **Steadier answers:** your field and Send stay above the phone keyboard, and unconfirmed messages keep checking and retrying, including answers an older version gave up on. Plus many smaller fixes.
- Follow-up has a new icon.

<details><summary>Full changelog since 2.1.0</summary>

### Home and Needs you

- Catch up has a key for every move on desktop: A–H pick, W writes your own, ⌘↵ sends, J/K skip and go back, M asks for context, L later, O opens the chat, R the queue. S shows them all; X leaves.
- Catch up: once a question has an answer, Send to agent is on the move bar. More context and Later open right where you are, a sheet above the phone's bar or a popover on desktop, never below the card.
- Agents can ask the card's workspace main agent to explain it in plain words, and read what Catch up will show you next. The answer comes back on its own, with no waiting around.
- Catch up walks everything that needs you one card at a time, from Home's "Catch up · N" or ⌘K. Ask for more context and the deck moves on; that workspace comes back as your next card with the answer. Desktop shows the queue beside the card.
- On a phone the card follows your finger: drag left to skip the whole workspace (shown underneath), right to go back, or let go early and it springs back. Skip on the bar skips one card.
- Skip workspace, at the top right of the card beside the workspace name, skips every card of that workspace at once (Shift+J on desktop).
- More context asks the workspace's main agent, so its answer lands on the card.
- Catch up's Skip says what it skips ("Skip question", "Skip permission") and that the card comes back after the rest.
- On a phone, what you type and its Send button stay on screen. While you write an answer or a note, Sign off and the reply box step aside and the page scrolls the field above the keyboard.

### Questions and answers

- A note on a picked option opens with Add note and says which option it goes with.
- Answers that an older version gave up on go back to checking after the update.

### Repairs and PRs

- A message to a busy agent, or one Paseo kept refusing after a crash, now still reaches the agent: Follow-up checks the agent's chat more thoroughly and sends again when it isn't there.

### Setup, Settings and updates

- Follow-up has a new icon.
- What's new now opens after any update that brings new release notes, not only a major one. Betas still install quietly.
- Don't want it? Turn off Show What's new after updates in Settings → General. Release notes stay one tap away.

### Fixes

- Follow-up now sees a Graphite sign-in made with newer gt versions.
- Home now says when any new stable version is out, including minor and patch releases, if Updates is set to Tell me. Betas stay in Settings → General.
- Writing your own answer to a question is one step everywhere. Pick Something else, type, and send. The box no longer sits there as a note before you pick anything, in the panel, on Home or on a phone.
- An answer Follow-up couldn't confirm no longer ends as Failed and waits for you. It keeps checking the agent's chat and sends it again once the chat shows it never arrived.

</details>

## 2.1.0 (2026-11-17)

Answers reach the agent even when Paseo is busy, search is one key away, and artifact links have their real names.

- **Answers reach the agent on their own.** They wait in a queue and retry until they land, even while Paseo is busy or unreachable, without arriving twice. The card says when the next try is.
- **⌘/ opens Follow-up search from anywhere** (Ctrl+/ on Windows and Linux). Walk Home and the sidebar view with ↑/↓ or j/k, and Enter opens the chat.
- **Find things faster:** search inside a workspace's Pull requests, Tasks and Activity, and the sidebar filter puts name matches first.
- **Artifact links show their real names** instead of "Untitled artifact", or where they came from and when if the name was never seen.
- **New:** Follow-up's own icon, a resizable side pane on Home, the Overseer in the sidebar view, and Report an issue can start in a new workspace.
- **Steadier and lighter:** Follow-up starts on its own after Paseo restarts, keeps one connection to Paseo, gives memory back after a busy stretch, and tells you when it can't save instead of failing silently.

<details><summary>Full changelog since 2.0.1</summary>

### Home and Needs you

- Follow-up has its own icon now, in the sidebar, the workspace header button and the panel tab, instead of the pull request icon. While a workspace needs you, the icon's dot turns amber.
- Walk Home and Follow-up's sidebar view from the keyboard: ↑/↓ or j/k move between workspaces, Home and End jump to the ends, and Enter opens the chat.
- Drag the line between Home's list and the right-hand pane to make the pane wider or narrower. Follow-up keeps the width you pick, and on a keyboard you can move it with the arrow keys.
- Press ⌘/ (Ctrl+/ on Windows and Linux) anywhere in Paseo to open Follow-up Home with the cursor in its search, even while you're typing a message. Pick another key, or none, in Settings under Inbox & display.
- Search inside a workspace's Pull requests, Tasks and Activity: the search icon in each section's header finds a PR by number, title, branch or failing check, a task by its title or evidence, and anything in Activity, including folded items.
- Filtering the sidebar list puts workspaces whose name matches first, then matches in a branch, PR or linked item, then matches elsewhere in the row.
- On a narrow Home list, a row's badges and pull request chip now make room (shortening, then hiding the least important) instead of covering when the row last changed.
- A task scheduled for a time now starts at that time, not up to a minute later.

### Questions and answers

- Sending repairs answers at once, even when Paseo is slow. Follow-up queues the message and sends it as soon as the agent is free; the message line says why it's waiting.
- An answer and the repairs waiting for the same agent now go together as one message, so the agent wakes up once instead of twice.
- Your answers reach the agent on their own. If Paseo is busy or unreachable, Follow-up keeps the answer and retries until it lands, and the card says when it tries next. Once Paseo is back, the answer goes out within about 15 seconds.
- An answer that can't be confirmed after several tries shows Failed with Retry, instead of waiting silently for you to resend it.
- On a phone, Report an issue's Send to list scrolls again, and the new workspace and new agent options come first.

### Repairs and PRs

- Lists inside sheets and popovers scroll on a phone, and the reviewer field in a PR sheet stays above the keyboard.
- Follow-up keeps one connection to Paseo while it runs, instead of reconnecting every minute or two between checks.
- The deploy check reads Cloud Run in Follow-up itself instead of starting gcloud for every fleet read; gcloud now only hands out the access token, once every 45 minutes.

### The Overseer and AI priority

- Overseer forwards and reports handed to an agent are kept and retried until they arrive.

### Summary and Linked items

- Rename title with AI works with linked artifacts and fixes long or quoted suggestions before showing them.

### Providers and helper agents

- Report an issue can start the report in a new workspace, with an agent on the default model.

### Agents and tools

- Rename title with AI works for workspaces beyond the first page, including background workspaces.

### Setup, Settings and updates

- Release tooling waits for delayed registry updates after npm accepts a version, rather than treating the version as failed.
- Retrying an accepted release resumes verification when npm reports that the version was already published.

### Performance

- Follow-up gives memory back after a busy stretch: once agents and the app go quiet, the worker returns to its usual size instead of staying at its peak.
- Follow-up does less work while agents are busy.
- Follow-up sends the app less data when it refreshes your workspaces, so the worker uses less memory.

### More

- Agents can read Follow-up's message queue and retry or cancel a waiting message, like you can.
- Artifact and spec links reuse names from local publish and read receipts across workspaces. Existing unnamed links fill at startup, chosen names stay intact, and unnamed artifacts show their source and date.
- Follow-up reliably frees its previous session when the app restarts, so tracking can resume.
- The action is now called Rename title with AI in menus, ⌘K and the dialog.

### Fixes

- A message to an agent that can't go out (an Overseer forward or a report) now shows in Needs you with Retry and Cancel.
- Fixed: an answer card could reach the agent twice when Paseo was slow to confirm it. Follow-up now checks the agent's chat before sending anything again.
- Follow-up's sidebar view now shows the Overseer, with its state, like Home does. Tap it to open the Overseer's chat, or to start it.
- Saving reviewers, agent settings and the PR workflow no longer stalls on a slow disk, and Needs you no longer waits while the inbox saves.
- A setting that can't be saved now shows an error instead of failing silently; your change is kept and saving keeps retrying.
- A message waiting to go out now says "Next try at 12:04" instead of "retrying at 12:04", so its status line no longer repeats the Retrying label.
- Suggestions stay editable when they need a change, and a busy host no longer refuses a rename click.
- The sort menu now says only when your workspaces were last ranked, without the run's cost or a note about Home.
- If Follow-up can't save your tracked work, it now says so and keeps retrying instead of failing silently.
- Follow-up no longer stays down after Paseo restarts while the previous Follow-up is still stopping. It waits for that one to exit and starts on its own, and says it is waiting meanwhile.

</details>

## 2.0.1 (2026-11-14)

Fixes are easier to follow, merging takes one click, and Follow-up runs much lighter.

- **Tasks:** what Follow-up finds on your PRs (conflicts, review comments, failing checks) is now a task with one clear state, and Tasks shows what goes to the agent next and when.
- **One-click merge,** and a No review setting per repository that lets agents merge their own PRs.
- **Answers:** add a note to your pick on a decision card, or put your answer straight into the agent's message box.
- **New:** Rename with AI, Report a bug from Settings or any error, and a card in the chat for each agent or workspace an agent creates.
- **Lighter:** about half the CPU and much less memory, and on Paseo 0.16 changes show up live instead of by polling.
- Plus many smaller fixes.

<details><summary>Full changelog since 2.0.0</summary>

### Home and Needs you

- Rename with AI: pick it from a workspace's menu (Home, the sidebar view, the panel's new More button) or ⌘K, and Follow-up suggests a short name from the Summary, PRs and linked items. Edit it or accept it; Undo puts the old name back.
- What Follow-up finds on your PRs (conflicts, review feedback, failing checks, restacks) are now ordinary tasks in the workspace's Tasks, each with its PR and one plain state: Queued, Sent, Needs you or Done.
- Needs you, Home and the chat pill say "tasks" everywhere, and the Send in Needs you names the agent and doesn't repeat the task list.
- Home remembers which groups you folded. Needs you always opens, so nothing waiting on you hides behind a fold.
- A pull request without reviewers asks once in Needs you, naming the suggested reviewer ("Add reviewers to … : Ravi"), instead of a second reviewers card beside it.
- Home's "Follow-up is fixing" is now "Sending": messages on their way to an agent, with when and why each goes out, and Send now where it would go through. A send that waits on you stays in Needs you.
- Every Needs you row about a PR opens it in one click: an Open #N link beside its action, and each #N it names is a link.
- Agents get each inbox row's PR links from inbox_list.
- A copied answer, or one put in the chat, stays in Needs you as "Your Q1 answer isn't sent yet" until it reaches the agent. Sending it from the chat, Send on that row (one click) or Sign off clears it. Before, Copy cleared it at once.
- On Paseo 0.16, the recovery agent runs in the background: no tab, no notification and no sidebar row. Its progress shows in the workspace panel.
- The "has no reviewers" row has a "Let the agent merge in" link that switches its repository to No review, with Undo.
- Switching a repository to No review clears its "Add reviewers" asks everywhere at once (Needs you, the header, the pill and Home); Undo brings them back.
- Search results look like the rows of your list, with the words you typed highlighted where they appear. A match in a branch, PR or linked issue shows on the second line.
- The Follow-up sidebar view has a filter and Home's sort. The sort is one setting for Home and the sidebar, the same on every device, and agents can change it when you ask.
- A task names the agent working on it and whether it is working, idle or closed, instead of a stale "Agent working", with Open agent. The status line and Home spin only while that agent really runs.
- An answer you copied or put in the agent's message box now reads "not sent yet" on the chat's card, in the question and in Activity, like Needs you, instead of "Answered" with a check. It reads Answered once it reaches the agent.
- In menus on a phone, the check beside the chosen sort and the action icons now sit centred beside their item, sized to match the text.
- An open question shows once in the panel and on Home, under one name: the agent's ask and its question are one card in Needs you, with other questions as headers below. Blocked tasks say what they wait on.
- Right-click a workspace in the sidebar view to open its menu.
- A task an agent marks blocked only asks you something when it is blocked on you, with a real question. Tasks waiting on a pull request or another agent show as Blocked in Tasks instead of in Needs you.
- On Paseo 0.16, Home, the sidebar and the pills update the moment something changes, on every device, instead of checking every 15 to 60 seconds. An open Follow-up now sends almost nothing while you aren't using it.
- Follow-up's worker makes less short-lived garbage under load: the workspace list re-serializes only the workspaces that changed, and the Needs-you inbox is saved at most once every 2 seconds.
- Needs you, the usage meters and a workspace's Summary answer at once instead of waiting on Paseo; what's new arrives on the next refresh.

### Questions and answers

- Decision cards: "Add note" under the options lets you send a pick with a note ("A, but keep the BOM off"). One tap still sends; with a note typed, each option reads "Send A with note".
- A note sent with a picked option on a decision card (by an agent's brief_action today) now reaches the agent and shows on the chat's answer card. Before, only Something else kept its words.
- You're asked only when the same problem was sent twice with no change, and the card says which one.
- When an agent creates another agent or a workspace, the chat shows a card for it: its name, model, live status and what Follow-up knows (an open question, PR state). Tap it to open the agent or workspace.
- Paseo 0.16: **Put in chat** on a question adds your answer to the end of the agent's message box to edit before sending. It never replaces a draft; if the chat can't open, the answer is copied. Copy becomes an icon (0.15 keeps its label).
- Follow-up stays quick on workspaces with hundreds of PRs or questions.
- A multi-decision card is titled with the agent's ask, not Q1.

### Repairs and PRs

- After a reload mid-send, Follow-up checks the agent's chat and sends the message again only if it never arrived.
- The top of Tasks says who the next message goes to, when it goes and why it waits, with Preview and Send now. You can keep any single task for yourself by turning its Auto-send off.
- A task that went out twice with no change on GitHub, even if the agent said it was done, asks you on its own, and everything else keeps going. This replaces the old rule that stopped a PR's messages after three tries.
- When the machine is short on memory, one line at the top of Sending says auto-sends are paused and why.
- What Follow-up sends the agent is called tasks everywhere, never repairs.
- The deploy check is now a per-repository setting on your machine, set by an agent. Settings → Following → PR workflow shows it for each repository, or Not set up.
- One click on Merge merges: no second "Merge this PR?". The button names everything it merges first ("Merge 3 PRs"), and a blocker found at click time merges nothing and says why.
- You can set a repository to No review in Settings → Shipping PRs. There, Follow-up never asks you to add reviewers or merge, and agents merge their own PRs once checks pass. Team review stays the default.
- Report a bug, an idea or feedback from Settings → General, Command-K or any error message. Your agent writes it up with versions and recent errors, removes private names, and shows you the issue before it goes to GitHub.
- When GitHub's API limit for your account runs out, pull requests keep their last known status instead of turning Unknown, and Follow-up waits for the limit to reset before asking again.
- An Add reviewers row says only what is new: "Suggested: Ravi" under its title, not the ask again. No headline repeats its label or the PR number its chip already shows.
- A merged PR reads by its title, not "#240 merged" beside its chip.
- Follow-up uses far less of your GitHub API limit: an agent finishing a turn rechecks only its own workspace's pull requests, and agents finishing together share one check.
- Follow-up's worker does less work when an agent's turn ends: it checks only that workspace, and a PR the agent just opened still shows right away.

### Providers and helper agents

- After a failed recovery, the Recovery block offers one action, Retry recovery, instead of both Run recovery and Retry recovery.

### Setup, Settings and updates

- On the phone, Follow-up now keeps your settings category and folded sections after you reopen the app.

### Performance

- Follow-up uses about half the CPU it did, reads about 50 times less from disk and opens one daemon connection at a time instead of one per workspace.
- Follow-up writes its state files only when something really changed, about 8 times less often.

### More

- An agent whose session Paseo closed (after an hour idle or a plugin reload) keeps its link as "Open chat" on task rows and cards. Only archived agents show words alone.
- No repository tracks by default from Follow-up itself anymore: with Follow every workspace off, only the projects you switch on are followed.
- Ask any agent to "report a bug about Follow-up" and it files a detailed issue only after you say yes. Screenshots are uploaded only if you agree for that report.
- Follow-up keeps one connection to Paseo instead of opening a new one for each read, and asks for usage meters only when Smart Session is installed.
- Follow-up reads each agent turn once, picking up where its last read stopped, instead of re-reading the newest part of the chat at the start of the turn, at its end and again for discovery.

### Fixes

- Fixes no longer ask you to Retry when the agent's turn ends without reporting back. Follow-up checks GitHub instead: what's cleared is done, and what's still open goes in the next message.
- Sending is lighter: each send writes only its own workspace and reuses the agent list, so a few sends no longer leave the worker ~110 MB larger, and it stays quiet afterwards (it used to keep making ~16 Paseo requests a minute).
- The line under queued fixes now says exactly why they haven't gone out, such as a PR Follow-up couldn't read or a send that was refused, and only says "sending now" when one is really going out.
- Fixes that keep changing no longer push their send back: they go out a minute after the first one was queued.
- A task whose agent Paseo no longer knows reads "Agent unavailable" instead of "In progress", and archived agents keep reading "archived" after Follow-up re-reads Paseo's list.
- A "No ask stated" card no longer sits above a Needs-you item that says what to do.
- A PR the agent merges itself no longer reads "No reviewers" in the Pull requests card or the PR sheet.
- Follow-up pauses only when you stop the main agent. A turn replaced by a new message, a compaction or a session reload no longer leaves it paused, and any pause lifts once the agent runs again.
- Follow-up reads GitHub inside its own process, so starting up or finishing a deploy no longer launches dozens of `gh` processes.
- A "Nothing needed" turn end no longer shows in Needs you or counts there when the workspace is flagged for something else, like a merged PR. The pill and rows read that reason instead.
- Follow-up uses much less memory while your agents are busy, and no longer reconnects to Paseo every few seconds.
- Needs you: a merged PR reads "Merged", not "PR closed", which now means closed without merging. A PR the agent merged itself no longer flags you; a Later "until this PR merges" still wakes.
- An agent that says nothing is needed no longer stays in Needs you with an older "No ask stated" card.
- A PR that merged long ago no longer shows up in Needs you again as "Merged" in workspaces with many PRs.
- The popup no longer repeats its ask or to-do count.
- A row never says "No ask stated" above work to do.
- Merged pull requests no longer show Unknown after GitHub was briefly unreachable or out of API budget. Every pull request keeps its last known status, and its details say when it was last checked.
- Tracking a workspace right after creating its agent no longer fails with "This workspace has no available main agent".
- Follow-up uses much less memory and CPU with many workspaces, and no longer spikes when it starts.
- Signing off, Later and Undo no longer wait for Paseo to clear the unread dot.

</details>

## 2.0.0 (2026-11-11)

Follow-up keeps track of every workspace your coding agents work in, until the work is merged and done. It shows you in one place which agents are waiting on you and why, sends failed checks and review comments back to the right agent by itself, and lets you answer an agent's question without opening its chat.

![Follow-up Home: every workspace in one list, grouped by what it needs from you, with the selected workspace's question on the right](https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/175c85a5bf012c6727fef9d5565fa375bef60ccd/docs/screenshots/follow-up-notes-home.png#1120x680)

### One list of what needs you

Home lists every workspace, grouped by what it needs from you. When an agent finishes, asks something, hits an error or waits for a permission, it moves to the top, under Needs you, and stays there until you mark it done or reply. You act on it right there, without switching to its chat.

### A panel on every workspace

The Follow-up tab beside a workspace's chat shows how far its PRs are, what needs you and what's left to fix, with a bar for the PR stack, what the agent is doing now and the question it's waiting on.

![The Follow-up panel on a workspace: 1 of 3 PRs merged, 3 need you, 1 to fix, a stack bar, Auto-send, and the agent's question with three lettered options, one recommended](https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/175c85a5bf012c6727fef9d5565fa375bef60ccd/docs/screenshots/follow-up-notes-panel.png#320x910)

### Answer questions from anywhere

When an agent needs a decision, it asks in a card with lettered options, its recommendation and room for your own answer. Answer it on Home, in the panel, in the bar above the agent's message box, or on your phone. The answer goes straight into the agent's chat.

### Fixes go back to the agent

When a PR's checks fail, it hits a merge conflict or a reviewer leaves comments, Follow-up sends them to the agent that made the PR, in one message once it's idle. You're only asked for what's yours to decide, like merging. Works with plain GitHub; Graphite is optional.

### Context at a glance

Each workspace gets a one-line description of what it's for, and a list of the Linear issues, Slack threads and docs it's about. Ask about any workspace from Home's search box, and an agent that knows all of them passes your question to the one doing the work.

### Fits your setup

- Its small background jobs, like writing those descriptions, run on any model provider Paseo has.
- Agents can do anything you can click in Follow-up, after showing you a plan.
- It updates itself when nothing is busy, and rolls back if an update fails.

---

Follow-up borrows ideas from [Progress](https://github.com/stevecastaneda/paseo-plugins/tree/main/progress) by Steve Castaneda and [Better Paseo](https://github.com/RoundRedDot/better-paseo) by RoundRedDot. Thank you to both.

<details><summary>Full changelog since 1.0.1</summary>

### Home and Needs you

- Home: every workspace in one list, grouped by what it needs from you, with a detail pane to answer, merge or sign off without leaving it.
- Needs you: an agent lands there when its turn ends, it asks something, it errors or it waits on a permission, and stays until you sign it off or write to it, from any device.
- A pill above the composer leads with the one thing that needs you in that chat, and the sidebar's Follow-up item counts the agents that need you.
- Home's search matches workspace names, branches, PR numbers and titles, and linked issue keys. Sort orders each group by priority, recency, age or name.
- Right-click a workspace on Home, or long-press it on a phone, for quick actions: Later, Sign off, answer its question, send repairs, copy the branch or PR link, and more.
- Later puts a workspace off until a time you pick, shows when it comes back, and has Undo and Bring back now. An agent's "tonight" or "tomorrow" means your timezone.
- Repairs queued for an idle agent show in Needs you with a Send button, and a workspace with everything in but no Done shows Ready to finish.
- An action card has a Done button that tells the agent you did it. Done shows as in progress while you can still undo it.
- Ctrl+Z (Cmd+Z on a Mac) undoes the last action while its Undo message shows, on any keyboard layout.
- You can select and copy text in cards, the panel, Home, sheets and messages.
- Follow-up's version shows at the top of Home and the panel. Tap it for update status and the release notes.

### Questions and answers

- When an agent needs you, a card at the end of its chat says the ask in one line, with decisions as buttons and only the context you need.
- Every question with options ends with Something else, for your own answer. Questions with several decisions let you pick every answer, then send them in one message.
- Your answer is recorded at once. The card shows Sending until the agent has it, offers Send again if it couldn't be delivered, and never sends it twice.
- Press Cmd+Enter (Ctrl+Enter) to send an answer or save a dialog, even while typing a note.
- Links in questions, cards, tasks and agent replies are clickable, including PR references like owner/repo#123.
- An answered question stays on its card, folded to what was asked and what you picked, and a card answered somewhere else or replaced by a newer one says so.
- Question and option text is shown whole; long context opens in full with Show more.

### Repairs and PRs

- Follow every workspace and Send repairs automatically are on by default, also after upgrading from 1.x. On a fresh install, auto-send waits until you finish or skip setup. Turn Follow every workspace off in Settings → Following.
- Works with plain GitHub; Graphite is optional, chosen per repository. Settings → Following → Shipping PRs sets how each repository ships PRs.
- On plain GitHub, the PR sheet follows GitHub's own review and check verdict.
- Reviewers per repository, plus a default list, for Add reviewers.
- A deploy Follow-up has seen stays counted until a rollback, and Done goes through with a note when Follow-up can't check what production serves.
- Saving a spec link, a task's schedule or a reviewer pick closes at once and confirms with a short message.
- An agent can mark a PR it merges itself, so Follow-up stops asking you to review or merge it. Work the agent is waiting on reads as Waiting, with what it waits on.
- Follow-up checks GitHub with far fewer requests and no helper processes, and checks a workspace's PRs as soon as you open it.

### Agents and the main agent

- Agents can do everything you can click in Follow-up, including its settings, setup and priorities. Changes show a plan first.
- An agent can take over as a workspace's main agent when the main one is gone or idle, or when you ask. The panel names the main agent and shows a change for a day, with Undo.
- When an agent answers or acts for you, Follow-up records that agent, not you, and the card says whose answer it was.
- Trust bypass: pick agents whose permission prompts Follow-up approves for you, with secrets masked in what it approved.
- Claude agents keep working while a long command runs, instead of ending their turn to wait. This replaces the separate Wait plugin. Jobs stop after 3 hours unless the agent asks for longer.
- On Paseo 0.16, agents leave long commands to Paseo, an agent with a command still running counts as running, and other plugins' background helpers are left alone.
- Follow-up's routine tool calls stay inside Paseo's grouped rows; only a question asked and Workspace done stand out in the chat.

### The Overseer and AI priority

- The Overseer: one agent you talk to about all your workspaces. Ask it from Home's search box or ⌘K, and it passes your ask to the agent that owns the work. What it forwards starts "From the developer via Overseer:".
- AI priority orders Home from your Linear issues, Slack DMs and mentions and GitHub review requests, with a one-line reason for each workspace. Re-rank now answers at once, and rankings stay steady when nothing changed.

### Summary and Linked items

- Summary: one short sentence under each workspace's name saying what it's for. Rewrite it from the panel.
- Linked items: the Linear issues, Slack threads, docs and artifacts each workspace is about, next to its Spec with a count for each. Open the list to see who linked each one and why, add one by pasting a link or key, or remove one with Undo.
- Agents link what they start from, and Follow-up picks links up from your messages and the agent's lookups. A Linear key counts only once Linear confirms it.

### Helper agents and providers

- Settings → Agents sets the provider, model and effort for Summaries, the Overseer, recovery and AI priority, and recommends a model from what you have, with Use recommended.
- Summaries and AI priority run on any provider Paseo has. Other providers run each job as a short hidden agent.

### Setup, Settings and updates

- Follow-up moves itself to its new plugin id, follow-up, once while nothing is busy, keeping your workspaces and settings. It needs Paseo 0.15 or later.
- Getting started: a short first-run setup that checks GitHub and the helper agents, shows what Follow-up does on its own, and sets your defaults.
- Settings has five categories: General, Following, Reviewers, Agents and Inbox & display. Tabs on desktop, a list you tap into on a phone.
- Follow-up updates itself: Install automatically, Tell me or Off, on the Stable or Beta channel. It installs only when no agent is busy and goes back to the old version if the new one fails.
- What's new pops up only after a major update, once per device.
- With reduced motion on, setup's steps show at once.
- Installed from Paseo's plugin list? Follow-up moves to its new plugin id by itself there too, keeping your workspaces and settings.
- What's new shows screenshots of what it describes.
- Release notes and What's new open wider on large screens, so their screenshots are easier to read.
- The release notes always show their scrollbar when there is more to read, and their titles name Follow-up.

### Phone and performance

- Reworked for phones: Home, the cards, the composer pill and Settings fit a phone screen, with real tap targets.
- Far less load on Paseo: one shared list of agents and workspaces instead of asking for them every few seconds, and no polling while the app is hidden.
- On Paseo 0.15 and later, agents get Follow-up's tools through Paseo itself, so no extra process starts per agent. The old per-session registration is removed, with a backup of each file it touched.
- After an update, agents in the middle of a turn keep using Follow-up's tools instead of hitting "tool not found".

### Fixes

- Home, the panel and the header agree on what Follow-up is doing, and "Follow-up is fixing" shows only while repairs are really with the agent.
- A question an agent asks again no longer shows up twice.
- A workspace whose agent is still working no longer shows in Needs you.
- A card in the chat closes only when you answer it, not on another agent's message, a Follow-up prompt or a schedule.
- A card shows a PR's checks and reviews only when it's about that PR.
- Recent steps label other agents' messages and Follow-up's own, and never report Follow-up's bookkeeping as the agent's work.
- In a workspace with several agents, each row shows only its own reason and error.
- An agent that failed a turn and kept running no longer shows Error, and Follow-up resumes on its own unless you stopped it.
- Review requests are found reliably, and an account that fails to load no longer reads as "no review requests".
- Trusted agents no longer wait on permission prompts that were already showing when Follow-up started.
- An answer card shows your whole answer and note.
- If your Claude or Codex settings file is a link, Follow-up updates the file it points to and keeps the link.
- Error messages are as short as Paseo's own, with the full reason where Open takes you.
- A workspace no longer shows Needs you for "Add reviewers" in a repository nobody is set up to review, and the flag goes away on its own once the PR merges or gets reviewers.
- A failed update no longer shows as failed once a newer version of Follow-up is running.

### More

- Tapping a screenshot in the notes shows it larger inside Paseo instead of opening a browser tab.

</details>
