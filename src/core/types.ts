/**
 * Shared contracts for the conversion engine.
 *
 * The engine is isomorphic — same code runs in the browser (web tool),
 * in Node (CLI), and on Cloudflare Workers (MCP server). All three
 * wrappers feed the engine the same shapes defined here.
 */

/** A raw input file. The engine never touches a real filesystem. */
export interface FileInput {
  /** Filename including extension, e.g. "my-post-2026-05-24.md". */
  name: string;
  /** Raw file contents as a UTF-8 string. */
  content: string;
  /** Optional last-modified timestamp (epoch ms) — used as a date fallback. */
  mtimeMs?: number;
}

/** Per-batch configuration: author, blog metadata, behaviour toggles. */
export interface Config {
  /** Blog title shown in the WXR channel. */
  blogTitle: string;
  /** Base site URL (used for the channel link and as a fallback in items). */
  baseUrl: string;
  /** Short language code, default "en". */
  language?: string;

  author: {
    /** WordPress-style login slug, e.g. "james". Used in <dc:creator>. */
    login: string;
    /** Display name shown in author lists. */
    displayName: string;
    /** Email — required by WordPress import; can be a placeholder if unknown. */
    email: string;
    firstName?: string;
    lastName?: string;
  };

  /** Default category if a post has no Channel: flag. Truncated to 25 chars. */
  defaultCategory?: string;

  /** Skip files matching outline heuristics (filename ends -outline.md, or
   *  review frontmatter is missing / not "ready-for-cofounder-review"). */
  skipOutlines?: boolean;

  /** Strip leading metadata lines (**Author byline:**, **Channel:**, etc.)
   *  from the post body before rendering. */
  stripBylineLines?: boolean;

  /** Target platform — affects sanitization and which fields we emit.
   *  v1: only "squarespace" is implemented. */
  target?: "squarespace" | "wordpress";

  /** Optional cadence override: re-date posts so they publish on a regular
   *  schedule starting from a fixed date, instead of using each post's
   *  `built:` field. Useful for content drops. */
  cadence?: Cadence;
}

/**
 * Cadence config — schedule all posts on a regular drip.
 *
 * Example: start 2026-06-01, post Mon + Wed at 09:00 London time, oldest
 * content first.
 *
 *     {
 *       startDate: "2026-06-01",
 *       daysOfWeek: ["mon", "wed"],
 *       timeOfDay: "09:00",
 *       order: "oldest-first"
 *     }
 */
export interface Cadence {
  /** First publication date in ISO `YYYY-MM-DD`. */
  startDate: string;
  /** Allowed days of week. Accepts short names ("mon"), long names
   *  ("Monday"), or numbers (0=Sun..6=Sat). If empty / undefined, every
   *  day is allowed (daily cadence). */
  daysOfWeek?: Array<string | number>;
  /** Time of day in `HH:MM` (24-hour). Defaults to "09:00". */
  timeOfDay?: string;
  /** Sort order before assigning dates.
   *  - "oldest-first" — publishes earliest-written content first (default).
   *  - "newest-first" — publishes latest-written content first.
   *  - "as-provided" — keeps the order the caller passes posts in. Used by
   *    the web UI when the user has manually reordered the post list.
   */
  order?: "oldest-first" | "newest-first" | "as-provided";
}

/** Frontmatter mapped to WXR-relevant fields. */
export interface PostMeta {
  title: string;
  slug: string;
  /** Full datetime; we always have one (built > filename date > mtime > now). */
  date: Date;
  /** WordPress status string. */
  status: "publish" | "future" | "draft";
  /** Category names (pre-truncation). */
  categories: string[];
  /** Tag names (pre-truncation). */
  tags: string[];
  /** Author login (must match a Config.author.login). */
  author: string;
}

/** Output of the engine. */
export interface ConvertResult {
  xml: string;
  /** Posts actually included in the XML. */
  posts: Array<{ filename: string; meta: PostMeta }>;
  /** Files skipped, with reason. */
  skipped: Array<{ filename: string; reason: string }>;
  /** Non-fatal warnings (truncated tags, missing dates, etc.). */
  warnings: Array<{ filename: string; message: string }>;
  /** Size of the generated XML in bytes. */
  byteSize: number;
}

/** Internal: a post after parsing, before XML assembly. */
export interface Post {
  filename: string;
  meta: PostMeta;
  /** Sanitized HTML body, ready to drop into <content:encoded>. */
  html: string;
  /** Optional short HTML excerpt. */
  excerptHtml?: string;
}
