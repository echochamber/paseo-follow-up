/**
 * The Markdown agents actually write, parsed into blocks and inline spans for client/rich-text.tsx (`RichText
 * markdown`): paragraphs, headings, bullet and numbered lists, fenced code, quotes, rules; inline code, bold, italic,
 * strikethrough, `[label](url)` links and `![alt](src)` images (an image span: its alt text with the source, for any
 * source; client/text-image.tsx draws it as a thumbnail or a quiet "Image" chip, never the raw link), and GitHub's
 * extras PR descriptions use (invariant 374, `pr-bodies-read-githubs-markdown`): tables (alignment from the delimiter
 * row), task list boxes, and `<details>` with its `<summary>` as a fold. Pure and small on purpose: no HTML is ever
 * produced, and `<details>`/`<summary>` are the only tags read as structure (an agent's `<b>` stays the literal text
 * `<b>`), nothing is dropped (every word of the source is in some span), and anything this doesn't recognise reads
 * as the text it is. Bare URLs and `owner/repo#123` are linked later, by
 * shared/links.ts, inside each plain span.
 */

/** `image`: the source of a `![alt](src)` span (`text` is its alt, or "Image" when it has none). `file`: local `file://` path with optional `:line` suffix. */
export type MdSpan = { text: string; code?: true; bold?: true; italic?: true; strike?: true; url?: string; file?: string; image?: string };
/** A table column's alignment, from its delimiter cell (`:--`, `:-:`, `--:`); null when it gives none. */
export type MdAlign = "left" | "center" | "right" | null;
export type MdBlock =
  | { kind: "paragraph"; spans: MdSpan[] }
  | { kind: "heading"; spans: MdSpan[] }
  /** `task`: a task list item's box (`- [ ]` open, `- [x]` done), read-only. */
  | { kind: "list"; ordered: boolean; items: { marker: string; spans: MdSpan[]; depth: number; task?: "open" | "done" }[] }
  /** Every row has the head's column count (short rows padded with empty cells, as GitHub does). */
  | { kind: "table"; align: MdAlign[]; head: MdSpan[][]; rows: MdSpan[][][] }
  /** `<details>`: a fold, its `<summary>` the line that opens it ("Details" without one); `open` when the tag says so. */
  | { kind: "details"; summary: MdSpan[]; blocks: MdBlock[]; open: boolean }
  | { kind: "code"; text: string; lang: string }
  | { kind: "quote"; blocks: MdBlock[] }
  | { kind: "rule" };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const HEADING = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+\s*)?$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const DELIMITER = /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const DETAILS = /^ {0,3}<details(\s[^>]*)?>/i;
const TASK = /^\[([ xX])\](?:\s+(.*))?$/;

/** A table row's cells: the outer pipes dropped, split on each pipe a backslash doesn't escape (`\|` reads as `|`). */
export function tableCells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const cells: string[] = []; let cur = "";
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") { cur += "|"; i++; continue; }
    if (t[i] === "|") { cells.push(cur.trim()); cur = ""; continue; }
    cur += t[i];
  }
  cells.push(cur.trim());
  return cells;
}

/** A table starts at `i` when its line has a pipe and the next line is a delimiter row with as many cells. */
function tableAt(lines: string[], i: number): number {
  const head = lines[i]!; const delim = lines[i + 1];
  if (!head.includes("|") || delim === undefined || !DELIMITER.test(delim) || !delim.includes("|")) return 0;
  const n = tableCells(head).length;
  return tableCells(delim).length === n ? n : 0;
}

/** The text after a `<details>` tag split at its matching `</details>` (nested ones counted); unclosed runs to the end. */
function detailsBody(text: string): { inner: string; after: string } {
  const tag = /<(\/?)details\b[^>]*>/gi;
  let depth = 1; let m: RegExpExecArray | null;
  while ((m = tag.exec(text))) {
    depth += m[1] ? -1 : 1;
    if (!depth) return { inner: text.slice(0, m.index), after: text.slice(m.index + m[0].length) };
  }
  return { inner: text, after: "" };
}

/** Markdown text to blocks. Line-based: a blank line ends a paragraph or list, a fence runs to its closing fence (or the end). */
export function parseMarkdown(source: string): MdBlock[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let para: string[] = [];
  let list: Extract<MdBlock, { kind: "list" }> | null = null;
  const flush = () => {
    if (para.length) blocks.push({ kind: "paragraph", spans: parseInline(para.join("\n")) });
    para = []; list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      const close = new RegExp(`^ {0,3}${fence[1]![0] === "`" ? "`" : "~"}{${fence[1]!.length},}\\s*$`);
      for (i++; i < lines.length && !close.test(lines[i]!); i++) body.push(lines[i]!);
      blocks.push({ kind: "code", text: body.join("\n"), lang: fence[2] ?? "" });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const details = DETAILS.exec(line);
    if (details) {
      // A fold: its summary line, then its body read as Markdown, then the rest of the text after </details>.
      flush();
      const { inner, after } = detailsBody([line.slice(details[0].length), ...lines.slice(i + 1)].join("\n"));
      const summary = /^\s*<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(inner);
      const title = summary ? summary[1]!.replace(/\s+/g, " ").trim() : "";
      blocks.push({ kind: "details", summary: parseInline(title || "Details"), blocks: parseMarkdown(summary ? inner.slice(summary[0].length) : inner), open: /\bopen\b/i.test(details[1] ?? "") });
      blocks.push(...parseMarkdown(after));
      return blocks;
    }
    const columns = tableAt(lines, i);
    if (columns) {
      flush();
      const align = tableCells(lines[i + 1]!).map((d): MdAlign => d.startsWith(":") ? (d.endsWith(":") ? "center" : "left") : d.endsWith(":") ? "right" : null);
      const row = (l: string) => { const c = tableCells(l).slice(0, columns); while (c.length < columns) c.push(""); return c.map(x => parseInline(x)); };
      const table: Extract<MdBlock, { kind: "table" }> = { kind: "table", align, head: row(line), rows: [] };
      for (i += 2; i < lines.length && lines[i]!.trim() && lines[i]!.includes("|") && !FENCE.test(lines[i]!); i++) table.rows.push(row(lines[i]!));
      i--;
      blocks.push(table);
      continue;
    }
    if (RULE.test(line) && !(para.length && /^ {0,3}-+\s*$/.test(line))) { flush(); blocks.push({ kind: "rule" }); continue; }
    const heading = HEADING.exec(line);
    if (heading) { flush(); blocks.push({ kind: "heading", spans: parseInline(heading[1]!) }); continue; }
    const quote = QUOTE.exec(line);
    if (quote) {
      flush();
      const body = [quote[1]!];
      while (i + 1 < lines.length && QUOTE.test(lines[i + 1]!)) body.push(QUOTE.exec(lines[++i]!)![1]!);
      blocks.push({ kind: "quote", blocks: parseMarkdown(body.join("\n")) });
      continue;
    }
    const item = ITEM.exec(line);
    // A bullet, or a numbered list starting at 1, may start right under a paragraph line ("Changes:\n- one").
    if (item && (list || !para.length || !/\d/.test(item[2]!) || /^1[.)]$/.test(item[2]!))) {
      const ordered = /\d/.test(item[2]!);
      const depth = Math.min(3, Math.floor(item[1]!.replace(/\t/g, "  ").length / 2));
      if (!list || (list.ordered !== ordered && depth === 0)) {
        flush();
        list = { kind: "list", ordered, items: [] };
        blocks.push(list);
      }
      const task = TASK.exec(item[3]!);
      list.items.push({ marker: ordered ? item[2]!.replace(")", ".") : "•", spans: parseInline(task ? task[2] ?? "" : item[3]!), depth, ...(task ? { task: task[1] === " " ? "open" as const : "done" as const } : {}) });
      continue;
    }
    if (list) {
      // A wrapped item: the line continues the last item's text.
      const last = list.items[list.items.length - 1]!;
      last.spans = parseInline(`${spansSource(last.spans)} ${line.trim()}`);
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

/** A span list back to source-ish text, only to re-parse an item that wraps onto a second line. */
function spansSource(spans: MdSpan[]): string {
  return spans.map(s => {
    if (s.image) return `![${s.text.replace(/[\\\]]/g, "\\$&")}](${s.image.replace(/[\\()]/g, "\\$&")})`;
    if (s.file) {
      const m = /^(.*?):(\d+)(?:-(\d+))?$/.exec(s.file);
      const rawPath = m ? m[1]! : s.file;
      const frag = m ? `#L${m[2]}${m[3] ? `-L${m[3]}` : ""}` : "";
      const encodedPath = rawPath.replace(/[% ()<>#?]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
      const uri = `${encodedPath.startsWith("/") ? "file://" : "file:///"}${encodedPath}${frag}`;
      return `[${s.text.replace(/[\\\]]/g, "\\$&")}](${uri})`;
    }
    let t = s.code ? `\`${s.text}\`` : s.text;
    if (s.url && s.url !== s.text) t = `[${t}](${s.url})`;
    if (s.strike) t = `~~${t}~~`;
    if (s.italic) t = `*${t}*`;
    if (s.bold) t = `**${t}**`;
    return t;
  }).join("");
}

type Style = Omit<MdSpan, "text">;
const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const FILE_URL = /^file:\/\/\//i;
/** Matches a single inline `[label](file:///...)` link for cursor advancement in InlineMarkdown. */
export const FILE_LINK = /\[(?:[^\[\]\\]|\\.)+\]\(\s*<?file:\/\/\/[^\s()<>]*(?:\([^\s()]*\))?[^\s()<>]*>?(?:\s+"[^"]*")?\s*\)/i;

function formatFileChip(rawLabel: string, rawHref: string): { text: string; file: string } {
  const withoutScheme = rawHref.replace(/^file:\/\//i, "");
  const split = /^([^#]*?)(?:#L(\d+)(?:-L?(\d+))?)?$/i.exec(withoutScheme);
  let rawPath = split?.[1] ?? withoutScheme;
  if (/^\/[A-Za-z]:[\\/]/.test(rawPath)) rawPath = rawPath.slice(1);
  let decoded = rawPath;
  try { decoded = decodeURIComponent(rawPath); } catch { /* keep raw if percent-encoding is malformed */ }
  const lineSuffix = split?.[2] ? (split[3] ? `${split[2]}-${split[3]}` : split[2]) : "";
  const file = lineSuffix ? `${decoded}:${lineSuffix}` : decoded;
  const clean = rawLabel.trim().replace(/^`([^`]+)`$/, "$1").replace(/\\(.)/g, "$1").trim();
  const labelPath = clean.replace(/(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)$/i, "");
  const rawish = !clean || /^file:\/\//i.test(clean) || labelPath === decoded || ((clean.match(/[\\/]/g)?.length ?? 0) >= 3 && (clean.startsWith("/") || clean.length > 48));
  const base = decoded.split(/[\\/]/).filter(Boolean).pop() ?? decoded;
  const stem = rawish ? base : clean;
  const hasLine = /(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)$/i.test(stem);
  const text = lineSuffix && !hasLine ? `${stem}:${lineSuffix}` : stem;
  return { text, file };
}

/**
 * Inline Markdown to spans. Code spans first (nothing inside them is Markdown), then links, then emphasis. Markers
 * without a partner stay as written, so "2 * 3" or a lone backtick reads as typed.
 */
export function parseInline(text: string, style: Style = {}): MdSpan[] {
  const out: MdSpan[] = [];
  const push = (t: string, s: Style) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && sameStyle(prev, s)) prev.text += t; else out.push({ text: t, ...s });
  };
  let i = 0; let plain = "";
  const emit = () => { push(plain, style); plain = ""; };
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length && /[\\`*_~[\]()#>!-]/.test(text[i + 1]!)) { plain += text[i + 1]; i += 2; continue; }
    if (ch === "`") {
      const ticks = /^`+/.exec(text.slice(i))![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end > i) {
        emit();
        const inner = text.slice(i + ticks.length, end);
        push(inner.length > 2 && inner.startsWith(" ") && inner.endsWith(" ") ? inner.slice(1, -1) : inner, { ...style, code: true });
        i = end + ticks.length; continue;
      }
      plain += ticks; i += ticks.length; continue;
    }
    if (ch === "!" && text[i + 1] === "[") {
      const img = imageAt(text, i);
      if (img) {
        emit();
        out.push({ text: img.alt, ...style, image: img.src });
        i = img.end; continue;
      }
    }
    if (ch === "[" && !style.url) {
      const m = /^\[((?:[^\[\]\\]|\\.)+)\]\(\s*<?([^\s()<>]+(?:\([^\s()]*\))?[^\s()<>]*)>?(?:\s+"[^"]*")?\s*\)/.exec(text.slice(i));
      if (m && SAFE_URL.test(m[2]!)) {
        emit();
        for (const s of parseInline(m[1]!, { ...style, url: m[2]! })) push(s.text, s);
        i += m[0].length; continue;
      }
      if (m && FILE_URL.test(m[2]!)) {
        emit();
        const chip = formatFileChip(m[1]!, m[2]!);
        out.push({ text: chip.text, ...style, file: chip.file });
        i += m[0].length; continue;
      }
    }
    const em = emphasis(text, i);
    if (em) {
      emit();
      const add: Style = em.kind === "bold" ? { bold: true } : em.kind === "italic" ? { italic: true } : em.kind === "both" ? { bold: true, italic: true } : { strike: true };
      for (const s of parseInline(em.inner, { ...style, ...add })) push(s.text, s);
      i = em.end; continue;
    }
    plain += ch; i++;
  }
  emit();
  return out;
}

function sameStyle(a: Style, b: Style): boolean {
  return !a.image && !b.image && !a.file && !b.file && !!a.code === !!b.code && !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.strike === !!b.strike && a.url === b.url;
}

/**
 * `![alt](src)` (an optional `"title"` after the source) at `i`. Any source: a URL, a file:// URI, a bare path, a
 * Windows path with escaped backslashes (Paseo's form for an attachment, `\\` and `\)` escaped). Escapes are undone
 * in both parts. Null when it isn't one, so the text reads as typed.
 */
const IMAGE = /^!\[((?:[^\[\]\\\n]|\\.)*)\]\(\s*<?((?:\\.|[^\s()<>\\]|\([^\s()]*\))+)>?(?:\s+"[^"\n]*")?\s*\)/;
export function imageAt(text: string, i = 0): { alt: string; src: string; end: number } | null {
  const m = IMAGE.exec(text.slice(i));
  if (!m) return null;
  const unescape = (t: string) => t.replace(/\\(.)/g, "$1");
  return { alt: unescape(m[1]!).trim() || "Image", src: unescape(m[2]!), end: i + m[0].length };
}

/** The text with each `![alt](src)` read as its alt words: for one-line strings (a title, an accessibility label) that aren't drawn by RichText. */
export function imagesAsWords(text: string): string {
  if (!text.includes("![")) return text;
  let out = ""; let i = 0;
  while (i < text.length) {
    const at = text.indexOf("![", i);
    if (at < 0) { out += text.slice(i); break; }
    const img = at > 0 && text[at - 1] === "\\" ? null : imageAt(text, at);
    if (!img) { out += text.slice(i, at + 2); i = at + 2; continue; }
    out += text.slice(i, at) + img.alt; i = img.end;
  }
  return out;
}

/** True when the text holds an image span RichText must draw (not its raw link). */
export const hasImage = (text: string): boolean => text.includes("![") && imagesAsWords(text) !== text;

/** `***x***`, `**x**`, `__x__`, `*x*`, `_x_` or `~~x~~` starting at `i`: the marker opens on a word and closes on one. */
function emphasis(text: string, i: number): { kind: "bold" | "italic" | "both" | "strike"; inner: string; end: number } | null {
  const ch = text[i]!;
  if (ch !== "*" && ch !== "_" && ch !== "~") return null;
  const run = /^([*_~])\1*/.exec(text.slice(i))![0];
  if (ch === "~" && run.length !== 2) return null;
  const n = ch === "~" ? 2 : Math.min(run.length, 3);
  const marker = ch.repeat(n);
  const after = text[i + n];
  if (!after || /\s/.test(after)) return null;
  // `_` inside a word (snake_case) is not emphasis.
  if (ch === "_" && i > 0 && /\w/.test(text[i - 1]!)) return null;
  // From right after the opening marker, so a code span that starts there (`**`x`**`) is skipped whole: starting one
  // later read its closing backtick as an opening one and jumped past the closing marker.
  for (let j = i + n; j <= text.length - n; j++) {
    const code = codeSpanEnd(text, j);
    if (code > j) { j = code - 1; continue; }
    if (j > i + n && text.startsWith(marker, j) && !/\s/.test(text[j - 1]!) && text[j + n] !== ch) {
      if (ch === "_" && j + n < text.length && /\w/.test(text[j + n]!)) continue;
      return { kind: ch === "~" ? "strike" : n === 3 ? "both" : n === 2 ? "bold" : "italic", inner: text.slice(i + n, j), end: j + n };
    }
  }
  return null;
}

/** The end of the code span opening at `i` (a run of backticks and its matching run), or `i` when none opens there. */
function codeSpanEnd(text: string, i: number): number {
  if (text[i] !== "`") return i;
  const ticks = /^`+/.exec(text.slice(i))![0];
  const end = text.indexOf(ticks, i + ticks.length);
  return end > i ? end + ticks.length : i + ticks.length;
}

/** The words a reader sees, one line per block (tests: nothing dropped; a summary line). */
/** A Markdown source as the words it shows (a review quote is matched against these, shared/pr-review.ts). */
export const markdownText = (source: string): string => markdownPlain(parseMarkdown(source));

export function markdownPlain(blocks: MdBlock[]): string {
  const spans = (s: MdSpan[]) => s.map(x => x.text).join("");
  return blocks.map(b => {
    switch (b.kind) {
      case "paragraph": case "heading": return spans(b.spans);
      case "list": return b.items.map(it => `${it.task ? taskGlyph(it.task) : it.marker} ${spans(it.spans)}`).join("\n");
      case "table": return [b.head, ...b.rows].map(r => r.map(spans).join(" | ")).join("\n");
      case "details": return [spans(b.summary), markdownPlain(b.blocks)].filter(Boolean).join("\n");
      case "code": return b.text;
      case "quote": return markdownPlain(b.blocks);
      case "rule": return "";
    }
  }).join("\n");
}

/** A task box as one glyph, for the one-line and plain views (the block view draws a box). */
export const taskGlyph = (task: "open" | "done") => task === "done" ? "☑" : "☐";

/**
 * A table fits its width as a grid when each column gets at least TABLE_MIN_COLUMN px; narrower, its rows stack as
 * "head: cell" lines (invariant 155: wrap, never scroll sideways). Before it's measured (0), the grid.
 */
export const TABLE_MIN_COLUMN = 110;
export const tableFits = (width: number, columns: number): boolean => width <= 0 || width >= columns * TABLE_MIN_COLUMN;

/** True when the text has Markdown worth parsing; plain text keeps RichText's one-<Text> path. */
export function looksLikeMarkdown(text: string): boolean {
  return /[`*_~]|\[[^\]]*\]\(|^\s*(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|<details\b)|\|\s*:?-+:?\s*(\||$)/m.test(text);
}
