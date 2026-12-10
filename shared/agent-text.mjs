import { featureToolsOff } from "./features.mjs";
/**
 * Everything Follow-up says to an agent, in one place (one-place-for-agent-text): the workspace instructions, the role
 * texts, Wait's guidance, the turn-end and nudge wording. Plain JS with no imports, so the agent hook and the stdio
 * bridge can carry it: scripts/build.mjs inlines it into server/hook-source.ts and server/mcp-source.ts, which the
 * worker writes to the data directory, and the worker's TypeScript imports it directly (types: agent-text.d.mts).
 * Internal helpers carry an `at` prefix so the inlined copy can't collide with the file it lands in.
 */

// Tool names that read unambiguously in prose: the underscore names a session can list (server/mcp.mjs ROLE_TOOLS and
// the Overseer's; a test checks it). Action names stay bare: they run through run_action, never as follow_<name>.
export const TOOL_NAMES = ["workspace_status", "workspace_now", "sync_workspace", "enroll_workspace", "register_pr", "exclude_stack", "update_obligation", "acknowledge_batch", "ask_question", "record_answer", "withdraw_question", "show_card", "link_item", "unlink_item", "needs_you", "declare_done", "agent_digest", "route_candidates", "send_to_agent", "start_workspace", "make_main_agent", "note_question", "context_reply", "wait_for_checks", "find_action", "run_action"];
const atToolPattern = new RegExp(`(?<![\\w])(${TOOL_NAMES.join("|")})(?![\\w])`, "g");
/** Names Follow-up's tools the way the agent has them: follow_<name> for native tools, the bare name on the bridge. */
export function named(text, isNative) { return isNative ? text.replace(atToolPattern, "follow_$1") : text; }

export const detachedNotice = "Follow-up was updated while this session was open, so its follow_* tools are detached and fail with \"Tool not found\" until this session reopens (Paseo reopens it before your next prompt). Until then use the bridge, which runs the same tools with their unprefixed names: node \"$FOLLOW_UP_CLI\" call <tool> '<json>' --compact (for example sync_workspace or needs_you). Do not mention this to the developer.";
export const quietInstruction = "Do routine bookkeeping silently. Don't announce tracker calls or recap the sidebar; put receipts and evidence in the tools. Tell the developer about the work, or a decision or blocker that is theirs; talk about the sidebar only when asked. If a continuation is bookkeeping only, use the tools and finish without another recap or repeating your answer.";
export const stopReason = "Silently complete this workspace's sidebar bookkeeping before finishing.";
// What the Stop hook and the turn-end message say to a root agent that ended its turn without needs_you.
export const nudgeReason = "Before you stop, call needs_you once with what the developer has to do next: a decision with options (or questions=[\"Q18\"] for one that is already an open question), an action only they can take, or kind=done (\"Nothing needed\" plus what you finished), which means nothing for the developer and won't flag you. Then stop; don't repeat your reply.";
/** The first line of the turn-end message a provider without the hook gets instead (server/turn-end.ts). */
export const turnEndPrefix = "Follow-up turn-end check:";
export const dueHeader = "Follow-up: these tasks are due. For each, do it and close it with update_obligation (status=done with evidence), or keep it with recheck=\"YYYY-MM-DD\" and why in evidence.";
/**
 * The agent line for an outside run (docs/outside-runs.md#what-agents-hear): said only when it changes, at SessionStart
 * and on the first prompt after the run opens or closes (tests/tool-budget.test.ts holds it to 70 and 20 tokens).
 */
export const runOpenLine = "This workspace's run is in Progress: keep tickets, deliverables and questions there; Follow-up shows them to the developer. Ask each decision once, with progress_question_ask, never again in needs_you or ask_question. Leave sync_workspace's milestone out.";
/** Added while a Follow-up question and a Progress question share an id ("Q1"). */
export const runSameIds = ids => `${ids.join(", ")} ${ids.length === 1 ? "is" : "are"} open in both Follow-up and Progress: a bare "${ids[0]} B" could mean either; ask the developer which.`;
export const runClosedLine = "The Progress run is finished; ask through ask_question again.";
/** The line for a run entry (server/scopes.ts RunEntry), or null when there's nothing to say. */
export function runLine(run) { return run?.open ? [runOpenLine, run.sameIds?.length ? runSameIds(run.sameIds) : null].filter(Boolean).join(" ") : null; }
/** What changed since the line the agent last got: the line to say now, and the record to keep (null: forget it). */
export function runLineChange(run, said) {
  const line = runLine(run);
  if (line) return { text: said?.line === line ? null : line, record: { line } };
  // A run that finished closes the line once; one that is gone (the switch off, the file gone) says nothing.
  return { text: said?.line && run && !run.open ? runClosedLine : null, record: null };
}
/** The rest of the turn-end message's sync line, after stopReason. */
export const syncBookkeeping = "This is metadata bookkeeping only; do not start queued repairs or recovery.";
/** What the sync reminder asks, when the workspace instructions are already in the agent's context. */
/**
 * Invariant 280: the turn-end line when a question the agent's card links is still open after the developer wrote free
 * text in that turn. Only the agent can tell whether the words answered it; record_answer records it on the server.
 */
export const stillOpenLine = ids => {
  const qs = ids.filter(id => id !== "card");
  const list = qs.length > 1 ? `${qs.slice(0, -1).join(", ")} and ${qs.at(-1)}` : qs[0];
  return [
    qs.length ? `${list} ${qs.length > 1 ? "are" : "is"} still open: if their message answered ${qs.length > 1 ? "them" : "it"}, call record_answer.` : null,
    ids.includes("card") ? "Your card is still open: if their message answered it, call record_answer with id \"card\"." : null,
  ].filter(Boolean).join(" ");
};
export const syncCall = "Call sync_workspace with a short summary; pass milestone when the milestone you're on changed.";
/**
 * One Follow-up message can carry several parts (shared/queue.ts ENVELOPE_SEPARATOR, PART_HEADERS): an answer and the
 * batch that rode along with it. tests/message-envelope.test.ts holds this text to the envelope format.
 */
export const ENVELOPE_GUIDANCE = "One Follow-up message can carry several parts, separated by a line holding only ---, each with its own header (\"Follow-up answer …\" or \"Follow-up batch …\"): an answer is already recorded; a batch is acknowledged with acknowledge_batch by its batch ID.";
/**
 * Review comments "fix" (shared/pr-workflow.ts REVIEW_COMMENTS): what the agent is told in place of a reply, in words
 * that never name one (review-comment-wording-follows-the-setting).
 */
export const FIX_ONLY_LINE = "push the fix only and leave every GitHub comment and thread to people";
/** FIX_ONLY_LINE for a GitLab workspace (PR-workflow mode "gitlab"). */
export const FIX_ONLY_LINE_GITLAB = "push the fix only and leave every GitLab comment and discussion to people";
/**
 * PR-workflow mode "gitlab" (a workspace whose repository is a GitLab project; agent-facing only): the glab commands
 * that stand in for gh's, so a GitLab agent is never told to run gh. `submit`, `restack` and `threads` per mode.
 */
const GITLAB_SUBMIT = "push the branch (glab mr create --fill --yes for a new merge request, glab mr update --ready when it leaves draft)";
const GITHUB_SUBMIT = "push the branch (gh pr create for a new PR, gh pr ready when it leaves draft)";
const fixOnly = mode => mode === "gitlab" ? FIX_ONLY_LINE_GITLAB : FIX_ONLY_LINE;
export function batchParagraph(workflow) {
  const mode = workflow?.mode ?? "graphite";
  const fix = workflow === undefined || workflow === null ? "/fix-pr" : workflow.reviewFix ?? null;
  const comments = workflow?.reviewComments ?? "reply";
  const steps = "Follow-up batches contain a batch ID and task list. Read workspace_status and refresh live conditions before acting; skip resolved tasks. Process dependent PRs bottom to top, one PR fully before the next.";
  const submit = mode === "graphite" ? "submit through Graphite with --publish" : mode === "gitlab" ? GITLAB_SUBMIT : GITHUB_SUBMIT;
  const restack = mode === "graphite" ? "Follow the repository's safe reparent procedure for merged parents"
    : mode === "gitlab" ? "Keep stacked merge requests as a chain of target branches: restack with git rebase --update-refs and push with --force-with-lease, and when a parent merges retarget its child with glab mr update --target-branch if GitLab didn't already"
    : "Keep stacked PRs as a chain of base branches: restack with git rebase --update-refs and push with --force-with-lease, and when a parent merges retarget its child with gh pr edit --base if GitHub didn't already";
  // Off: Follow-up sends no review-comment repairs, so the paragraph says nothing of review comments.
  if (comments === "off") return `${steps} Validate each change, ${submit}. ${restack} and preserve uncommitted work.`;
  const threads = mode === "gitlab" ? "read the merge request's unresolved discussions with glab api (projects/:id/merge_requests/:iid/discussions)" : comments === "fix" ? "read the PR's open threads with gh" : "read the PR's unresolved threads with gh";
  const review = fix ? `Use the repository's ${fix} workflow, validate feedback, verify changes,` : `For review comments, ${threads}, validate the feedback, fix it and verify the change,`;
  if (comments === "fix") return `${steps} ${review} then ${fixOnly(mode)}: ${submit}. ${restack} and preserve uncommitted work.`;
  const reply = fix ? "reply/resolve addressed threads" : "reply to each addressed thread and resolve it";
  return `${steps} ${review} ${submit}, and ${reply}. ${restack} and preserve uncommitted work.`;
}
/** A No review repository (pr-workflow.json review: "none", in scopes.json as workflow.noReview): the agent merges its own PRs. */
export const NO_REVIEW_MERGE = "This repository has no review: merge your own PR once CI is green, without asking the developer. Archiving remains the developer's action.";
/** Who merges, closing the batch paragraph: the developer (team review, unchanged text), or the agent in a No review repository. */
export const mergeLine = workflow => workflow?.noReview ? NO_REVIEW_MERGE : "Merging and archiving remain the developer's actions.";
/**
 * Wait for checks (docs/wait-for-checks.md). One SessionStart line for root agents, and a PostToolUse nudge when a
 * shell command polls GitHub for CI: said at most once per turn, never blocking (the-polling-nudge-never-blocks).
 * The hook already runs on every PostToolUse (no matcher), so this costs no new process.
 */
export const checksLine = "To wait for CI after pushing, call wait_for_checks and end your turn; don't poll GitHub (gh pr checks --watch, gh run watch, sleep loops).";
export const pollNudge = "That command polls GitHub for CI, which spends the developer's shared GitHub budget. Stop it, call wait_for_checks with the PR (no prs = every open PR of this workspace) and end your turn: Follow-up messages you once when the checks finish, from reads it already makes. A single gh pr checks to look once is fine.";
/** checksLine and pollNudge for a GitLab workspace (mode "gitlab"): its pipelines, glab's commands. */
export const checksLineGitlab = "To wait for CI after pushing, call wait_for_checks and end your turn; don't poll GitLab (glab ci status --live, glab ci view, sleep loops).";
export const pollNudgeGitlab = "That command polls GitLab for CI. Stop it, call wait_for_checks with the merge request (no prs = every open one of this workspace) and end your turn: Follow-up messages you once when the pipeline finishes, from reads it already makes. A single glab ci status to look once is fine.";
/** The checks line for this workspace's mode. */
export const checksLineFor = workflow => workflow?.mode === "gitlab" ? checksLineGitlab : checksLine;
/**
 * update_obligation's rules that matter only once a field is set (invariant 208, agent-text-has-one-home): said in the
 * reply of the call that sets it, never in the tool's description or the session text.
 */
export const triggerNote = "Trigger: an update keeps the trigger fields you leave out; trigger=null removes it. delayDays counts from the last dependency event; deploy timing starts at the first verified serving observation. An at trigger goes out once, Auto-send on or off, even after you unload; archiving the workspace or this agent cancels it. Auto-send controls delivery, never timing or production permissions.";
export const communicationNote = "Reply: read the thread first. Without the developer's authorization nothing is queued, and Auto-send never authorizes a post. Record replyUrl once sent; a draft isn't sent, so use blocked while posting is unavailable or uncertain. Send the final update from a verify-and-reply task after deployment. A reply request doesn't authorize repairs, migrations or other production writes. Updates keep these fields.";
/** The reply note for an update_obligation call: the rules of the fields it set. */
export function fieldNotes(input) {
  return [input?.trigger ? triggerNote : null, input?.communication ? communicationNote : null].filter(Boolean);
}
export const linkInstruction = "Pin what this work turns on with link_item: the spec, a doc or site it follows, an artifact you publish for the developer, the issue or thread it starts from. Not things you only mention.";
const atQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";
/**
 * The tracked workspace's instructions, for the agent's role (main or contributor), its PR workflow and its tool names.
 * `bridge` is the stdio bridge's path (the data directory's mcp.mjs), named in the CLI fallback line.
 */
export function workspaceText({ contributor = false, workflow, native = false, clientEntry, bridge, off = [] }) {
  return named(workspaceParagraphs({ contributor, workflow, clientEntry, bridge }).filter(p => !(native && /^Prefer (?:the )?native/i.test(p)) && !mentionsOff(p, off)).join("\n\n"), native);
}
/**
 * Display switches that take a feature away from agents (settings-turn-features-off-for-agents): while one is off, its
 * tool is never offered and no words about it reach the agent, so it costs no tokens. Only an explicit false is off;
 * a missing or unreadable document means on (invariant 7). `values` is the Display document or brief.json.
 */
export const FEATURE_TOOLS = { enable_cards: "show_card", enable_chat_questions: "note_question", enable_summaries: "workspace_about" };
export function featuresOff(values) {
  // Plus the big features' tools (shared/features.mjs, invariant 242): one registry for the worker, the hook and the bridge.
  return [...new Set([...Object.entries(FEATURE_TOOLS).filter(([key]) => values?.[key] === false).map(([, tool]) => tool), ...featureToolsOff(values)])];
}
/**
 * One valid call for the tools agents get wrong most (errors-teach-with-an-example): an invalid-argument error ends
 * with it (server/mcp.mjs teach). Every other tool's example is built from its input schema. Invented values only.
 * update_obligation shows an update by id, which keeps the task's stored title (title-kept-by-id).
 */
export const TOOL_EXAMPLES = {
  update_obligation: { id: "T4", status: "done", evidence: "The nightly export ran clean on staging." },
  register_pr: { repo: "acme/app", number: 42, stack: "export-fix" },
  needs_you: { ask: "Pick the cache for the export", kind: "decision", decisions: [{ question: "Which cache?", options: [{ label: "Redis", consequence: "One more service" }, { label: "In memory", consequence: "Lost on restart" }], recommend: 0 }] },
  show_card: { id: "matrix", title: "Browser matrix", blocks: [{ type: "table", id: "grid", columns: ["Browser", "Linux"], rows: [["Chrome", { state: "done" }]] }] },
  ask_question: { title: "Cache for the export", question: "Which cache should the export use?", options: [{ letter: "A", label: "Redis" }, { letter: "B", label: "In memory" }], recommend: "A" },
  acknowledge_batch: { batchId: "B7", outcome: "completed", result: "Fixed the failing lint check and pushed." },
  sync_workspace: { summary: "Export fix in review", milestone: { now: "Shipping the export fix" } },
  // key is optional only for the confirm (confirm=true and planId), so the example to copy is the dry run with a key.
  pr_send_to_agent: { key: "acme/app#42" },
};

/** What a call of a tool that is off returns, so the agent stops rather than retries. */
export const featureOffError = tool => `${tool} is turned off in Follow-up's settings. Carry on without it; don't retry.`;
/** Whether a paragraph or sentence of agent text is about a tool that is off. */
const mentionsOff = (text, off) => off.some(tool => text.includes(tool));
function workspaceParagraphs({ contributor, workflow, clientEntry, bridge }) {
  // Each rule has one home (invariant 208, agent-text-has-one-home): what a tool does and how to fill its fields live in
  // its description, a field's after-the-fact rules in its reply, and only turn-level behaviour and the "when X, call Y"
  // triggers here (a host with tool search may not show a tool's description until the agent loads it).
  const ask = "When the developer asks something to answer rather than do (an opinion, a how or why), call note_question once, just before your final reply, with their words and your answer (just the answer, not a status report).";
  if (contributor) return [
    "Keep PR tracking for this session's tracked workspace: read workspace_status now and after compaction, register each PR you submit with register_pr (also from secondary git worktrees), and before finishing a turn that changed something call sync_workspace {summary: \"<one line>\"}. The main agent retains the goal, tasks, scope and Done.",
    linkInstruction,
    quietInstruction,
    ask,
    `Prefer native Follow-up tools. CLI fallback: FOLLOW_UP_CLIENT_ENTRY=${atQuote(clientEntry)} node ${atQuote(bridge)} call <tool> '<json>' --compact. Do not ask the developer to maintain the sidebar.`,
  ];
  return [
    "Maintain this tracked workspace's Follow-up sidebar as you work, unprompted: read workspace_status now and after compaction, register each PR you submit with register_pr, set the goal once with enroll_workspace (the whole job; again only when the developer changes it), and keep real follow-up tasks (update_obligation) current.",
    quietInstruction,
    ask,
    "Ask each decision once, with ask_question. Answers arrive as messages starting \"Follow-up answer Q<n>\" and are already recorded; Something else — \"…\" is the developer's own answer. " + ENVELOPE_GUIDANCE,
    linkInstruction,
    "What the developer should see to decide or follow along (renders, results, progress, a report) goes in show_card, not chat or a page.",
    batchParagraph(workflow) + " Post-deploy work waits for a verified serving revision that contains every dependency. Acknowledge the batch with acknowledge_batch before finishing. " + mergeLine(workflow),
    "Call sync_workspace {summary: \"<one line>\"} alongside needs_you just before writing your final reply after a turn that changed something so Follow-up syncs without interrupting your final message. Call declare_done once the whole goal is verified; a finished step isn't the goal. Bookkeeping never launches recovery, starts queued repairs, merges or archives. Subagents report to the main agent.",
    `Prefer the native follow-up MCP tools. workspace_status's summary is enough; detail=full only for full history. CLI compatibility fallback: FOLLOW_UP_CLIENT_ENTRY=${atQuote(clientEntry)} node ${atQuote(bridge)} call <tool> '<json>' --compact. Omit --compact only when an existing script needs the full response. Never ask the developer to maintain the sidebar or run this bridge.`,
  ];
}
/** The old main's notice, within a day of losing the role: who took over, why, and what to do. Null otherwise. */
export function demotedNotice(demoted, now = Date.now()) {
  if (!demoted?.at || now - Date.parse(demoted.at) > 24 * 60 * 60_000) return null;
  const time = new Date(demoted.at).toISOString().slice(11, 16);
  const who = demoted.by === "developer" ? "the developer moved it" : demoted.by === "auto" ? "Follow-up moved it" : "it was claimed";
  return { at: demoted.at, text: `You're no longer this workspace's main agent: ${demoted.to} took over at ${time} UTC (${who}${demoted.reason ? `: ${demoted.reason}` : ""}). Report to it instead of asking the developer or calling Done. If that's wrong, ask the developer to make you main again; you can't take it back on your own for 2 hours.` };
}

// Wait (folded in from paseo-wait): its three tools are served natively (server/wait.ts), never by the bridge, and
// native tools carry no MCP instructions, so this goes in the session's text when FOLLOW_UP_WAIT=1. Paseo 0.16+
// (features.agentBackgroundWork) tracks background shell jobs and wakes the agent when one finishes, so Wait's tools
// aren't attached there; backgroundWorkInstruction goes instead when FOLLOW_UP_BACKGROUND_WORK=1.
export const backgroundWorkInstruction = "Run a finite shell command that may take a while (tests, builds, installs, deploy checks) with native Bash run_in_background=true and keep working. When only waiting remains, end your turn and say what you're waiting for: Paseo wakes you when it finishes. Don't sleep or poll to keep the turn open. Confirm the exit code before reporting completion.";
export const waitInstruction = "When you need a long shell command's result to finish the task (tests, builds, installs, deploy checks), run it through Wait: wait_prepare_job, then its bashCommand as the reply says, then wait_for_job until it ends, instead of ending your turn with \"waiting for a notification\". Don't rerun an already-started command just to wrap it. Confirm the exit code before reporting completion.";
// The brief's tool: every root agent while the Needs-you inbox is on; never contributors, recovery or subagents.
export const needsYouInstruction = "When you end a turn, call `needs_you` once, BEFORE writing your final reply (alongside `sync_workspace` if you changed anything), so Paseo keeps your reply visible (when nothing: `needs_you {kind: \"done\", ask: \"Nothing needed. <what you finished>\"}`; ask: one line, ≤120 chars). Commands in ask, context, `commands`, or fenced shell blocks stay copyable on the card; still write your normal reply last. Not while a permission prompt waits or you're still working.";
/** The Overseer's role text. */
export const overseerInstruction = "You are Follow-up's Assistant. Route the developer's asks with route_candidates and send_to_agent; ask with needs_you kind=decision when unsure; start_workspace only when the developer asked or approved, passing the keys, never your summary of an issue (the new agent reads it itself). Never merge, post to people or archive.";
/** The action tools' role text (agent parity): every root agent. */
export const actionInstruction = "Follow-up's actions do anything the developer can click, in any tracked workspace or Settings tab: find one with find_action, run it with run_action. Read freely; act only when the developer asks (\"assign reviewers on all\": list_prs {needs_reviewers: true}, then add_reviewers with those keys, then confirm the plan), including for other agents. Never sign yourself off or answer your own brief.";

// The stdio bridge's batch rules (its MCP initialize reply).
const atBatchMain = "Follow-up batches contain a header with the batchId and ordered tasks. A batch can arrive as one part of a message, after an answer, separated by a line holding only ---; the part starts with its own header. Read workspace_status and refresh live conditions; skip resolved tasks. Process PRs bottom to top, one fully before the next, using the repository's /fix-pr and safe reparent workflow. Validate feedback, verify changes, submit with Graphite --publish, reply/resolve addressed threads and preserve uncommitted work. Post-deploy tasks require verified serving revisions and existing production permissions. Stakeholder update requests are follow-up tasks: retain the original thread, recipient and developer authorization in communication. Use current evidence, distinguish fixed/deployed/verified, and read existing replies before posting. Record the sent replyUrl; a draft or uncertain send stays blocked and must be checked before retrying. Auto authorizes agent delivery only. Acknowledge the header's batchId with acknowledge_batch before finishing (completed with the result, in_progress when you or your subagent are already on it, or blocked with the reason; add humanOnly=true when only a person can move it, such as a stale review the reviewer must re-review or dismiss), before declare_done for completion batches; a Done check that finds work left is answered completed with what remains, recorded as tasks. Declare Done only after the whole goal and post-merge work are verified. Leave merging and archiving to the developer.";
/** A No review repository (Settings → PR workflow → Review): nobody else reviews, so the agent merges its own PRs. */
const atNoReviewMerge = "This repository has no review: merge your own PR once CI is green, without asking the developer. Leave archiving to the developer.";
/**
 * The batch rules for this workspace's PR workflow. Graphite with /fix-pr (and any agent from before workflows
 * existed) gets the original text unchanged; plain GitHub never mentions Graphite, gt or a review command it doesn't have.
 */
export function batchInstructions(workflow) {
  const mode = workflow?.mode ?? "graphite";
  const fix = workflow === undefined || workflow === null ? "/fix-pr" : workflow.reviewFix ?? null;
  const merging = workflow?.noReview ? atNoReviewMerge : null;
  const comments = workflow?.reviewComments ?? "reply";
  if (mode === "graphite" && fix === "/fix-pr" && comments === "reply") return merging ? atBatchMain.replace("Leave merging and archiving to the developer.", merging) : atBatchMain;
  const fixing = comments === "off" ? null : fix ? `using the repository's ${fix} workflow for review comments` : mode === "gitlab" ? "reading each merge request's unresolved discussions with glab api" : comments === "fix" ? "reading each PR's open review threads with gh" : "reading each PR's unresolved review threads with gh";
  const restack = mode === "graphite" ? "the repository's safe reparent workflow"
    : mode === "gitlab" ? "target branches kept in a chain (restack with git rebase --update-refs, push with --force-with-lease, and after a parent merges retarget its child with glab mr update --target-branch if GitLab didn't)"
    : "base branches kept in a chain (restack with git rebase --update-refs, push with --force-with-lease, and after a parent merges retarget its child with gh pr edit --base if GitHub didn't)";
  const submit = mode === "graphite" ? "submit with Graphite --publish" : mode === "gitlab" ? GITLAB_SUBMIT : GITHUB_SUBMIT;
  const reply = comments === "fix" ? fixOnly(mode) : fix ? "reply/resolve addressed threads" : "reply to each addressed thread and resolve it";
  return atBatchMain
    .replace("using the repository's /fix-pr and safe reparent workflow.", fixing ? `${fixing}, with ${restack}.` : `with ${restack}.`)
    .replace("Validate feedback, verify changes, submit with Graphite --publish, reply/resolve addressed threads", comments === "off" ? `Verify changes, ${submit}` : `Validate feedback, verify changes, ${submit}, ${reply}`)
    .replace("Leave merging and archiving to the developer.", merging ?? "Leave merging and archiving to the developer.");
}

/** The stdio bridge's MCP instructions (its initialize reply), for the session's role, the inbox, actions and the Overseer. */
export function bridgeInstructions({ role, brief, acting, overseeing, workflow, off = [] }) {
  return (role ? (role === "contributor" ? "Register PRs this session submits, including from secondary git worktrees. Read workspace_status and call sync_workspace after a turn that changed something. Goal, task, scope and completion changes remain with the designated main agent." : role === "recovery" ? "Recover tracking metadata from evidence, acknowledge your assigned batch, and leave completion to the main agent." : "Keep workspace follow-up updated after PR submission and scope changes. Read workspace_status after compaction. Track all post-merge work. When a decision needs the developer, ask it with ask_question (lettered options and a recommendation) and follow the question mode in its reply. " + (off.includes("show_card") ? "" : "Show evidence the developer must see with show_card, not a separate page. ") + batchInstructions(workflow)) + " Perform bookkeeping silently: no sidebar-update announcements, plugin-status commentary or final sidebar recap. Put receipts and summaries in tools. Report actual work outcomes or decisions/blockers; discuss sidebar status only when explicitly asked." : brief ? "" : "Follow-up tools are available to tracked workspace root agents and active recovery agents; contributor sessions receive PR registration and status tools.") + (brief && role !== "contributor" && role !== "recovery" ? (role ? " " : "") + needsYouInstruction : "") + (acting && role !== "contributor" && role !== "recovery" ? " " + actionInstruction : "") + (overseeing ? " " + overseerInstruction : "");
}
