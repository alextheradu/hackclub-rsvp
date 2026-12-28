import { authorizeKey, readJson } from "@/lib/api/http";
import { INSTRUCTIONS, TOOLS, toolsFor } from "@/lib/api/mcp";

// An MCP server over Streamable HTTP. It keeps no sessions and never pushes
// anything, so each POST is one JSON-RPC message with one JSON answer. The key
// comes in a header on every request and browsers get no CORS headers, so a
// page on another site can't use someone's access.

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

type Id = string | number | null;

function reply(id: Id, message: object): Response {
  return Response.json(
    { jsonrpc: "2.0", id, ...message },
    { headers: { "Cache-Control": "no-store" } },
  );
}

const failure = (id: Id, code: number, message: string) =>
  reply(id, { error: { code, message } });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export async function POST(request: Request) {
  // Before reading the message, so a client with a bad key finds out when it
  // connects and not on its first tool call.
  const access = await authorizeKey(request);
  if (!access.ok) return access.response;

  const message = await readJson(request);
  if (message === undefined) {
    return failure(null, -32700, "The body must be JSON, up to 64 KB.");
  }
  if (!isObject(message) || typeof message.method !== "string") {
    return failure(null, -32600, "Send one JSON-RPC request at a time.");
  }
  // Notifications have no id and want no answer.
  if (message.id === undefined) return new Response(null, { status: 202 });
  const id = message.id as Id;
  const params = isObject(message.params) ? message.params : {};

  switch (message.method) {
    case "initialize":
      return reply(id, {
        result: {
          protocolVersion:
            VERSIONS.find((version) => version === params.protocolVersion) ??
            VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: {
            name: "hackclub-rsvp",
            title: "hackclub.rsvp",
            version: "1",
          },
          instructions: INSTRUCTIONS,
        },
      });
    case "ping":
      return reply(id, { result: {} });
    case "tools/list":
      return reply(id, { result: { tools: toolsFor(access.auth) } });
    case "tools/call": {
      const tool = TOOLS.find(({ name }) => name === params.name);
      if (!tool) return failure(id, -32602, "There is no tool by that name.");
      const args = isObject(params.arguments) ? params.arguments : {};
      const missing = tool.required.filter((name) => args[name] === undefined);
      const response =
        missing.length === 0 ? await tool.call(args, request) : null;
      return reply(id, {
        result: {
          content: [
            {
              type: "text",
              text: response
                ? await response.text()
                : `Missing: ${missing.join(", ")}.`,
            },
          ],
          isError: !response?.ok,
        },
      });
    }
    default:
      return failure(id, -32601, `${message.method} isn't supported.`);
  }
}

// Clients may ask for a stream of server messages. There are none.
export function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
