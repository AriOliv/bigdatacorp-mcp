/**
 * Optional HTTP transport for the BigDataCorp MCP server (Streamable HTTP).
 * Each MCP session reuses the credentials configured via env (BDC_ACCESS_TOKEN,
 * BDC_TOKEN_ID, BDC_DOMAIN). For multi-tenant use, layer your own auth in front
 * of this process.
 */

import dotenv from "dotenv";
dotenv.config();

import express from "express";
import { randomUUID } from "crypto";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  type Tool,
  type CallToolRequest,
} from "@modelcontextprotocol/sdk/types.js";

import { toolDefinitions, executeTool, MCP_INSTRUCTIONS } from "./index.js";

const PORT = Number(process.env.PORT || 3000);

function buildServer(): McpServer {
  const mcp = new McpServer(
    { name: "@bigdatacorp/mcp", version: "0.1.0" },
    { capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS },
  );
  const server = mcp.server;
  const toolMap = new Map(toolDefinitions.map((d) => [d.name, d]));

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools: Tool[] = toolDefinitions.map((def) => ({
      name: def.name,
      description: def.description,
      inputSchema: { type: "object" as const, ...def.inputSchema },
    }));
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request: CallToolRequest) => {
    const { name, arguments: args } = request.params;
    const def = toolMap.get(name);
    if (!def) {
      return {
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
        isError: true,
      };
    }
    return executeTool(def, (args as Record<string, unknown>) || {});
  });

  return mcp;
}

const app = express();
app.use(express.json({ limit: "4mb" }));

app.get("/healthz", (_req, res) => {
  res.json({
    ok: true,
    name: "@bigdatacorp/mcp",
    version: "0.1.0",
    tools: toolDefinitions.length,
  });
});

// Streamable HTTP transport — one transport per session, keyed by Mcp-Session-Id header.
const transports = new Map<string, StreamableHTTPServerTransport>();

app.post("/mcp", async (req, res) => {
  const sessionId =
    (req.header("mcp-session-id") as string | undefined) || undefined;

  let transport = sessionId ? transports.get(sessionId) : undefined;

  if (!transport) {
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id: string) => {
        transports.set(id, transport!);
      },
    });
    transport.onclose = () => {
      if (transport!.sessionId) transports.delete(transport!.sessionId);
    };
    const mcp = buildServer();
    await mcp.connect(transport);
  }

  await transport.handleRequest(req, res, req.body);
});

app.get("/mcp", async (req, res) => {
  const sessionId = req.header("mcp-session-id") as string | undefined;
  const transport = sessionId ? transports.get(sessionId) : undefined;
  if (!transport) {
    res.status(404).send("Unknown session");
    return;
  }
  await transport.handleRequest(req, res);
});

app.delete("/mcp", async (req, res) => {
  const sessionId = req.header("mcp-session-id") as string | undefined;
  const transport = sessionId ? transports.get(sessionId) : undefined;
  if (!transport) {
    res.status(404).send("Unknown session");
    return;
  }
  await transport.handleRequest(req, res);
});

app.listen(PORT, () => {
  console.log(
    `BigDataCorp MCP server listening on :${PORT} (POST /mcp, ${toolDefinitions.length} tools)`,
  );
});
