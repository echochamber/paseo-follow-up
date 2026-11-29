# Progress UI renders

Every state of the outside-run UI with Progress (docs/progress.md), from `node scripts/screenshots.mjs --only progress --progress-pkg <Progress package>` on an isolated daemon (Paseo 0.18.1). Desktop 1440×900 (tall states 1440×1000) and phone 390×844, light and dark; every phone shot fails if the page scrolls sideways. Fictional data (Acme shop).

Files are `<state>-<desktop|phone>-<light|dark>.png`.

| State | What it shows |
| --- | --- |
| `notice` | Home's one-time notice, first time on a host |
| `home` | Home: run lines, Progress Q1 rows, Finished · Progress run · 4 of 4 done, Finished · Q1 answered in Progress |
| `idle-waiting` | An idle agent waiting on Progress Q1, selected on Home |
| `workspace` | Workspace view: Progress Q1 card, Stuck · Ticket 04 with From Progress and Open chat, the agent line |
| `catch-up` | Catch up's Progress Q1 card |
| `answered-in-progress` | Agent line: Q1 answered in Progress · sent to the agent |
| `settings` | Settings → Agents: the Questions line, Show Progress runs and its guide link |
| `chat` | The chat's brief card: Waiting on your answer to Progress Q1 |
| `chat-pill` | Follow-up's pill with Progress enabled: Progress's asks left to Progress's pill |
| `finished` | Agent line: Progress run finished · 4 of 4 done |
| `finished-row` | Home's Finished row names the run once (phone: before Got it) |
| `activity` | Activity: Progress: Search filters started / finished |
| `remove-stuck` | Remove on a stuck item (desktop light): it leaves Needs you; the toast said Progress still shows it open |
| `comeback` | A sent answer Progress still shows open comes back once, with Retry |
| `chat-pill-owner-off` | Progress disabled: Follow-up's pill lists Progress Q1 |
| `answer-sending` | Answering Progress Q1 in Follow-up: Sending |
| `answer-gone` | After the agent records it in Progress: gone |
| `off` | Show Progress runs off: no Progress line or item |
| `off-settings` | Settings with the switch off |
| `unknown-format` | Settings: the unknown-format line, switch disabled |
| `unknown-format-notice` | Home: Follow-up stopped showing Progress runs, How it works |
