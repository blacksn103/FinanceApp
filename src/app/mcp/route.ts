import { NextRequest, NextResponse } from 'next/server';
import { extractApiKey, getUserFromApiKey } from '@/lib/api-keys';
import { TOOLS } from '@/lib/mcp/tools';
import { handleTool } from '@/lib/mcp/handlers';
import { McpError } from '@/lib/mcp/scope';

// MCP HTTP endpoint: stateless JSON-RPC over POST.
// Implements the subset Claude Code's `"type": "http"` MCP client uses:
//   - initialize
//   - tools/list
//   - tools/call
//   - notifications/initialized (no-op)

export const runtime = 'nodejs';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

const SERVER_INFO = { name: 'financeapp', version: '1.0.0' };
const PROTOCOL_VERSION = '2024-11-05';

function rpcResult(id: JsonRpcRequest['id'], result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(id: JsonRpcRequest['id'], code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export async function POST(request: NextRequest) {
  const apiKey = extractApiKey(request.headers);
  const apiUser = await getUserFromApiKey(apiKey);

  // initialize doesn't strictly require auth, but to keep things simple we require it everywhere.
  if (!apiUser) {
    return NextResponse.json(
      rpcError(null, -32001, 'Invalid or missing API key. Send it as `x-api-key` header.'),
      { status: 401 },
    );
  }

  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return NextResponse.json(rpcError(null, -32700, 'Parse error'), { status: 400 });
  }

  const id = body.id ?? null;
  const method = body.method || '';
  const params = body.params || {};

  try {
    switch (method) {
      case 'initialize': {
        return NextResponse.json(
          rpcResult(id, {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          }),
        );
      }
      case 'notifications/initialized':
      case 'notifications/cancelled': {
        // Notifications carry no id and expect no response, but Next.js requires one.
        return new NextResponse(null, { status: 202 });
      }
      case 'tools/list': {
        return NextResponse.json(rpcResult(id, { tools: TOOLS }));
      }
      case 'tools/call': {
        const toolName = String((params as { name?: string }).name || '');
        const toolArgs = ((params as { arguments?: Record<string, unknown> }).arguments || {});
        try {
          const result = await handleTool(apiUser, toolName, toolArgs);
          return NextResponse.json(
            rpcResult(id, {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            }),
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unknown error';
          return NextResponse.json(
            rpcResult(id, {
              content: [{ type: 'text', text: `Error: ${message}` }],
              isError: true,
            }),
          );
        }
      }
      case 'ping': {
        return NextResponse.json(rpcResult(id, {}));
      }
      default:
        return NextResponse.json(rpcError(id, -32601, `Method not found: ${method}`), { status: 200 });
    }
  } catch (err) {
    if (err instanceof McpError) {
      return NextResponse.json(rpcError(id, -32603, err.message), { status: 200 });
    }
    console.error('[mcp] handler error', err);
    return NextResponse.json(rpcError(id, -32603, 'Internal error'), { status: 500 });
  }
}

export async function GET() {
  // Some MCP clients probe the endpoint with GET. Reply with server info.
  return NextResponse.json({
    server: SERVER_INFO,
    protocolVersion: PROTOCOL_VERSION,
    transport: 'http',
    note: 'POST JSON-RPC requests with x-api-key header.',
  });
}
