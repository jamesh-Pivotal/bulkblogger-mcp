import { create } from "xmlbuilder2";
import type { Config, Post } from "./types.js";

const NS = {
  content: "http://purl.org/rss/1.0/modules/content/",
  dc: "http://purl.org/dc/elements/1.1/",
  excerpt: "http://wordpress.org/export/1.2/excerpt/",
  wp: "http://wordpress.org/export/1.2/",
};

const CATEGORY_MAX = 25;
const TAG_MAX = 80;

/**
 * Build a complete WXR XML document from a set of parsed posts.
 *
 * Returns the serialized XML as a string.
 */
export function buildWxr(
  posts: Post[],
  config: Config,
): { xml: string; warnings: Array<{ filename: string; message: string }> } {
  const warnings: Array<{ filename: string; message: string }> = [];

  const doc = create({ version: "1.0", encoding: "UTF-8" });

  const rss = doc.ele("rss", {
    version: "2.0",
    "xmlns:content": NS.content,
    "xmlns:dc": NS.dc,
    "xmlns:excerpt": NS.excerpt,
    "xmlns:wp": NS.wp,
  });

  const channel = rss.ele("channel");

  // -- channel header ----------------------------------------------------
  channel.ele("title").txt(config.blogTitle).up();
  channel.ele("link").txt(config.baseUrl).up();
  channel.ele("description").txt("").up();
  channel.ele("language").txt(config.language ?? "en").up();
  channel.ele("wp:wxr_version").txt("1.2").up();
  channel.ele("wp:base_site_url").txt(config.baseUrl).up();
  channel.ele("wp:base_blog_url").txt(config.baseUrl).up();
  channel.ele("generator").txt("bulkblogger 0.1.0").up();

  // -- author ------------------------------------------------------------
  const author = channel.ele("wp:author");
  author.ele("wp:author_id").txt("1").up();
  author.ele("wp:author_login").dat(config.author.login).up();
  author.ele("wp:author_email").dat(config.author.email).up();
  author.ele("wp:author_display_name").dat(config.author.displayName).up();
  if (config.author.firstName) {
    author.ele("wp:author_first_name").dat(config.author.firstName).up();
  }
  if (config.author.lastName) {
    author.ele("wp:author_last_name").dat(config.author.lastName).up();
  }
  author.up();

  // -- collect all categories/tags into channel taxonomy blocks ---------
  const allCategories = new Map<string, string>(); // nicename -> display
  const allTags = new Map<string, string>();
  for (const post of posts) {
    for (const c of post.meta.categories) {
      const name = truncate(c, CATEGORY_MAX);
      if (name !== c) {
        warnings.push({
          filename: post.filename,
          message: `category truncated from ${c.length} to ${CATEGORY_MAX} chars: "${c}" → "${name}"`,
        });
      }
      allCategories.set(slugify(name), name);
    }
    for (const t of post.meta.tags) {
      const name = truncate(t, TAG_MAX);
      if (name !== t) {
        warnings.push({
          filename: post.filename,
          message: `tag truncated from ${t.length} to ${TAG_MAX} chars: "${t}" → "${name}"`,
        });
      }
      allTags.set(slugify(name), name);
    }
  }

  let termIdCounter = 2;
  for (const [nicename, display] of allCategories) {
    const c = channel.ele("wp:category");
    c.ele("wp:term_id").txt(String(termIdCounter++)).up();
    c.ele("wp:category_nicename").dat(nicename).up();
    c.ele("wp:category_parent").dat("").up();
    c.ele("wp:cat_name").dat(display).up();
    c.up();
  }
  for (const [nicename, display] of allTags) {
    const t = channel.ele("wp:tag");
    t.ele("wp:term_id").txt(String(termIdCounter++)).up();
    t.ele("wp:tag_slug").dat(nicename).up();
    t.ele("wp:tag_name").dat(display).up();
    t.up();
  }

  // -- items -------------------------------------------------------------
  let postId = 100;
  for (const post of posts) {
    addItem(channel, post, postId++, config);
  }

  const xml = doc.end({ prettyPrint: true });
  return { xml, warnings };
}

// ---------------------------------------------------------------------------
// Item
// ---------------------------------------------------------------------------

function addItem(
  channel: ReturnType<typeof create>,
  post: Post,
  postId: number,
  config: Config,
): void {
  const item = channel.ele("item");
  const { meta, html, excerptHtml } = post;

  const itemLink = joinUrl(config.baseUrl, meta.slug);

  item.ele("title").txt(meta.title).up();
  item.ele("link").txt(itemLink).up();
  item.ele("pubDate").txt(rfc822(meta.date)).up();
  item.ele("dc:creator").dat(meta.author).up();
  item.ele("guid", { isPermaLink: "false" }).txt(itemLink).up();
  item.ele("description").txt("").up();

  // Content & excerpt — both wrapped in CDATA.
  item.ele("content:encoded").dat(html).up();
  item.ele("excerpt:encoded").dat(excerptHtml ?? "").up();

  // WP-specific.
  item.ele("wp:post_id").txt(String(postId)).up();
  item.ele("wp:post_date").dat(mysqlDate(meta.date, false)).up();
  item.ele("wp:post_date_gmt").dat(mysqlDate(meta.date, true)).up();
  item.ele("wp:comment_status").dat("closed").up();
  item.ele("wp:ping_status").dat("closed").up();
  item.ele("wp:post_name").dat(meta.slug).up();
  item.ele("wp:status").dat(meta.status).up();
  item.ele("wp:post_parent").txt("0").up();
  item.ele("wp:menu_order").txt("0").up();
  item.ele("wp:post_type").dat("post").up();
  item.ele("wp:post_password").dat("").up();
  item.ele("wp:is_sticky").txt("0").up();

  // Categories.
  for (const c of meta.categories) {
    const name = truncate(c, CATEGORY_MAX);
    item
      .ele("category", { domain: "category", nicename: slugify(name) })
      .dat(name)
      .up();
  }
  // Tags.
  for (const t of meta.tags) {
    const name = truncate(t, TAG_MAX);
    item
      .ele("category", { domain: "post_tag", nicename: slugify(name) })
      .dat(name)
      .up();
  }

  item.up();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** RFC 822 date string, used by RSS `<pubDate>`. Always emitted in UTC. */
export function rfc822(date: Date): string {
  const day = DAY_NAMES[date.getUTCDay()];
  const dd = pad2(date.getUTCDate());
  const mon = MONTH_NAMES[date.getUTCMonth()];
  const yyyy = date.getUTCFullYear();
  const hh = pad2(date.getUTCHours());
  const mm = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  return `${day}, ${dd} ${mon} ${yyyy} ${hh}:${mm}:${ss} +0000`;
}

/**
 * MySQL datetime — `YYYY-MM-DD HH:MM:SS`. WordPress uses local time for
 * `<wp:post_date>` and UTC for `<wp:post_date_gmt>`. Since our Date objects
 * are stored as instants (UTC under the hood), we emit UTC for both — for
 * Squarespace this is fine; the importer treats both fields as equivalent
 * and the post still appears at the right time on the public blog.
 */
export function mysqlDate(date: Date, _gmt: boolean): string {
  const yyyy = date.getUTCFullYear();
  const mo = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const hh = pad2(date.getUTCHours());
  const mm = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  return `${yyyy}-${mo}-${dd} ${hh}:${mm}:${ss}`;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max).trimEnd() : s;
}

function joinUrl(base: string, slug: string): string {
  const b = base.replace(/\/+$/, "");
  return `${b}/${slug}`;
}
