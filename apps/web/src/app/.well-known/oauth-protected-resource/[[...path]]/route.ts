import { MCP_SCOPE_NAMES } from "@/lib/mcp/scopes";
import { isMcpEnabled, MCP_PATH, mcpConfig } from "@/server/mcp/config";

export const dynamic = "force-dynamic";

/** MCPの認可サーバーの場所（RFC 9728）。会社や利用者の情報は含めない。 */
export async function GET(_request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path } = await params;
  if (!isMcpEnabled() || (path && `/${path.join("/")}` !== MCP_PATH)) return Response.json({ error: "Not found" }, { status: 404 });
  const config = mcpConfig();
  return Response.json({
    resource: config.resource,
    authorization_servers: [config.issuer],
    scopes_supported: MCP_SCOPE_NAMES,
    bearer_methods_supported: ["header"],
    resource_name: "ハコ虎",
  }, { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
}
