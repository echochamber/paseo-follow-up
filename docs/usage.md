# Follow-up's usage

What Follow-up itself spent on models, in words a user knows, and the one switch that makes a heavy line cheaper.
Home's view `usage` (⌘K "Follow-up: Usage", or the meter line's "Follow-up: …" link); agents read the same model with
`usage_stats`. The model is pure (`usageStats`, `shared/usage-stats.ts`); the page is `client/usage-stats.tsx`.

## What it counts

Every row of the usage record (`usage.jsonl`, invariant 203): Follow-up's own jobs and the turns it starts in agents
(Auto-send repairs, the Assistant, recovery, Dispatch, the Stop hook's reminders). Never the developer's own agents.

- `featureOf` maps a row's `name` to a feature (Summaries, AI priority, Compass, Brief sources, Auto-send repairs…).
- Tokens are input (cached input included, which counts against limits) plus output. A call whose provider reported
  none reads "—" or "N not reported by the provider", never 0.
- Held calls (`ok: false`, reason `ceiling`, `usage` or `paced`) spent nothing: not counted, one quiet line each.
- `byItself`: `background`, `schedule` and `agent` triggers ran on their own; `developer` and `open` are clicks.
- Price (invariant 391, `a-turn-costs-its-own-delta`): a job's cost is its own; an agent turn's is the change in the
  agent's running total across the turn (Paseo's `lastUsage.totalCostUsd` is a running total, not the turn's). A change
  Follow-up can't know is uncosted, and agent-turn rows from before the delta read as uncosted. An uncosted call is
  never $0: a dollar total covers priced calls and says "for N of M calls" (`priceWords`), and the share of the limit
  leaves them out and reads "At least N%".

## The page

1. Period: This 5-hour window (default), Today, 7 days.
2. One number. With Smart Session's window cost (`plugin-data/smart-session/window-usage.json` `{ costUsd, since }`,
   Smart Session's next minor; `machineCostOf` uses it only when `since` covers the window's start, and `limitShare`
   adds Follow-up's own jobs, which run outside Paseo's agents and so aren't in it): "About 17% of your 5-hour limit",
   weighted by API price, and the meter split
   into Follow-up's part and the rest. Without it: Follow-up's tokens, and the unsplit meter beside them. Amber only
   here and on the meter link, from 10%; Today's "N times an average day" from 3×.
3. Where it went: one row per feature, largest first; lines under 3% fold into one row.
4. Under a heavy line (a quarter of Follow-up's use and at least 200k tokens; Auto-send from half): one sentence, the
   cheaper setting as one button, and the feature's own switch. The button writes the setting Settings writes
   (`set-agent-setting` with the role's whole saved entry and the one change merged in, `set-compass`, each
   workspace's Auto-send); it shows a toast and turns into Undo, which writes back exactly what was there. The switch is
   the feature registry's (`follow.set-feature`, invariant 242), or Auto-send's default for new workspaces.
5. When: 15-minute bars for the window, hours for today, days for the week, and the busiest period named.
6. Nothing used yet: what will use tokens, from the switches that are on.

## Home's meter line

`follow.usage` and the home feed carry `own` (`ownWindow`): Follow-up's tokens and calls in the current window and,
with the window cost, its part of the meter. Home draws "Follow-up: about 17 of the 62%" (or "Follow-up 1.2M tokens
in 5h") after the meters and opens the page on a click. No read of its own: it rides the meters' value, so it moves
when they do (invariant 18). Nothing is drawn before Follow-up used a model in the window.
