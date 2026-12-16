import Provider, { errors, type Configuration } from "oidc-provider";
import { MCP_SCOPE_NAMES } from "@/lib/mcp/scopes";
import { CONNECTION_DAYS, checkConnection } from "./connections";
import { OAUTH_PATH, mcpConfig, type McpConfig } from "./config";
import { OAuthRecordStore } from "./recordStore";

const ACCESS_TOKEN_SECONDS = 10 * 60;
const REFRESH_TOKEN_SECONDS = 30 * 86_400;
const SUPPORTED_GRANTS = ["authorization_code", "refresh_token"];
const isLoopback = (value: unknown) => {
  const url = typeof value === "string" ? URL.parse(value) : null;
  return url?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
};

/**
 * 連携先が公開するクライアント情報を、ハコ虎が使う範囲に狭める。
 * 対応しない発行方式（jwt-bearer等）は落とし、PC内へ戻るアプリはnativeとして扱う。
 */
export function normalizeClientMetadata(input: Record<string, unknown>): Record<string, unknown> {
  const redirects = Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
  const grants = Array.isArray(input.grant_types) ? input.grant_types.filter(grant => SUPPORTED_GRANTS.includes(grant as string)) : ["authorization_code"];
  return {
    client_id: input.client_id,
    client_name: typeof input.client_name === "string" ? input.client_name.slice(0, 80) : undefined,
    redirect_uris: redirects,
    grant_types: grants,
    response_types: ["code"],
    token_endpoint_auth_method: input.token_endpoint_auth_method ?? "none",
    ...(input.token_endpoint_auth_signing_alg ? { token_endpoint_auth_signing_alg: input.token_endpoint_auth_signing_alg } : {}),
    ...(input.jwks_uri ? { jwks_uri: input.jwks_uri } : {}),
    ...(input.jwks ? { jwks: input.jwks } : {}),
    application_type: redirects.length > 0 && redirects.every(isLoopback) ? "native" : "web",
  };
}

/** 連携先のクライアント情報は、許可したホストの /oauth/ 配下だけを読む。 */
const allowedDocument = (config: McpConfig, value: string) => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.port && config.clientHosts.has(url.hostname) && url.pathname.startsWith("/oauth/") && !url.search;
};

/** 取得先は許可したホストだけ。転送は追わない。 */
async function fetchClientDocument(config: McpConfig, input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (!allowedDocument(config, url)) throw new Error("Client metadata URL is not allowed");
  const response = await fetch(url, { ...init, redirect: "manual", cache: "no-store" });
  if (response.status !== 200) return response;
  const body = await response.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || !("redirect_uris" in body)) return response;
  const headers = new Headers({ "Content-Type": "application/json" });
  const cacheControl = response.headers.get("cache-control");
  if (cacheControl) headers.set("Cache-Control", cacheControl);
  return new Response(JSON.stringify(normalizeClientMetadata(body)), { status: 200, headers });
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

export function buildProvider(config: McpConfig): Provider {
  const secure = config.origin.startsWith("https:");
  const cookie = { httpOnly: true, sameSite: "lax", secure, signed: true } as const;
  const configuration: Configuration = {
    adapter: OAuthRecordStore,
    clients: config.clients.map(normalizeClientMetadata) as unknown as Configuration["clients"],
    clientDefaults: { id_token_signed_response_alg: "EdDSA", token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] },
    clientAuthMethods: ["none", "private_key_jwt"],
    enabledJWA: { idTokenSigningAlgValues: ["EdDSA"] },
    jwks: { keys: [config.signingJwk] } as unknown as Configuration["jwks"],
    cookies: {
      keys: [config.cookieKey], long: cookie, short: cookie,
      names: { session: "hakotora_mcp_session", interaction: "hakotora_mcp_interaction", resume: "hakotora_mcp_resume" },
    },
    // 会員情報は渡さない。連携先が受け取るのは業務ツール用の範囲だけ。
    scopes: [],
    claims: {},
    responseTypes: ["code"],
    pkce: { required: () => true },
    ttl: {
      AccessToken: ACCESS_TOKEN_SECONDS, AuthorizationCode: 60, Interaction: 600, Session: 600,
      RefreshToken: REFRESH_TOKEN_SECONDS, Grant: CONNECTION_DAYS * 86_400, IdToken: 300,
    },
    rotateRefreshToken: true,
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed("refresh_token"),
    expiresWithSession: async () => false,
    // 以前の許可を使い回さず、毎回その場で許可したものだけを使う。
    loadExistingGrant: async ctx => {
      const grantId = ctx.oidc.result?.consent?.grantId;
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
    },
    // コード交換・更新のたびに、所属と接続の有効性をDBで照合する。
    findAccount: async (_ctx, sub, token) => {
      if (token) {
        const grantId = "grantId" in token && typeof token.grantId === "string" ? token.grantId : null;
        if (!grantId) return undefined;
        const connection = await checkConnection(grantId, null);
        if (connection.status !== "ok" || connection.driverId !== sub) return undefined;
      }
      return { accountId: sub, claims: async () => ({ sub }) };
    },
    interactions: { url: (_ctx, interaction) => `${OAUTH_PATH}/interaction/${interaction.uid}` },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      // ログイン前に行を作れる方式と、MCP側で検証しない方式は使わない。
      pushedAuthorizationRequests: { enabled: false },
      dPoP: { enabled: false },
      revocation: { enabled: true },
      clientIdMetadataDocument: {
        enabled: true,
        allowFetch: async (_ctx, clientId) => allowedDocument(config, clientId),
        allowClient: async (_ctx, client) => allowedDocument(config, client.clientId),
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async () => config.resource,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx, resource) => {
          if (resource !== config.resource) throw new errors.InvalidTarget();
          return { scope: MCP_SCOPE_NAMES.join(" "), audience: config.resource, accessTokenFormat: "opaque", accessTokenTTL: ACCESS_TOKEN_SECONDS };
        },
      },
    },
    fetch: (url, options) => fetchClientDocument(config, url, options),
    renderError: async (ctx, out) => {
      ctx.type = "html";
      ctx.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
      ctx.body = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>連携できませんでした</title><body style="font-family:sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#0f172a"><h1 style="font-size:1.25rem">連携できませんでした</h1><p>連携元のアプリから、もう一度接続してください。</p><p style="color:#64748b;font-size:.75rem">${escapeHtml(String(out.error))}</p></body></html>`;
    },
  };
  const provider = new Provider(config.issuer, configuration);
  // 公開URLは入口側で設定値に固定したヘッダーから組み立てる。
  provider.proxy = true;
  provider.on("server_error", (_ctx, error) => console.error("[mcp] oauth server error", error?.name, error?.message));
  return provider;
}

let cached: Provider | undefined;
export const oauthProvider = () => (cached ??= buildProvider(mcpConfig()));
