import { createPrivateKey, hkdfSync } from "node:crypto";

// 外部AI連携の設定。MCP_ENABLED=1 になるまで、入口はすべて404のまま。
export const OAUTH_PATH = "/api/oauth";
export const MCP_PATH = "/api/mcp";
/** 自動で受け入れる連携先。公開クライアント情報（CIMD）の配布元ホストで判定する。 */
const DEFAULT_CLIENT_HOSTS = ["claude.ai", "chatgpt.com"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export type McpConfig = {
  origin: string;
  issuer: string;
  resource: string;
  clientHosts: ReadonlySet<string>;
  clients: Record<string, unknown>[];
  cookieKey: string;
  encryptionKey: Buffer;
  signingJwk: Record<string, unknown>;
};

export const isMcpEnabled = () => process.env.MCP_ENABLED === "1";

export function buildConfig(env: Readonly<Record<string, string | undefined>>): McpConfig {
  const url = new URL(env.MCP_PUBLIC_ORIGIN ?? "");
  if (url.origin !== env.MCP_PUBLIC_ORIGIN || (url.protocol !== "https:" && !LOCAL_HOSTS.has(url.hostname))) {
    throw new Error("MCP_PUBLIC_ORIGIN must be an https origin");
  }
  const secret = env.MCP_OAUTH_SECRET ?? "";
  if (secret.length < 32 || secret === env.JWT_SECRET) throw new Error("MCP_OAUTH_SECRET must be a dedicated secret of 32+ characters");
  const derive = (purpose: string) => Buffer.from(hkdfSync("sha256", secret, "hakotora-mcp-v1", purpose, 32));
  // PKCS#8 の固定ヘッダー＋32byteの種で Ed25519 鍵にする。
  const signing = createPrivateKey({ format: "der", type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), derive("signing")]) });
  const clients = JSON.parse(env.MCP_OAUTH_CLIENTS || "[]");
  if (!Array.isArray(clients)) throw new Error("MCP_OAUTH_CLIENTS must be a JSON array");
  const hosts = env.MCP_CLIENT_HOSTS === undefined ? DEFAULT_CLIENT_HOSTS : env.MCP_CLIENT_HOSTS.split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
  return {
    origin: url.origin,
    issuer: url.origin + OAUTH_PATH,
    resource: url.origin + MCP_PATH,
    clientHosts: new Set(hosts),
    clients,
    cookieKey: derive("cookie").toString("hex"),
    encryptionKey: derive("records"),
    signingJwk: { ...signing.export({ format: "jwk" }), use: "sig", alg: "EdDSA" },
  };
}

let cached: McpConfig | undefined;
export const mcpConfig = () => (cached ??= buildConfig(process.env));
