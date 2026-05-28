import { applyCadence } from "./cadence.js";
import { parseFile } from "./frontmatter.js";
import { htmlExcerpt, markdownToHtml } from "./markdown.js";
import type { Config, ConvertResult, FileInput, Post, PostMeta } from "./types.js";
import { buildWxr } from "./wxr.js";

/** Lightweight preview entry — title/date/slug/status WITHOUT the HTML
 *  conversion or XML build. Used by the web UI to show a reorder list
 *  before the user commits to generating the XML. */
export interface PreviewEntry {
  filename: string;
  meta?: PostMeta;
  skipReason?: string;
}

/**
 * Parse a batch of Markdown files just far enough to show titles and dates,
 * without building any XML. Honours the same skip rules as `mdToWxr`.
 *
 * `config` here only needs the fields that affect skipping/title/date —
 * any reasonable Config will produce stable previews.
 */
export function previewFiles(
  files: FileInput[],
  config: Config,
): PreviewEntry[] {
  return files.map((file) => {
    const result = parseFile(file, config);
    if ("skip" in result) {
      return { filename: file.name, skipReason: result.skip };
    }
    return { filename: file.name, meta: result.meta };
  });
}

/**
 * Convert a batch of Markdown files into a WXR XML document.
 *
 * Pure function: no filesystem, no network. Same code runs in browser,
 * Node CLI, and Cloudflare Worker.
 */
export function mdToWxr(files: FileInput[], config: Config): ConvertResult {
  const skipped: ConvertResult["skipped"] = [];
  const warnings: ConvertResult["warnings"] = [];
  const posts: Post[] = [];

  for (const file of files) {
    const result = parseFile(file, config);
    if ("skip" in result) {
      skipped.push({ filename: file.name, reason: result.skip });
      continue;
    }
    for (const w of result.warnings) {
      warnings.push({ filename: file.name, message: w });
    }
    const html = markdownToHtml(result.body);
    const excerpt = htmlExcerpt(html);
    posts.push({
      filename: file.name,
      meta: result.meta,
      html,
      excerptHtml: excerpt,
    });
  }

  // Optional cadence override — re-date posts onto a schedule.
  let scheduled = posts;
  if (config.cadence) {
    try {
      scheduled = applyCadence(posts, config.cadence);
    } catch (err) {
      throw new Error(`cadence error: ${(err as Error).message}`);
    }
  }

  // Stable order: post date descending (newest first), so the import lands
  // with a sensible ordering in Squarespace.
  scheduled.sort((a, b) => b.meta.date.getTime() - a.meta.date.getTime());

  const { xml, warnings: xmlWarnings } = buildWxr(scheduled, config);
  for (const w of xmlWarnings) warnings.push(w);

  return {
    xml,
    posts: scheduled.map((p) => ({ filename: p.filename, meta: p.meta })),
    skipped,
    warnings,
    byteSize: new TextEncoder().encode(xml).length,
  };
}
