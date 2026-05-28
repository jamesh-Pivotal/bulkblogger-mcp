import matter from "gray-matter";
import type { FileInput, PostMeta, Config } from "./types.js";

/**
 * Parse a single Markdown file into post metadata + a clean body string
 * (still Markdown — HTML conversion happens later in markdown.ts).
 *
 * Returns null when the file should be skipped (with the reason).
 */
export function parseFile(
  file: FileInput,
  config: Config,
): ParseResult | { skip: string } {
  let parsed: matter.GrayMatterFile<string>;
  try {
    parsed = matter(file.content);
  } catch (firstErr) {
    // Many of the user's MD files have free-prose `flags:` items that
    // contain colons (e.g. `- topic: foo — counter-take: bar`), which YAML
    // misreads as object keys. Try once more after defensively quoting
    // ambiguous list items.
    try {
      const repaired = quoteAmbiguousListItems(file.content);
      parsed = matter(repaired);
    } catch {
      return { skip: `frontmatter parse error: ${(firstErr as Error).message}` };
    }
  }

  const fm = parsed.data as Record<string, unknown>;
  const body = parsed.content;

  // Outline filtering — runs before title/date/etc.
  if (config.skipOutlines ?? true) {
    if (file.name.endsWith("-outline.md")) {
      return { skip: "outline filename" };
    }
    const review = typeof fm["review"] === "string" ? fm["review"] : "";
    if (review !== "ready-for-cofounder-review") {
      return {
        skip: `review status is "${review || "missing"}" (need "ready-for-cofounder-review")`,
      };
    }
  }

  const warnings: string[] = [];

  // --- Title -------------------------------------------------------------
  const title = extractTitle(body) ?? fallbackTitleFromFilename(file.name);
  if (!extractTitle(body)) {
    warnings.push("no H1 found; derived title from filename");
  }

  // --- Slug --------------------------------------------------------------
  const slug = slugFromFilename(file.name);

  // --- Date --------------------------------------------------------------
  const dateResult = pickDate(fm, file);
  if (dateResult.warning) warnings.push(dateResult.warning);

  // --- Flags (Channel → category, Topic → tag) --------------------------
  const { categories, tags } = parseFlags(fm["flags"]);
  if (categories.length === 0 && config.defaultCategory) {
    categories.push(config.defaultCategory);
  }

  // --- Status ------------------------------------------------------------
  const explicitDraft = fm["draft"] === true;
  const now = new Date();
  const status: PostMeta["status"] = explicitDraft
    ? "draft"
    : dateResult.date.getTime() > now.getTime()
      ? "future"
      : "publish";

  // --- Body cleanup (strip the metadata-line block under the H1) --------
  const cleanedBody =
    (config.stripBylineLines ?? true) ? stripLeadingMetadataLines(body) : body;

  const meta: PostMeta = {
    title,
    slug,
    date: dateResult.date,
    status,
    categories,
    tags,
    author: config.author.login,
  };

  return { meta, body: cleanedBody, warnings };
}

export interface ParseResult {
  meta: PostMeta;
  body: string;
  warnings: string[];
}

// ---------------------------------------------------------------------------
// YAML repair — quote ambiguous list items
// ---------------------------------------------------------------------------

/**
 * Pre-process raw file content to fix YAML sequence items that are free-form
 * prose containing colons. Without this, lines like
 *
 *   - No existing outline — topic: CS in PLG. Counter-take: ...
 *
 * cause yaml.js to throw "bad indentation of a sequence entry" because the
 * embedded colons look like map keys at the wrong indentation level.
 *
 * Strategy: within the frontmatter block, find every `- value` sequence
 * item. Leave it alone if it is fully quoted, or if it is a clean
 * `Label: value` pair with no extra colons in the value. Otherwise wrap
 * the whole value in single quotes.
 */
export function quoteAmbiguousListItems(content: string): string {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return content;
  const original = m[1]!;
  const fixed = original.replace(
    /^(\s+)-\s+(.+?)\s*$/gm,
    (_match, indent: string, value: string) => {
      const v = value.trim();
      // Already fully wrapped in matching quotes.
      if (/^"[^"\\]*(?:\\.[^"\\]*)*"$/.test(v)) return `${indent}- ${v}`;
      if (/^'[^']*(?:''[^']*)*'$/.test(v)) return `${indent}- ${v}`;
      // Simple `Label: value` with no extra colons in the value.
      if (/^[A-Za-z][\w\s-]{0,30}:\s+[^:\n]+$/.test(v)) {
        return `${indent}- ${v}`;
      }
      // Otherwise treat as free prose; single-quote it and escape inner '.
      return `${indent}- '${v.replace(/'/g, "''")}'`;
    },
  );
  return content.replace(original, fixed);
}

// ---------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------

function extractTitle(body: string): string | undefined {
  const match = body.match(/^[ \t]*#\s+(.+?)\s*$/m);
  return match?.[1]?.trim();
}

function fallbackTitleFromFilename(name: string): string {
  return slugFromFilename(name)
    .split("-")
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

// ---------------------------------------------------------------------------
// Slug
// ---------------------------------------------------------------------------

export function slugFromFilename(name: string): string {
  let stem = name.replace(/\.md$/i, "");
  // Strip trailing -YYYY-MM-DD date suffix if present.
  stem = stem.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  // Normalize to URL-safe: lowercase, hyphens, no doubles.
  stem = stem
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return stem || "post";
}

// ---------------------------------------------------------------------------
// Date
// ---------------------------------------------------------------------------

interface DatePick {
  date: Date;
  warning?: string;
}

function pickDate(
  fm: Record<string, unknown>,
  file: FileInput,
): DatePick {
  // 1. frontmatter `built:` field — e.g. "2026-05-24 at 01:12 UK"
  const built = fm["built"];
  if (typeof built === "string") {
    const parsed = parseBuiltField(built);
    if (parsed) return { date: parsed };
  } else if (built instanceof Date) {
    return { date: built };
  }

  // 2. trailing date in filename
  const fnDate = parseFilenameDate(file.name);
  if (fnDate) {
    return {
      date: fnDate,
      warning: "no built: frontmatter; using date from filename",
    };
  }

  // 3. mtime
  if (file.mtimeMs !== undefined) {
    return {
      date: new Date(file.mtimeMs),
      warning: "no built: or filename date; using file mtime",
    };
  }

  // 4. last resort
  return {
    date: new Date(),
    warning: "no date source found; using current time",
  };
}

/**
 * Parse the `built:` field format the user's pipeline emits.
 * Examples:
 *   "2026-05-24 at 01:12 UK"
 *   "2026-05-24"
 *   "2026-05-24T01:12:00Z"
 *
 * The "UK" label is treated as Europe/London — BST in summer, GMT in winter.
 * We compute the offset and apply it so the resulting Date is correct UTC.
 */
export function parseBuiltField(s: string): Date | undefined {
  const trimmed = s.trim();

  // ISO 8601 — trust the engine.
  const iso = new Date(trimmed);
  if (!Number.isNaN(iso.getTime()) && /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return iso;
  }

  // "YYYY-MM-DD at HH:MM [TZ]" or "YYYY-MM-DD"
  const m = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[ T]at\s+(\d{1,2}):(\d{2}))?(?:\s+(UK|GMT|BST|UTC|Z))?$/i,
  );
  if (!m) {
    // Plain "YYYY-MM-DD HH:MM"
    const m2 = trimmed.match(
      /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/,
    );
    if (!m2) return undefined;
    const [, y, mo, d, h, mi, se] = m2;
    return new Date(
      Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +(se ?? "0")),
    );
  }

  const [, y, mo, d, h, mi, tz] = m;
  const year = +y!;
  const month = +mo! - 1;
  const day = +d!;
  const hour = h ? +h : 0;
  const minute = mi ? +mi : 0;

  // Treat the parsed wall-clock time as if it's in the labelled zone, then
  // convert to UTC.
  const offsetMinutes = ukOffsetForDate(year, month, day, tz);
  const utcMs =
    Date.UTC(year, month, day, hour, minute, 0) - offsetMinutes * 60_000;
  return new Date(utcMs);
}

/**
 * Returns the offset in minutes ahead of UTC for UK time on the given date.
 * BST = +60 (summer), GMT = 0 (winter). UTC/GMT/Z labels override to 0.
 *
 * BST runs from the last Sunday of March to the last Sunday of October.
 */
function ukOffsetForDate(
  year: number,
  month: number,
  day: number,
  tz: string | undefined,
): number {
  if (tz) {
    const t = tz.toUpperCase();
    if (t === "GMT" || t === "UTC" || t === "Z") return 0;
    if (t === "BST") return 60;
    // For "UK", compute below.
  }
  const dstStart = lastSundayOfMonth(year, 2); // March (0-indexed)
  const dstEnd = lastSundayOfMonth(year, 9); // October
  const candidate = new Date(Date.UTC(year, month, day));
  return candidate >= dstStart && candidate < dstEnd ? 60 : 0;
}

function lastSundayOfMonth(year: number, month: number): Date {
  // Day 0 of the next month = last day of `month`.
  const lastDay = new Date(Date.UTC(year, month + 1, 0));
  const dow = lastDay.getUTCDay();
  return new Date(Date.UTC(year, month + 1, 0 - dow));
}

function parseFilenameDate(name: string): Date | undefined {
  const m = name.match(/-(\d{4})-(\d{2})-(\d{2})\.md$/i);
  if (!m) return undefined;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
}

// ---------------------------------------------------------------------------
// Flags (Channel → category, Topic → tag)
// ---------------------------------------------------------------------------

interface FlagResult {
  categories: string[];
  tags: string[];
}

export function parseFlags(value: unknown): FlagResult {
  const result: FlagResult = { categories: [], tags: [] };
  if (!Array.isArray(value)) return result;

  const ingest = (label: string, raw: string): void => {
    let val = raw.trim().replace(/\s*\(.*?\)\s*$/, "").trim();
    if (!val) return;
    const l = label.toLowerCase();
    if (l === "channel") {
      result.categories.push(val);
    } else if (l === "topic") {
      // The user's content pipeline writes Topic values as
      // "Short title — long descriptive explanation". The long form is a
      // research note, not a tag, so we keep only the part before the
      // first em-dash (or " - " separator) if present.
      const short = val.split(/\s+[—–-]\s+/)[0]!.trim();
      result.tags.push(short || val);
    }
  };

  for (const item of value) {
    // YAML quirk: a list item like `- Topic: foo` parses as an OBJECT
    // ({ Topic: "foo" }), not as a string. Handle both shapes.
    if (typeof item === "string") {
      const m = item.match(/^\s*([A-Za-z][\w\s-]*?)\s*:\s*(.+?)\s*$/);
      if (m) ingest(m[1]!, m[2]!);
      continue;
    }
    if (item && typeof item === "object") {
      for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
        if (typeof v === "string") ingest(k, v);
        else if (v != null) ingest(k, String(v));
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Body cleanup — strip the leading **Label:** metadata lines
// ---------------------------------------------------------------------------

/**
 * The user's MD files typically look like:
 *
 *     # The Title
 *
 *     **Author byline:** James Hayward-Zhu / Founder, Pivotal Path
 *     **Channel:** pivotal-blog
 *
 *     ---
 *
 *     Body starts here...
 *
 * Squarespace renders the post title and author from post metadata, so
 * keeping the H1 and the `**Label:**` lines at the top of the body would
 * show them twice. This strips:
 *   - the leading H1 (since `<title>` shows it already)
 *   - the contiguous block of `**Label:**` metadata lines below it
 *   - any blank lines and `---` HR rules between/after them
 *
 * It stops at the first non-matching content line and returns the rest
 * of the body unchanged.
 */
export function stripLeadingMetadataLines(body: string): string {
  const lines = body.split(/\r?\n/);
  let i = 0;

  // Skip leading blank lines.
  while (i < lines.length && lines[i]!.trim() === "") i++;

  const hadH1 = i < lines.length && /^#\s+/.test(lines[i]!);
  if (hadH1) i++;

  // Scan for a contiguous block of metadata lines (plus blank/HR).
  const metaLineRe = /^\s*\*\*[A-Za-z][\w\s-]*:\*\*\s+\S/;
  let lastMetaIndex = -1;
  let cursor = i;
  while (cursor < lines.length) {
    const line = lines[cursor]!;
    const trimmed = line.trim();
    if (trimmed === "" || trimmed === "---") {
      cursor++;
      continue;
    }
    if (metaLineRe.test(line)) {
      lastMetaIndex = cursor;
      cursor++;
      continue;
    }
    break;
  }

  if (!hadH1 && lastMetaIndex < 0) {
    // Nothing to strip — return body unchanged.
    return body;
  }

  // Drop everything from the start up to and including the trailing
  // blank/HR after the metadata block (i.e. up to `cursor`).
  return lines.slice(cursor).join("\n").replace(/^\n+/, "");
}
