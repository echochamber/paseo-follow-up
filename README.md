<img src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/assets/icon.png" width="80" height="80" alt="Follow-up icon">

# Follow-up

[![npm version](https://img.shields.io/npm/v/paseo-follow-up?color=cb3837)](https://www.npmjs.com/package/paseo-follow-up)
[![Paseo](https://img.shields.io/badge/Paseo-%E2%89%A5%200.15-8A63D2)](https://paseo.sh)
[![License](https://img.shields.io/github/license/tomgrin10/paseo-follow-up?color=2563eb)](LICENSE)

**Every agent, one inbox.**

Your agents work in parallel. Your attention span doesn't. Agent tools, Paseo included, are organised around chats:
you visit each one to find out whether it needs you. Follow-up is a [Paseo](https://paseo.sh) plugin organised around
your attention instead. The work comes to you, in one place, ranked.

<img alt="Follow-up: Every agent, one inbox. Home lists every workspace by what it needs from you, with an agent's question and its lettered options open beside the list" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-slide-1-cover.png">

[![Follow-up in 36 seconds: Home, Catch up, automatic follow-ups, the Assistant](https://cdn.jsdelivr.net/gh/tomgrin10/paseo-follow-up@4b3fc08b7c8176d751c83c37ca471f61db4001ec/docs/screenshots/follow-up-demo-v2-poster.png)](https://cdn.jsdelivr.net/gh/tomgrin10/paseo-follow-up@4b3fc08b7c8176d751c83c37ca471f61db4001ec/docs/screenshots/follow-up-demo-v2.mp4)

36 seconds: Home, Catch up, automatic follow-ups, the Assistant.

## Install

```sh
paseo plugin install npm:paseo-follow-up
```

You need Paseo 0.15 or later and Node 22+ on the machine Paseo runs on; a signed-in GitHub CLI (`gh`) there is optional and turns on PR tracking, and a signed-in GitLab CLI (`glab`) does the same for [GitLab merge requests](#gitlab-merge-requests). It works with any agent Paseo runs. Then open
Follow-up in Paseo's sidebar. A one-page setup checks GitHub and your agents and asks what Follow-up may do on its own
and in your chats, saying what each choice costs.

## What it does

### Every workspace in one place

All your workspaces, across every project, on one screen. Each shows its state, a one-line summary, what each agent
is working on now, and the Linear issues, Slack threads and docs it's about. It's on Home, or always open as Paseo's
sidebar, with your pinned workspaces on top and status counts you tap to filter. Display → Active hides workspaces
idle for longer than a day, week or month, unless they need you. Focus on one project and every list, count and Catch
up shows only its work, with one quiet line saying how many need you elsewhere.

<img alt="Follow-up as Paseo's sidebar: status counts under the filter, the Assistant and two pinned workspaces on top, then Needs you" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-notes-260-sidebar.png" width="321">

Each workspace's Follow-up panel, beside its chat, shows what needs you, its PRs and tasks, and the repairs it sent.
A new workspace view is in beta: one list of everything in the workspace, what needs you first, and the item you pick
open whole beside it; on a phone, Needs you sits under a row of tiles. Turn on New workspace view (beta) in
Settings → Chats & display.

Dispatch starts new work from a Linear issue, a link or a sentence: Follow-up makes the workspace, starts the agent and
tracks it. Pick an action and Dispatch closes at once, with a toast to open the workspace or undo.

### Automatic follow-ups, through merge, deploy and after

Before the merge, failed checks, merge conflicts and review comments go back to the agent that made the PR by
themselves. Where your team wants every GitHub comment written by a person, set review comments to Fix only (the agent
pushes the fix and never replies) or Off. Workflows in Settings → Following → Shipping PRs bundle that with the merge
method and review, one per repository, and a repository you can't merge in never asks you to. After it, the tasks an agent recorded come due when the PR merges, when it's deployed, a set number of days
later or at a time you pick, and go back to the agent that owns them: verify it in production, reply in the Slack
thread once it's live, check the numbers again next week. Work isn't done when the agent stops, or even when the PR merges. Merging
and answering stay yours: see [what it never does on its own](#what-it-never-does-on-its-own).

### One inbox of what needs you, ranked by AI

Questions, failed checks, reviews and merges from every workspace, in one list. AI orders it by what your Linear
issues, Slack mentions and review requests say matters most. News sits in a quiet Updates group under it (a turn you
asked for that finished, a merge, an answer to your question): it never counts toward the badge, and one Read clears
it. Agents ask for decisions as cards with lettered options and a recommendation, so you answer in seconds without
opening the chat or loading its context.

Answer a question right from its row, with a few seconds to Undo.

Your other Paseo plugins can put what they need from you in Needs you too, one row each with a button that fixes it.
Using the Progress plugin? Its runs show on the agent's line, and its questions and stuck tickets land in Needs you,
answerable right there.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-frame-home-dark.png">
  <img alt="Home: every workspace grouped by what it needs from you, Needs you first, with Billing retries' decision open beside the list as lettered options, A recommended" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-frame-home-light.png">
</picture>

### An Assistant that knows all of it

One agent with every workspace's context. Ask it anything from Home's search box, like "what's blocked on review?",
and it answers or passes your words to the agent doing the work. It can re-rank the inbox too. It also connects your tools
for you: Set up has it find what your agents can already reach (Slack, Linear, your calendar), test each with one read,
and add what's missing after you OK the exact change.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-frame-overseer-dark.png">
  <img alt="Home with the Assistant selected: asked what's blocked on review, it names the two workspaces waiting and why" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-frame-overseer-light.png">
</picture>

### Agents show their work, and you can ask them

Screenshots, benchmarks, tables or a report an agent wants you to see show up as cards in the workspace view, and a
question that's about one links to it. Ask any agent something from its workspace view, from Home, or with /ask in its chat; the
answer stays in Your questions.

<img alt="An agent's card in the workspace view: before and after latency as bars for p50, p95 and p99, a table of endpoints with the change, and a link to a flame graph" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-notes-260-cards.png" width="550">

### Catch up

After a meeting or a morning away, go through everything that needs you one card at a time: answer, next, answer,
next. On the desktop or your phone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-catch-up-phone-dark.png">
  <img alt="Catch up on a phone: one card asks whether failed card_declined charges should retry, with lettered options, A recommended" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-catch-up-phone-light.png" width="300">
</picture>

## Built with itself

Follow-up is built with Follow-up. Its repository went from a first commit on 2026-10-23 to 300 merged pull
requests a month later, almost all of them made by agents working in parallel.

I built it for myself, to keep up with my own agents, and it made me a lot more efficient.

## What it never does on its own

- Merge, request reviewers or archive. Those take your click, or an agent's plan that you confirmed.
- Answer a question for you.
- Wake a resting agent just to read it. It reads the transcript on disk instead.

Everything it adds can be turned off, and off means off: Settings → Chats & display has what it adds to your chats
(the pill, its cards in chats, agent cards, questions you ask in chat, the nudge to say what an agent needs) and where
it shows; Settings → Agents has the jobs that use your model usage on their own (Summaries, AI priority, which starts off
on a new install), each with what it costs; Settings → Following has auto-send. Big features have one switch at the
top of their settings tab: Dispatch and Sources off stop everything they run and show, and keep their settings for later.
The search field on top of every settings screen finds any setting by its words, even typed on the wrong
keyboard layout.

It runs on your machine with your own GitHub or GitLab sign-in. [Data and access](docs/data-access.md) says exactly what it reads and
writes.

## GitLab merge requests

Follow-up follows merge requests on gitlab.com and on your own GitLab the way it follows GitHub pull requests, through
the GitLab CLI (`glab`) on the machine Paseo runs on. A project whose remote is on GitLab gets its merge requests
tracked like any PR:

- Their pipeline, approvals, unresolved discussions, conflicts and GitLab's merge status show on Home, the panel and
  the merge request's sheet, which opens it on GitLab.
- Failed jobs, conflicts and open discussions go back to the agent that opened the merge request. A job allowed to
  fail counts as optional. Tasks due at merge come due as on GitHub.
- Merge, When ready (merge when the pipeline succeeds), Add reviewers (by GitLab username) and retargeting a stacked
  merge request after its parent merges all go through glab. When ready needs a pipeline running on the merge
  request's latest commit: without one GitLab would merge at once, so Follow-up says so instead.
- Agents in a GitLab project are told glab's commands (`glab mr create`, `glab mr update`) instead of gh's,
  `wait_for_checks` waits for the pipeline, and `register_pr` takes the merge request's URL.

Not on GitLab yet: Graphite, merge queues, deploy checks, PR statistics and reviewer suggestions (type the username);
each says so where its control would be. Send to Paseo shows workspaces on GitHub and Graphite pages only.

To set it up, install [glab](https://gitlab.com/gitlab-org/cli) (1.132 or later is recommended) and sign it in for
your GitLab host as the user Paseo runs as:

```sh
glab auth login --hostname gitlab.example.com
```

or give the Paseo daemon a token and the host in its environment:

```sh
export GITLAB_TOKEN=<a token with the api scope> GITLAB_HOST=gitlab.example.com
```

If your GitLab's web address has a port (`https://gitlab.example.com:8443`), set
`GITLAB_HOST=gitlab.example.com:8443`. An https remote keeps its port; an ssh remote's port is ssh's, so an ssh remote
of that host takes its web port from `GITLAB_HOST`. glab gets a host with a port through `GITLAB_HOST` too.

Follow-up treats gitlab.com, the host in `GITLAB_HOST` and any host glab is signed in to as GitLab. It asks glab about
a new host once, a little after start, and again about an hour later if glab didn't know it yet, so signing in later
needs no restart. Reads are paced per GitLab host and slow down when it rate-limits; your Refresh and actions never
wait, and a Refresh within 30 seconds of a read reuses it. GitHub repositories work as before, and no GitLab code
loads until a GitLab project or merge request shows up.

## On the pull request, too

Add the [Send to Paseo](https://chromewebstore.google.com/detail/send-to-paseo/blflbbgkckbabbkoigpocilbkkmfijfg)
Chrome extension and a pull request on GitHub or Graphite shows the workspace that owns it and what it needs, like
"Needs you · Merge ready". **Open** jumps to its agent in Paseo, or send that agent an instruction from the same popup.
Follow-up can also switch Graphite's **Merge when ready** through it, after you confirm in Chrome. Setup's last group and
Settings → Chats & display set it up: one click installs the plugin, then add the extension and pair it, and each step
says whether it's done. This optional setup installs and starts the `send-to-paseo` package from npm, only after you
click Install or approve an agent's request.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-send-to-paseo-dark.png">
  <img alt="Send to Paseo open on a GitHub pull request: a Workspace for this PR section with Follow-up's icon, the workspace webhook-retries marked Needs you · Merge ready · agent idle and an Open button, and below it a box to send the agent an instruction" src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/docs/screenshots/follow-up-send-to-paseo-light.png">
</picture>

## Docs

- [Using Follow-up](docs/guide.md): setup, Home, Catch up, the Assistant, the panel, the pill, settings, helper agents,
  updates, reporting a bug, upgrading from 1.x and memory on Linux.
- [Using Follow-up with Progress](docs/progress.md): what shows where when you also run the Progress plugin.
- [CHANGELOG.md](CHANGELOG.md): release notes.
- [AGENTS.md](AGENTS.md): how it's built and how to work on it.

Questions or bugs: ask any agent in Paseo to "report a bug about Follow-up", or
[open an issue](https://github.com/tomgrin10/paseo-follow-up/issues/new/choose).

## Credits

Ideas borrowed, with thanks, from [Progress](https://github.com/stevecastaneda/paseo-plugins/tree/main/progress) by
Steve Castaneda (questions with lettered options; MIT, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)) and
[Better Paseo](https://github.com/RoundRedDot/better-paseo) by RoundRedDot (the grouped Home list).

## Other plugins

[Defer](https://github.com/tomgrin10/paseo-defer),
[Send to Paseo](https://github.com/tomgrin10/send-to-paseo),
[Smart Session](https://github.com/tomgrin10/paseo-smart-session),
[Transcript Search](https://github.com/tomgrin10/paseo-transcript-search),
[Transfer](https://github.com/tomgrin10/paseo-transfer),
[Vitals](https://github.com/tomgrin10/paseo-vitals) and
[Workspace Switcher](https://github.com/tomgrin10/paseo-switcher).

## License

[MIT](LICENSE) © 2026 Tom Gringauz.
