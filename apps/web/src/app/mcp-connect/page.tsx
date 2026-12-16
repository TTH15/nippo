import { notFound } from "next/navigation";
import { isMcpEnabled } from "@/server/mcp/config";
import { McpConnect } from "./McpConnect";

// nonce付きCSPのため静的生成しない。
export const dynamic = "force-dynamic";
export const metadata = { title: "AIアプリとの連携", robots: { index: false }, referrer: "no-referrer" };

export default async function McpConnectPage({ searchParams }: { searchParams: Promise<{ uid?: string | string[] }> }) {
  if (!isMcpEnabled()) notFound();
  const { uid } = await searchParams;
  return <McpConnect uid={typeof uid === "string" ? uid : ""} />;
}
