# Bulk Blogger MCP

A small, **self-hosted** [Model Context Protocol](https://modelcontextprotocol.io) server that turns a
batch of Markdown blog posts (with YAML frontmatter) into a single **WordPress WXR XML** file — the only
format Squarespace accepts for bulk blog imports.

It runs on **your own machine**, so your content never leaves your computer.

Part of [Pivotal-Hub](https://pivotalpath.co.uk) by Pivotal Path.

---

## Run it

### With Docker (recommended)

Needs [Docker](https://docs.docker.com/get-docker/).

```bash
git clone https://github.com/jamesh-Pivotal/bulkblogger-mcp
cd bulkblogger-mcp
docker compose up
```

### Without Docker

Needs [Node.js](https://nodejs.org) 18 or newer.

```bash
git clone https://github.com/jamesh-Pivotal/bulkblogger-mcp
cd bulkblogger-mcp
npm install
npm run mcp:serve
```

Either way the server starts on **`http://localhost:3000`** with:

- `POST /mcp` — the MCP endpoint (Streamable HTTP)
- `GET  /health` — health check

---

## Connect your client

Point any local MCP client at `http://localhost:3000/mcp`.

**Claude Desktop** — Connectors → *Add custom connector* → paste the URL.

**Cursor** — add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "bulk-blogger": {
      "url": "http://localhost:3000/mcp",
      "type": "streamableHttp"
    }
  }
}
```

> **Note:** Claude.ai on the web can't reach `localhost` (it runs in the cloud), so use a local client
> like Claude Desktop or Cursor.

---

## The tool: `convert_md_to_wxr`

Give it a batch of Markdown files plus a small config (blog title, author, optional posting cadence) and
it returns a single WordPress WXR XML file you can import into Squarespace via
**Settings → Advanced → Import / Export → WordPress**.

One call = one feed = one blog.

**Input limits:** max 50 files per call, 200 KB per file, 2 MB total — oversized batches are rejected
with a clear error.

Example input:

```json
{
  "files": [
    { "name": "post-2026-05-24.md", "content": "---\nbuilt: 2026-05-24\n---\n# Title\n\nBody..." }
  ],
  "config": {
    "blogTitle": "My Blog",
    "baseUrl": "https://example.com",
    "author": { "login": "admin", "displayName": "Admin", "email": "admin@example.com" }
  }
}
```

Output: a text summary plus a `resource` block whose `text` is the WXR XML.

---

## License

MIT
