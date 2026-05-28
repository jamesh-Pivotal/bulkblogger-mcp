import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

/**
 * Convert a Markdown body string into sanitized HTML ready for
 * <content:encoded> in WXR.
 *
 * Squarespace strips inline styles, custom CSS, and scripts during import.
 * We allow the semantic HTML it does render: headings, paragraphs, lists,
 * blockquotes, code blocks, links, images, and the iframe embeds it
 * accepts for YouTube/Vimeo etc.
 */
export function markdownToHtml(md: string): string {
  // Marked: GFM by default in v14. Render synchronously.
  marked.setOptions({
    gfm: true,
    breaks: false,
  });

  const rawHtml = marked.parse(md, { async: false }) as string;

  return sanitizeHtml(rawHtml, {
    allowedTags: [
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "p",
      "ul",
      "ol",
      "li",
      "blockquote",
      "pre",
      "code",
      "strong",
      "em",
      "del",
      "a",
      "img",
      "br",
      "hr",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "iframe",
    ],
    allowedAttributes: {
      a: ["href", "title", "rel", "target"],
      img: ["src", "alt", "title", "width", "height"],
      iframe: [
        "src",
        "title",
        "width",
        "height",
        "frameborder",
        "allow",
        "allowfullscreen",
      ],
      code: ["class"], // GFM language hints
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: {
      iframe: ["https"],
    },
    // Iframes must come from known embed providers.
    allowedIframeHostnames: [
      "www.youtube.com",
      "youtube.com",
      "player.vimeo.com",
      "www.loom.com",
      "open.spotify.com",
      "w.soundcloud.com",
    ],
    disallowedTagsMode: "discard",
    transformTags: {
      // External links: open in a new tab and isolate the opener.
      a: (tagName, attribs) => {
        const href = attribs.href ?? "";
        if (/^https?:\/\//.test(href)) {
          return {
            tagName,
            attribs: {
              ...attribs,
              target: "_blank",
              rel: "noopener noreferrer",
            },
          };
        }
        return { tagName, attribs };
      },
    },
  });
}

/**
 * Generate a short HTML excerpt — the first paragraph, truncated to ~280
 * characters. Used for <excerpt:encoded>.
 */
export function htmlExcerpt(html: string, maxChars = 280): string {
  const firstP = html.match(/<p>([\s\S]*?)<\/p>/i);
  if (!firstP) return "";
  const text = sanitizeHtml(firstP[1]!, { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxChars) return `<p>${text}</p>`;
  const truncated = text.slice(0, maxChars).replace(/\s+\S*$/, "");
  return `<p>${truncated}…</p>`;
}
