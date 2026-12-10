import { withLayouts } from "./layout-swap.mjs";
import { queryTokens, tokenize, tokenMatch } from "./match.mjs";
import { SETTINGS_INDEX, SETTINGS_INDEX_CATEGORIES } from "./settings-index.mjs";

/**
 * Settings search (invariant 268, `every-setting-is-findable`). Pure, over the index the build reads from the settings
 * screens themselves (shared/settings-index.mjs, scripts/settings-index.mjs), with the one word matcher every search
 * uses (`tokenMatch`, shared/match.mjs). Settings' own field, Home's search ("Setting" rows) and the agent's
 * find_action all call `searchSettings`, so the three agree.
 *
 * Every query token must match a word of the setting: its label, its section, its category, a select's choices, its
 * hint, or a plain word people use for it (SYNONYMS). Ranking: a setting whose label carries every token comes
 * first, then one found through its section, choices or synonyms, then through its hint or category; ties go to the
 * stronger match, then to the order the screens draw them. Plain JS so the stdio bridge can inline it.
 */

/**
 * Words people use for a setting that its own text doesn't say. Keyed by index id; tests/settings-search.test.ts
 * fails when an id here no longer exists, so a renamed setting can't leave its words behind.
 */
export const SYNONYMS = {
  "general.language.show-follow-up-in": "language locale translation",
  "general.how-follow-up-updates": "auto-update upgrade version install",
  "general.how-follow-up-updates.when-a-new-version-is-out": "auto-update automatic upgrade install",
  "general.how-follow-up-updates.channel": "beta prerelease stable",
  "general.how-follow-up-updates.release-notes": "changelog what's new",
  "general.help.report-an-issue": "bug feedback support problem idea",
  "general.setup.continue-setup": "onboarding wizard start again",
  "following.defaults.follow-every-workspace": "track tracking all",
  "following.defaults.auto-send-for-new-workspaces": "automatic repairs autosend",
  "following.advanced.pause-auto-send-after": "idle inactive active window rest stale autosend",
  "following.advanced.repairs-at-once": "concurrency parallel limit max autosend",
  "following.shipping-prs.workflows": "graphite github ship stack merge",
  "following.workflows.ship-with": "graphite github stack ship prs",
  "following.workflows.review-comments": "review threads fix",
  "following.pr-statistics": "stats metrics review time dashboard",
  "following.permissions.trust-bypass-agents": "approve approvals bypass yolo full access prompts",
  "following.projects": "repositories repos track",
  "reviewers.reviewer-lists": "code review reviewers people team",
  "agents.questions.while-a-question-is-open": "ask wait block",
  "agents.background-jobs.use-paseo-background-jobs": "wait background",
  "agents.helper-agents": "model provider llm claude codex effort",
  "agents.helper-agents.summaries": "about description title one line model",
  "agents.helper-agents.assistant": "overseer ask chat model",
  "agents.helper-agents.ai-priority": "ranker ranking rank sort order model",
  "agents.helper-agents.recovery": "rebuild lost tracking model",
  "display.in-your-chats.composer-pill": "badge chip message box",
  "display.in-your-chats.cards-in-chats": "timeline rows",
  "display.in-the-sidebar.follow-up": "navigation nav menu sidebar item home row",
  "display.in-the-sidebar.catch-up": "sidebar row inbox triage",
  "display.in-the-sidebar.dispatch": "sidebar row new start work",
  "display.where-it-shows.workspace-header-button": "icon toolbar dot",
  "display.where-it-shows.needs-you-inbox": "notifications alerts flag",
  "display.keyboard.search-from-anywhere": "shortcut hotkey keybinding key",
  "display.keyboard": "shortcut hotkey keybinding keys",
  "display.opening-from-the-sidebar-and-home.new-workspace-view-beta": "layout reader index try",
  "brief.when.morning-read-at": "schedule time sweep morning brief",
  "brief.what-sets-your-priorities": "sources priorities linear slack calendar",
};

/** Words that say what to do with a setting rather than which one: optional in a query. */
const TOGGLE_WORDS = new Set(["turn", "off", "on", "enable", "enabled", "disable", "disabled", "toggle", "switch", "stop", "start", "hide", "show"]);
const ACTION_WORDS = new Set([...TOGGLE_WORDS, "the", "a", "an", "my", "to", "for", "of", "in", "how", "where", "change", "set", "setting", "settings", "is", "do", "i"]);

const FIELD = {
  label: { weight: 100, tier: 0, name: "Label" },
  also: { weight: 90, tier: 0, name: "Also" },
  synonyms: { weight: 60, tier: 1, name: "Also called" },
  options: { weight: 50, tier: 1, name: "Choice" },
  section: { weight: 45, tier: 1, name: "Section" },
  hint: { weight: 25, tier: 2, name: "Hint" },
  category: { weight: 20, tier: 2, name: "Category" },
};
const titleOf = new Map(SETTINGS_INDEX_CATEGORIES.map(c => [c.id, c.title]));
/** @param {string} id */
export const settingsCategoryTitle = id => titleOf.get(id) ?? id;

/** Each entry's searchable fields, tokenized once. */
function prepare(index) {
  return index.map((entry, order) => {
    const fields = [
      ["label", entry.label], ...(entry.also ?? []).map(a => ["also", a]), ["synonyms", SYNONYMS[entry.id] ?? ""],
      ...entry.options.map(o => ["options", o]), ["section", entry.section ?? ""], ["hint", entry.hint ?? ""], ["category", settingsCategoryTitle(entry.category)],
    ].filter(([, text]) => text).map(([field, text]) => ({ field, text, tokens: tokenize(text) }));
    return { entry, order, fields };
  });
}
const PREPARED = new WeakMap();
const prepared = index => { let p = PREPARED.get(index); if (!p) { p = prepare(index); PREPARED.set(index, p); } return p; };

const merge = ranges => {
  const out = [];
  for (const r of [...ranges].sort((a, b) => a[0] - b[0])) { const last = out.at(-1); if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([...r]); }
  return out;
};

/**
 * The settings matching every word of `query`, best first, then what the query typed on another keyboard layout finds
 * (`layoutQuery` on those; invariant 283): גשט finds "day". `physical`: the query rebuilt from the keys pressed (web).
 * An empty query matches nothing.
 * @param {string} query
 * @param {readonly import("./settings-search.d.mts").SettingEntry[]} [index]
 * @param {string | null} [physical]
 * @returns {import("./settings-search.d.mts").SettingHit[]}
 */
export function searchSettings(query, index = SETTINGS_INDEX, limit = 50, physical = null) {
  return withLayouts(query, q => searchTyped(q, index), { keyOf: h => h.entry.id, physical })
    .map(r => r.layoutQuery ? { ...r.hit, layoutQuery: r.layoutQuery } : r.hit).slice(0, limit);
}

/** @param {string} query @param {readonly import("./settings-search.d.mts").SettingEntry[]} index */
function searchTyped(query, index) {
  const all = queryTokens(query);
  if (!all.length) return [];
  // "turn off Compass", "enable the pill": the verb says what to do with a switch, not which setting it is. Such words
  // count when a setting has them, are never required, and lift switches; a query of only such words keeps them.
  const optional = all.filter(q => ACTION_WORDS.has(q));
  const qs = optional.length < all.length ? all.filter(q => !ACTION_WORDS.has(q)) : all;
  const toggling = optional.some(q => TOGGLE_WORDS.has(q));
  const phrase = query.trim().toLowerCase().replace(/\s+/g, " ");
  const hits = [];
  for (const { entry, order, fields } of prepared(index)) {
    let score = 0, tier = 0, strength = 2, ok = true;
    const ranges = new Map();
    for (const q of qs) {
      let best = 0, bestTier = 3, bestField = null;
      for (const f of fields) {
        for (const t of f.tokens) {
          const m = tokenMatch(q, t.t);
          if (!m) continue;
          if (t.end > t.start) { const list = ranges.get(f) ?? []; list.push([t.start, t.end]); ranges.set(f, list); }
          const w = m * FIELD[f.field].weight;
          if (FIELD[f.field].tier < bestTier || (FIELD[f.field].tier === bestTier && w > best)) { best = w; bestTier = FIELD[f.field].tier; bestField = { f, m }; }
        }
      }
      if (!bestField) { ok = false; break; }
      score += best; tier = Math.max(tier, bestTier);
      strength = Math.min(strength, bestField.m >= 0.85 ? 2 : bestField.m >= 0.45 ? 1 : 0);
    }
    if (!ok) continue;
    if (qs !== all) for (const q of optional) if (fields.some(f => f.tokens.some(t => tokenMatch(q, t.t) >= 0.85))) score += 10;
    if (toggling && entry.kind === "switch") score += 30;
    const label = fields[0];
    if (label.text.toLowerCase().includes(phrase)) score += 40;
    // The setting named exactly what was typed ("Compass": its switch) beats one whose label only contains it.
    if (label.text.toLowerCase() === qs.join(" ")) score += 20;
    // A section ranks just above its own settings for the same words: it's where they live.
    if (entry.kind === "section") score += 5;
    const labelRanges = merge(ranges.get(label) ?? []);
    // Where else it matched, when the label doesn't explain every word: the best other field, with its words marked.
    const explained = qs.every(q => label.tokens.some(t => tokenMatch(q, t.t)));
    let via = null;
    if (!explained) {
      const other = fields.filter(f => f !== label && ranges.get(f)?.length).sort((a, b) => FIELD[a.field].tier - FIELD[b.field].tier || ranges.get(b).length - ranges.get(a).length)[0];
      if (other) via = { field: other.field, label: FIELD[other.field].name, text: other.text, ranges: merge(ranges.get(other)) };
    }
    hits.push({ entry, score, rank: { tier, strength }, order, labelRanges, via });
  }
  hits.sort((a, b) => a.rank.tier - b.rank.tier || b.rank.strength - a.rank.strength || b.score - a.score || a.order - b.order);
  return hits;
}

/**
 * Hits grouped by category, in the order the categories' tabs show, each group keeping its hits' rank order.
 * @param {readonly import("./settings-search.d.mts").SettingHit[]} hits
 */
export function groupSettingHits(hits) {
  const groups = SETTINGS_INDEX_CATEGORIES.map(c => ({ category: c.id, title: c.title, hits: hits.filter(h => h.entry.category === c.id) })).filter(g => g.hits.length);
  // The group holding the best hit leads, so the top result is the first row.
  const lead = hits[0]?.entry.category;
  return lead ? [...groups.filter(g => g.category === lead), ...groups.filter(g => g.category !== lead)] : groups;
}

/**
 * For "No settings match": the category where most of the query's words show up on their own, or null. It points
 * somewhere useful when the words are right but don't all sit on one setting.
 * @param {string} query
 */
export function closestCategory(query, index = SETTINGS_INDEX) {
  const qs = queryTokens(query);
  if (!qs.length) return null;
  const count = new Map();
  // Only a word found on a label, section, choice or synonym counts: a hint-only near miss ("theme" ~ "them") points nowhere.
  for (const q of qs) for (const hit of searchSettings(q, index, Infinity)) if (hit.rank.tier < 2) count.set(hit.entry.category, (count.get(hit.entry.category) ?? 0) + 1 / (1 + hit.rank.tier));
  const best = [...count].sort((a, b) => b[1] - a[1])[0];
  return best ? { category: best[0], title: settingsCategoryTitle(best[0]) } : null;
}

/** "Following → Advanced → Repairs at once": where a setting lives, in its screen's words. */
export const settingPath = entry => [settingsCategoryTitle(entry.category), entry.section, entry.label].filter(Boolean).join(" → ");

/**
 * What find_action adds for a query: the settings it names, with where they live, so an agent can point the
 * developer at one or pick the tool that reads or changes it (each tool says which Settings screen it covers).
 * @param {string} query
 */
export function settingsForAgent(query, limit = 5) {
  return searchSettings(query, SETTINGS_INDEX, limit).map(h => ({ setting: `Settings → ${settingPath(h.entry)}`, ...(h.entry.hint ? { hint: h.entry.hint.length > 160 ? `${h.entry.hint.slice(0, 159)}…` : h.entry.hint } : {}) }));
}
