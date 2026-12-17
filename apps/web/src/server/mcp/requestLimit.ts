import { createHmac } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { supabase } from "@/server/db/client";
import { mcpConfig } from "./config";

/** ログイン前に呼べる入口の回数制限。送信元はハッシュにし、Vercelが付けたヘッダーだけを信用する。 */
export async function takeOAuthRequest(req: IncomingMessage, route: string, limit: number): Promise<boolean> {
  const header = process.env.VERCEL === "1" ? req.headers["x-vercel-forwarded-for"] : undefined;
  const ip = typeof header === "string" && isIP(header.trim()) ? header.trim() : null;
  const bucket = ip ? createHmac("sha256", mcpConfig().encryptionKey).update(`request:${route}:${ip}`).digest("hex") : null;
  const { data, error } = await supabase.rpc("mcp_take_request", { p_bucket: bucket, p_limit: limit });
  if (error) throw error;
  return data === true;
}
