const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StreamableHTTPClientTransport,
} = require("@modelcontextprotocol/sdk/client/streamableHttp.js");

const MCP_URL =
  process.env.MCP_GATEWAY_URL || "https://mcp.inno-axon.com/mcp";

const MCP_PROJECT_KEY =
  process.env.MCP_PROJECT_KEY || "crm-biz";

async function connectMcp() {
  const baseUrl = new URL(MCP_URL);

  const client = new Client({
    name: "ai-panel-demo-api",
    version: "1.0.0",
  });

  // 현재 gateway는 streamable-http가 정상 동작하므로
  // SSE fallback은 잠시 제거
  const transport = new StreamableHTTPClientTransport(baseUrl);

  await client.connect(transport);

  return { client, transport, mode: "streamable-http" };
}

async function withMcpClient(fn) {
  const { client, transport, mode } = await connectMcp();

  try {
    return await fn(client, transport, mode);
  } finally {
    try {
      if (transport && typeof transport.terminateSession === "function") {
        await transport.terminateSession();
      }
    } catch (_) {}

    try {
      await client.close();
    } catch (_) {}
  }
}

async function mcpHealthCheck() {
  return withMcpClient(async (client, _transport, mode) => {
    console.log("[MCP] health_check via", mode, "projectKey=", MCP_PROJECT_KEY);

    return await client.callTool({
      name: "health_check",
      arguments: {},
    });
  });
}

async function listMcpTools() {
  return withMcpClient(async (client, _transport, mode) => {
    console.log("[MCP] listTools via", mode, "projectKey=", MCP_PROJECT_KEY);

    return await client.listTools();
  });
}

async function generateImageViaMcp({
  promptEn,
  aspectRatio = "1:1",
  size,
  fileBaseName = "campaign_visual",
}) {
  return withMcpClient(async (client, _transport, mode) => {
    const args = {
      prompt_en: promptEn,
      aspectRatio,
      fileBaseName,
    };

    if (size) {
      args.size = size;
    }

    console.log("[MCP] generate_image_nanobanana via", mode, {
      projectKey: MCP_PROJECT_KEY,
      args,
    });

    return await client.callTool({
      name: "generate_image_nanobanana",
      arguments: args,
    });
  });
}

module.exports = {
  mcpHealthCheck,
  listMcpTools,
  generateImageViaMcp,
};