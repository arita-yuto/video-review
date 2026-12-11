import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createRouter } from "@/server/lib/openapi/router";
import { createMcpServer } from "@/server/lib/mcp/server";

// The MCP endpoint AI agents connect to. It speaks the MCP protocol rather than a REST shape,
// so it is a plain route and stays out of the OpenAPI document.
export const mcpRouter = createRouter(["viewer", "admin"]).all("/", async (c) => {
    // Stateless: a fresh server per request, answered as plain JSON so nothing stays open.
    const server = await createMcpServer(c.req.raw);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
        return await transport.handleRequest(c.req.raw);
    } finally {
        await server.close();
    }
});
