import { supabase } from "@/server/db/client";

/** 1接続あたり1分間の呼び出し上限。 */
export const CALLS_PER_MINUTE = 60;
export const CONNECTION_DAYS = 90;

export type Connection = {
  connectionId: string; orgId: string; orgName: string; driverId: string; identityId: string; clientId: string; scopes: string[];
};
export type ConnectionCheck = ({ status: "ok" } & Connection) | { status: "invalid" | "rate_limited" };

/** 所属・世代・失効・会社の許可をDBで照合する。limit=null はトークン発行時で、回数を数えない。 */
export async function checkConnection(grantId: string, limit: number | null): Promise<ConnectionCheck> {
  const { data, error } = await supabase.rpc("mcp_use_connection", { p_grant_id: grantId, p_limit: limit });
  if (error) throw error;
  const result = data as ConnectionCheck | null;
  if (!result || !["ok", "invalid", "rate_limited"].includes(result.status)) throw new Error("Unexpected connection status");
  return result;
}

export async function isOrgEnabled(orgId: string): Promise<boolean> {
  const { data, error } = await supabase.from("mcp_org_settings").select("enabled").eq("org_id", orgId).maybeSingle();
  if (error) throw error;
  return data?.enabled === true;
}
