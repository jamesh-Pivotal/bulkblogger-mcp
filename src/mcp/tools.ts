import * as z from "zod/v4";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mdToWxr } from "../core/convert.js";
import type { Config, FileInput } from "../core/types.js";

/**
 * Register all Bulk BLogger tools on the given MCP server.
 *
 * Currently one tool:
 *   - convert_md_to_wxr — convert an array of Markdown files into a single
 *     WordPress WXR XML string ready to upload to Squarespace.
 */
export function registerTools(server: McpServer): void {
  server.registerTool(
    "convert_md_to_wxr",
    {
      title: "Convert Markdown to WordPress WXR XML",
      description:
        "Convert a batch of Markdown blog posts (with YAML frontmatter) into a single WordPress WXR XML file that can be imported into Squarespace via Settings → Advanced → Import / Export → WordPress.\n\nOne call = one feed = one blog. Every file in `files` is combined into a single XML that imports into one Squarespace blog collection. To target multiple blogs on the same site, call this tool once per blog with that blog's files and its own `config`.\n\nReturns the XML as text plus a summary of which posts were included, skipped, or produced warnings.",
      inputSchema: {
        files: z
          .array(
            z.object({
              name: z
                .string()
                .max(256)
                .describe("Filename including .md extension"),
              content: z
                .string()
                .max(200_000)
                .describe("Full Markdown content of the file, including YAML frontmatter"),
            }),
          )
          .min(1)
          .max(50)
          .describe("Array of Markdown files to convert (max 50 per call)"),
        config: z
          .object({
            blogTitle: z.string().describe("Blog title shown in the WXR channel"),
            baseUrl: z
              .string()
              .describe(
                "Base site URL — used for the channel link and as a prefix for post URLs",
              ),
            language: z
              .string()
              .optional()
              .describe('Language code, default "en"'),
            author: z.object({
              login: z
                .string()
                .describe("Author username (must be filesystem-safe — used in dc:creator)"),
              displayName: z.string().describe("Author display name"),
              email: z
                .string()
                .describe(
                  "Author email — required by the WXR schema; can be a placeholder",
                ),
              firstName: z.string().optional(),
              lastName: z.string().optional(),
            }),
            defaultCategory: z
              .string()
              .optional()
              .describe(
                'Fallback category for posts without a Channel: flag. Default "Uncategorized". Truncated to 25 chars.',
              ),
            skipOutlines: z
              .boolean()
              .optional()
              .describe(
                'Skip files ending "-outline.md" or with review status != "ready-for-cofounder-review". Default true.',
              ),
            stripBylineLines: z
              .boolean()
              .optional()
              .describe(
                "Strip the leading H1 and **Label:** metadata lines from the body before rendering (Squarespace shows the title and author separately). Default true.",
              ),
            target: z
              .enum(["squarespace", "wordpress"])
              .optional()
              .describe('Target platform. Currently only "squarespace" is implemented.'),
            cadence: z
              .object({
                startDate: z
                  .string()
                  .describe('First publication date, YYYY-MM-DD.'),
                daysOfWeek: z
                  .array(z.union([z.string(), z.number()]))
                  .optional()
                  .describe(
                    'Allowed days, e.g. ["mon", "wed"] or [1, 3]. Omit / empty = every day.',
                  ),
                timeOfDay: z
                  .string()
                  .optional()
                  .describe('HH:MM (24-hour). Default "09:00".'),
                order: z
                  .enum(["oldest-first", "newest-first"])
                  .optional()
                  .describe(
                    'Sort posts before assigning cadence dates. Default "oldest-first".',
                  ),
              })
              .optional()
              .describe(
                "Optional cadence override: spread posts on a schedule starting from `startDate`, instead of using each post's built: date.",
              ),
          })
          .describe("Per-batch configuration: author identity, blog metadata, behaviour toggles"),
      },
    },
    async ({ files, config }) => {
      const totalBytes = files.reduce((n, f) => n + f.content.length, 0);
      if (totalBytes > 2_000_000) {
        throw new Error(
          "Total Markdown payload exceeds the 2 MB limit — split into smaller batches.",
        );
      }

      const inputs: FileInput[] = files.map((f) => ({
        name: f.name,
        content: f.content,
      }));
      const fullConfig = normalizeConfig(config);
      const result = mdToWxr(inputs, fullConfig);

      const summary = [
        `Converted: ${result.posts.length} post(s)`,
        `Skipped: ${result.skipped.length} file(s)`,
        `Warnings: ${result.warnings.length}`,
        `XML size: ${(result.byteSize / 1024).toFixed(1)} KB`,
        result.byteSize > 15 * 1024 * 1024
          ? "WARNING: file exceeds Squarespace's ~15 MB practical limit. Consider splitting by date range."
          : "",
        "",
        "Posts (newest first):",
        ...result.posts.slice(0, 20).map(
          (p) =>
            `  [${p.meta.status.padEnd(7)}] ${p.meta.date.toISOString().slice(0, 10)}  ${p.meta.title}`,
        ),
        result.posts.length > 20 ? `  ... and ${result.posts.length - 20} more` : "",
        result.skipped.length > 0
          ? `\nSkipped:\n${result.skipped.map((s) => `  - ${s.filename}: ${s.reason}`).join("\n")}`
          : "",
        result.warnings.length > 0
          ? `\nWarnings:\n${result.warnings.map((w) => `  - ${w.filename}: ${w.message}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

      return {
        content: [
          { type: "text", text: summary },
          {
            type: "resource",
            resource: {
              uri: "data:application/xml;name=bulkblogger.xml",
              mimeType: "application/xml",
              text: result.xml,
            },
          },
        ],
      };
    },
  );
}

function normalizeConfig(c: ConfigInput): Config {
  return {
    blogTitle: c.blogTitle,
    baseUrl: c.baseUrl,
    language: c.language ?? "en",
    author: {
      login: c.author.login,
      displayName: c.author.displayName,
      email: c.author.email,
      ...(c.author.firstName ? { firstName: c.author.firstName } : {}),
      ...(c.author.lastName ? { lastName: c.author.lastName } : {}),
    },
    defaultCategory: c.defaultCategory ?? "Uncategorized",
    skipOutlines: c.skipOutlines ?? true,
    stripBylineLines: c.stripBylineLines ?? true,
    target: c.target ?? "squarespace",
    ...(c.cadence ? { cadence: c.cadence } : {}),
  };
}

interface ConfigInput {
  blogTitle: string;
  baseUrl: string;
  language?: string;
  author: {
    login: string;
    displayName: string;
    email: string;
    firstName?: string;
    lastName?: string;
  };
  defaultCategory?: string;
  skipOutlines?: boolean;
  stripBylineLines?: boolean;
  target?: "squarespace" | "wordpress";
  cadence?: {
    startDate: string;
    daysOfWeek?: Array<string | number>;
    timeOfDay?: string;
    order?: "oldest-first" | "newest-first";
  };
}
