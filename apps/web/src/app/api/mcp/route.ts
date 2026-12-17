import {
  bearerAuthChallengeResponse, createMcpHandler, getOAuthProtectedResourceMetadataUrl, OAuthError, OAuthErrorCode,
  originValidationResponse, verifyBearerToken, type AuthInfo,
} from "@modelcontextprotocol/server";
import { MCP_SCOPE_NAMES } from "@/lib/mcp/scopes";
import { resolveActor, type ActorContext } from "@/server/mcp/actor";
import { isMcpEnabled, mcpConfig } from "@/server/mcp/config";
import { CALLS_PER_MINUTE, checkConnection, type Connection } from "@/server/mcp/connections";
import { oauthProvider } from "@/server/mcp/oauthProvider";
import { createMcpServer } from "@/server/mcp/tools";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 256 * 1024;

class RateLimitedError extends Error {}
const noStore = { "Cache-Control": "no-store" };

/** 1リクエスト＝1呼び出しにする。まとめ送りを通すと回数制限が効かない。 */
async function readMessage(request: Request): Promise<{ body: unknown } | Response> {
  const reject = (status: number, code: number, message: string) => Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers: noStore });
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return reject(413, -32600, "Request too large");
    chunks.push(chunk);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return reject(400, -32700, "Parse error"); }
  return Array.isArray(body) ? reject(400, -32600, "Batch requests are not supported") : { body };
}

// 業務セッション（work / admin）のJWTはここでは通らない。専用トークンだけをDBで照合する。
async function verifyAccessToken(token: string): Promise<AuthInfo> {
  const record = await oauthProvider().AccessToken.find(token);
  if (!record?.grantId || !record.clientId || !record.exp || record.jkt) throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid access token");
  const connection = await checkConnection(record.grantId, CALLS_PER_MINUTE);
  if (connection.status === "rate_limited") throw new RateLimitedError();
  if (connection.status !== "ok" || connection.clientId !== record.clientId || connection.driverId !== record.accountId) {
    throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid access token");
  }
  return {
    token, clientId: record.clientId, scopes: [...record.scopes], expiresAt: record.exp,
    resource: typeof record.aud === "string" ? new URL(record.aud) : undefined, extra: { connection },
  };
}

const handler = createMcpHandler(({ authInfo }) => {
  const actor = authInfo?.extra?.actor as ActorContext | undefined;
  if (!actor) throw new Error("Missing actor");
  return createMcpServer(actor);
}, { responseMode: "json", onerror: error => console.error("[mcp] request error", error.message) });

async function serve(request: Request): Promise<Response> {
  if (!isMcpEnabled()) return Response.json({ error: "Not found" }, { status: 404, headers: noStore });
  try {
    const config = mcpConfig();
    const rejected = originValidationResponse(request, [new URL(config.origin).hostname, ...config.clientHosts]);
    if (rejected) return rejected;
    const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(new URL(config.resource));
    let authInfo: AuthInfo;
    try {
      authInfo = await verifyBearerToken(request.headers.get("authorization"), {
        verifier: { verifyAccessToken }, expectedResource: new URL(config.resource), resourceMetadataUrl,
      });
    } catch (error) {
      if (error instanceof RateLimitedError) {
        return Response.json({ error: "rate_limited" }, { status: 429, headers: { ...noStore, "Retry-After": "60" } });
      }
      if (!(error instanceof OAuthError)) throw error;
      // scope を添えて、連携先が最初に求める範囲を伝える。
      return bearerAuthChallengeResponse(error, { resourceMetadataUrl, requiredScopes: [...MCP_SCOPE_NAMES] });
    }
    const message = request.method === "POST" ? await readMessage(request) : null;
    if (message instanceof Response) return message;
    const actor = await resolveActor(authInfo.extra?.connection as Connection, authInfo.scopes);
    const response = await handler.fetch(request, { authInfo: { ...authInfo, extra: { actor } }, ...(message ? { parsedBody: message.body } : {}) });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    // 照合できないときは通さない。理由は外へ出さない。
    console.error("[mcp] unavailable", error instanceof Error ? error.message : (error as { code?: string })?.code);
    return Response.json({ error: "temporarily_unavailable" }, { status: 503, headers: { ...noStore, "Retry-After": "10" } });
  }
}

export async function GET(request: Request) { return serve(request); }
export async function POST(request: Request) { return serve(request); }
export async function DELETE(request: Request) { return serve(request); }
