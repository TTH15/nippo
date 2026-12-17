// 外部AI連携のOAuth入口。oidc-provider が Node の req/res を使うため、ここだけ Pages Router に置く。
import type { NextApiRequest, NextApiResponse } from "next";
import { connectPath } from "@/lib/mcp/connectReturn";
import { MCP_SCOPE_NAMES } from "@/lib/mcp/scopes";
import { handleApproval } from "@/server/mcp/approval";
import { isMcpEnabled, mcpConfig, OAUTH_PATH } from "@/server/mcp/config";
import { takeOAuthRequest } from "@/server/mcp/requestLimit";
import { oauthProvider } from "@/server/mcp/oauthProvider";

export const config = { api: { bodyParser: false, externalResolver: true } };

/** 使う入口だけを通す。値は送信元ごとの1分あたりの上限（null は数えない）。 */
const ROUTES: Record<string, number | null> = {
  "GET /auth": 20, "GET /auth/:uid": 60,
  // 連携先のサーバーから来るため、多くの利用者が同じ送信元になる。
  "POST /token": 600, "POST /token/revocation": 600,
  "GET /jwks": null, "GET /.well-known/openid-configuration": null,
};
const MAX_QUERY_LENGTH = 4096;
const SESSION_COOKIE = /^hakotora_mcp_session(\.|=)/;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (!isMcpEnabled()) return res.status(404).json({ error: "Not found" });
  try {
    const segments = Array.isArray(req.query.path) ? req.query.path : [];
    const { origin } = mcpConfig();
    const { host, protocol } = new URL(origin);
    // 送られてきたホスト名を信用せず、公開URLを設定値に固定する。
    req.headers.host = host;
    req.headers["x-forwarded-host"] = host;
    req.headers["x-forwarded-proto"] = protocol.slice(0, -1);

    if (segments[0] === "interaction") {
      const [, uid = "", action] = segments;
      // ライブラリのCookieはこのパスの下だけに届く。画面は /mcp-connect に置く。
      if (!action && req.method === "GET") return res.redirect(303, connectPath(uid));
      const reply = await handleApproval(req, res, uid, action ?? "");
      return res.status(reply.status).json(reply.body);
    }

    const path = `/${segments.map(encodeURIComponent).join("/")}`;
    const route = segments[0] === "auth" && segments.length === 2 ? "/auth/:uid" : path;
    const limit = ROUTES[`${req.method} ${route}`];
    if (limit === undefined) return res.status(404).json({ error: "Not found" });
    if ((req.url ?? "").length > MAX_QUERY_LENGTH) return res.status(414).json({ error: "invalid_request" });
    if (limit !== null && !await takeOAuthRequest(req, route, limit)) {
      res.setHeader("Retry-After", "60");
      return res.status(429).json({ error: "temporarily_unavailable" });
    }
    const query = new URLSearchParams((req.url ?? "").split("?")[1] ?? "");
    if (segments[0] === "auth") {
      // 前回の許可が残っていても使わず、毎回その場の本人で始める。
      req.headers.cookie = (req.headers.cookie ?? "").split(/;\s*/).filter(cookie => !SESSION_COOKIE.test(cookie)).join("; ");
      // 範囲を指定しない連携先には、選べる範囲をすべて許可画面に出す。
      if (segments.length === 1 && req.method === "GET" && !query.get("scope")) query.set("scope", MCP_SCOPE_NAMES.join(" "));
    }
    const suffix = query.size ? `?${query}` : "";
    req.url = path + suffix;
    (req as NextApiRequest & { originalUrl?: string }).originalUrl = OAUTH_PATH + path + suffix;
    await oauthProvider().callback()(req, res);
  } catch (error) {
    console.error("[mcp] oauth unavailable", error instanceof Error ? error.message : (error as { code?: string })?.code);
    if (!res.headersSent) res.status(503).json({ error: "接続を確認できませんでした。時間をおいてもう一度お試しください" });
  }
}
