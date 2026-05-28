/**
 * Bulk BLogger MCP server.
 *
 * Exposes the conversion engine as an MCP tool over Streamable HTTP, so AI
 * agents can call `convert_md_to_wxr` remotely. Runs on any runtime that
 * supports Web Standards: Node.js, Cloudflare Workers, Deno, Bun.
 *
 * Usage:
 *   - Local Node:  `npm run mcp:dev` then connect to http://localhost:3000/mcp
 *   - Cloudflare:  `npm run mcp:deploy` deploys to Workers
 */
import { Hono } from "hono";
import { cors } from "hono/cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { registerTools } from "./tools.js";

function buildServer(): McpServer {
  const server = new McpServer({
    name: "bulkblogger",
    version: "0.1.0",
  });
  registerTools(server);
  return server;
}

const app = new Hono();

app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "mcp-session-id",
      "Last-Event-ID",
      "mcp-protocol-version",
    ],
    exposeHeaders: ["mcp-session-id", "mcp-protocol-version"],
  }),
);

app.get("/", (c) =>
  c.json({
    name: "bulkblogger MCP server",
    version: "0.1.0",
    endpoints: {
      mcp: "/mcp",
      health: "/health",
    },
    docs: "https://github.com/jamesh-Pivotal/bulkblogger-mcp",
  }),
);

app.get("/health", (c) => c.json({ status: "ok" }));

// Stateless MCP — a fresh transport + server per request.
app.all("/mcp", async (c) => {
  const transport = new WebStandardStreamableHTTPServerTransport();
  const server = buildServer();
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

// Cloudflare Workers entry.
export default {
  fetch: app.fetch,
};

// Node entry — only runs when invoked directly (e.g. `tsx src/mcp/server.ts`).
// Skip on Cloudflare Workers (where `process` and `WebSocketPair` differ).
const isCloudflare =
  typeof globalThis !== "undefined" && "WebSocketPair" in globalThis;
const isNodeEntry =
  !isCloudflare && typeof process !== "undefined" && process.argv?.[1];

if (isNodeEntry) {
  const { pathToFileURL } = await import("node:url");
  const invokedAs = pathToFileURL(process.argv[1]!).href;
  if (import.meta.url === invokedAs) {
    const { serve } = await import("@hono/node-server");
    const port = process.env["MCP_PORT"]
      ? parseInt(process.env["MCP_PORT"], 10)
      : 3000;
    console.log(`Bulk BLogger MCP server on http://localhost:${port}`);
    console.log(`  MCP endpoint:  http://localhost:${port}/mcp`);
    console.log(`  Health check:  http://localhost:${port}/health`);
    serve({ fetch: app.fetch, port });
  }
}
