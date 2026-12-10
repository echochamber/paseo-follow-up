// The big features and their one switch each (invariant 242, one-switch-per-big-feature, docs/settings.md#feature-switches).
// Plain JS: scripts/build.mjs inlines it into the agent hook and the stdio bridge through shared/agent-text.mjs, so
// what an agent is offered reads the same registry the worker and the screens read.
//
// A feature is one row here: its id, what the developer sees it called, where its switch is stored (an existing
// field: no second switch for the same thing), its default, the agent tools it takes away while off, and its gates.
// A gate is one kind of work or one surface that asks the switch before it runs or draws (`gate("compass:read")` on
// the worker, `useFeatureOn("dispatch")` / `featureOn(...)` on a screen). tests/off-means-fully-off.test.ts holds every
// gate to its call site and every guarded call (`guards`) to a gate, so a new background job or surface that skips
// its switch fails there. Off keeps every setting and every saved record; on again picks up where it was.

/**
 * `store`: "display" is Settings → Chats & display's host document (the Display feed reaches every screen live);
 * "agents" is agents.json (Settings → Agents). `field` is the key there; only an explicit false is off, except AI
 * priority, whose unset value is the install's default (`rankerEnabled`, fresh-installs-start-ranker-off).
 */
export const FEATURES = [
  {
    id: "dispatch", label: "Dispatch", category: "new", store: "display", field: "enable_dispatch", default: true,
    does: "Start work from an issue, a PR, a link or your words: the dialog, + Dispatch on Home, the sidebar row, ⌘K and its key.",
    off: "Off: no dialog, button, sidebar row, ⌘K item or key, no Start… on suggestions, and a queued dispatch waits. Actions, rules and bases are kept.",
    tools: ["dispatch", "dispatch_sources", "pr_send_to_agent"],
    gates: [
      { id: "dispatch:run", kind: "background", where: "server/dispatch.ts", guards: ["this.kick(r.id, null, null)"], what: "starting, previewing and retrying dispatches" },
      { id: "dispatch:home", kind: "data", where: "index.server.ts", guards: ["(await dispatcher.records().catch("], what: "Home's dispatch rows on the home feed" },
      { id: "dispatch:command", kind: "surface", where: "index.client.tsx", what: "⌘K's Dispatch… item" },
      { id: "dispatch:key", kind: "surface", where: "client/search-key.ts", what: "the Dispatch-from-anywhere key" },
      { id: "dispatch:sidebar", kind: "surface", where: "client/new-entry.tsx", what: "the sidebar's Dispatch row" },
      { id: "dispatch:button", kind: "surface", where: "client/home.tsx", what: "Home's + Dispatch and the dialog's host" },
      { id: "dispatch:open", kind: "surface", where: "client/new.tsx", what: "openNew, the one path into the dialog" },
      { id: "dispatch:start", kind: "surface", where: "client/brief-since.tsx", what: "Start… and the actions on suggestions, Nobody's-on-it rows, the queue and the Since lines" },
      { id: "dispatch:toast", kind: "surface", where: "client/dispatch-toast.ts", what: "the toast that follows a dispatch while it starts, and its reads" },
      { id: "dispatch:today", kind: "surface", where: "client/daily-message.tsx", what: "an action item's Open a workspace and a main task's issue opening Dispatch" },
    ],
  },
  {
    id: "prs", label: "Pull requests", category: "following", store: "display", field: "enable_prs", default: true,
    does: "One page of every open pull request you're on, by what each needs from you, with one-click Approve, Merge and Auto-merge: its sidebar row, Home's icon, ⌘K and the badge.",
    off: "Off: no page, sidebar row, icon, ⌘K item or badge, and nothing is searched on GitHub. Sections and read marks are kept; PR stats stays in Settings.",
    tools: ["pr_inbox", "pr_detail", "pr_patch", "pr_batch", "pr_send_to_agent", "pr_reply", "pr_resolve", "pr_review", "set_pr_sections"],
    gates: [
      { id: "prs:read", kind: "background", where: "index.server.ts", what: "the page's search, the badge's read and the worker's warm read every 10 minutes (PrInbox asks it before every read)" },
      { id: "prs:sidebar", kind: "surface", where: "client/prs-entry.tsx", what: "the sidebar's Pull requests row" },
      { id: "prs:home", kind: "surface", where: "client/home.tsx", what: "Home's Pull requests icon and its p key" },
      { id: "prs:command", kind: "surface", where: "index.client.tsx", what: "⌘K's Pull requests item" },
      { id: "prs:page", kind: "surface", where: "client/prs.tsx", what: "the page itself" },
    ],
  },
  {
    // Shown as "Sources" (setup by conversation); `compass` stays the internal id. A fresh install starts off, written
    // once at its first start (server/source-setup.ts freshDefault), and turning a source on turns it on.
    id: "compass", label: "Sources", category: "brief", store: "display", field: "enable_compass", default: true,
    does: "What sets your priorities: your connected tools (Slack, Linear, your calendar…), your Linear queue and the other inputs, read each workday and while Follow-up is open.",
    off: "Off: nothing is read (no sources, queue sweep or inputs), no model calls, no notes, suggestions or Nobody's-on-it rows, and AI priority ranks from Paseo alone. Sources and notes are kept.",
    tools: ["compass_find", "read_compass", "compass_note", "why_suggested", "brief_chat_search"],
    gates: [
      { id: "compass:read", kind: "background", where: "index.server.ts", guards: ["compass.tick()", "linearQueue.tick()", "briefSources.tick()", "compass?.read(", "compass!.readWithin(", "compass!.find(", "briefSources!.set(", "linearQueue!.open()", "linearQueue!.sweepNow("], what: "the morning and daytime reads, the queue sweep, the inputs' daily check, Read now and the plan's read" },
      { id: "compass:inputs", kind: "background", where: "index.server.ts", guards: ["briefSources!.gate(id)"], what: "the inputs AI priority reads (Linear, chat, calendar, mail, docs)" },
      { id: "compass:show", kind: "data", where: "index.server.ts", guards: ["compass.suggestions(", "compass.since(", "compass?.lines()", "compass.forRanker()", "compass?.digest()", "linearQueue?.needs().catch(", "priorityStore.read(); return"], what: "notes, suggestions, Nobody's-on-it rows, reason lines (a saved priority's Compass reason too), the Since block and the Assistant's Compass block" },
      { id: "compass:note", kind: "background", where: "index.server.ts", guards: ["compass!.note(", "compass!.why("], what: "pinning, telling and explaining notes (compass_note, why_suggested)" },
      { id: "compass:panel", kind: "surface", where: "client/why-it-matters.tsx", what: "the panel's Why it matters" },
      { id: "compass:since", kind: "surface", where: "client/overseer-panel.tsx", what: "the Assistant panel's read of the queue (moving its since) and the message's link to the queue screen" },
      { id: "compass:summary", kind: "surface", where: "client/settings.tsx", what: "Settings → Compass's line under the tab" },
    ],
  },
  {
    id: "overseer", label: "Assistant", category: "agents", store: "display", field: "enable_overseer", default: true,
    does: "A coordinating agent with a digest of every workspace each turn, on Home and in its own chat.",
    off: "Off: no digest, no recreation, no Home row; an Assistant already running is never archived.",
    // Its tools keep their own answers while it's off (overseer_status says so; start and restart are how it comes back).
    tools: [],
    gates: [
      { id: "overseer:run", kind: "background", where: "index.server.ts", what: "the digest, its backstop and the Assistant's recreation" },
    ],
  },
  {
    id: "ranker", label: "AI priority", category: "agents", store: "display", field: "enable_ranker", default: "install",
    does: "Ranks your work with a model, hourly on workdays and on new notes from your sources: Home's Priority order and its reasons.",
    off: "Off: no ranking runs and Priority falls back to Follow-up's own order.",
    tools: ["rerank_priorities"],
    gates: [
      { id: "ranker:run", kind: "background", where: "index.server.ts", what: "the scheduled and on-demand ranking" },
    ],
  },
  {
    id: "summaries", label: "Summaries", category: "agents", store: "display", field: "enable_summaries", default: true,
    does: "One sentence under each workspace's title, written by a small model.",
    off: "Off: no Summary job, read or row (invariant 242).",
    tools: ["workspace_about"],
    gates: [
      { id: "summaries:run", kind: "background", where: "index.server.ts", what: "every Summary job, ahead of time and on open" },
    ],
  },
  {
    id: "progress", label: "Progress runs", category: "agents", store: "agents", field: "enable_outside_runs", default: true,
    does: "Another plugin's runs (Progress) read-only: their asks in Needs you, the run line and the notice.",
    off: "Off: nothing of the run is read or shown.",
    tools: [],
    gates: [
      { id: "progress:read", kind: "background", where: "index.server.ts", what: "reading the runs" },
    ],
  },
  {
    id: "wait", label: "Wait for background jobs", category: "agents", store: "agents", field: "enable_wait", default: true,
    does: "Agents hand a long job to Follow-up and get one message when it ends, instead of polling.",
    off: "Off: no wait_* tools and no words about them.",
    tools: [],
    gates: [
      { id: "wait:run", kind: "background", where: "index.server.ts", what: "the wait tools and their runner" },
    ],
  },
];

export const FEATURE_IDS = FEATURES.map(f => f.id);
/**
 * The registry's own categories, each the Settings category its switch lives in. `follow.features`'s contract takes its
 * enum from here, so a feature in a new category can't fail its own read (tests/features-contract.test.ts).
 */
export const FEATURE_CATEGORIES = [...new Set(FEATURES.map(f => f.category))];
export const featureById = id => FEATURES.find(f => f.id === id) ?? null;
/** The feature a gate belongs to: the part before the colon. */
export const featureOfGate = gate => featureById(String(gate).split(":")[0]);

/**
 * Whether a feature is on, from its store's values (the Display document, agents.json, or brief.json, which carries
 * the Display switches). Only an explicit false is off; a missing or unreadable value is on (invariant 7). AI
 * priority's unset value is the install's default: off on a fresh install, on for an upgrade or an unknown one.
 */
export function featureOn(id, values, install = null) {
  const f = featureById(id);
  if (!f) return true;
  const v = values?.[f.field];
  if (typeof v === "boolean") return v;
  if (f.default === "install") return install !== "fresh";
  return f.default !== false;
}

/** Every feature's state, from the two stores, for `follow.features` and its readers. */
export function featureStates({ display, agents, install = null }) {
  return FEATURES.map(f => ({ id: f.id, label: f.label, category: f.category, on: featureOn(f.id, f.store === "agents" ? agents : display, install), does: f.does, off: f.off }));
}

/** The agent tools the switches take away (featuresOff in shared/agent-text.mjs adds these to the Display ones). */
export function featureToolsOff(values, agents = values) {
  return FEATURES.filter(f => f.tools.length && f.default !== "install" && !featureOn(f.id, f.store === "agents" ? agents : values)).flatMap(f => f.tools);
}

/** What a feature's refused call says, so the agent stops rather than retries. */
export const featureOffMessage = id => `${featureById(id)?.label ?? id} is turned off in Follow-up's settings. Carry on without it; don't retry. The developer can turn it on in Settings, or ask you to with set_feature.`;
