// 本番の許可画面をそのまま使う。APIと連携先への移動だけを隔離する。
import { useState } from "react";
import { McpConnect } from "@/app/mcp-connect/McpConnect";
import { ScenarioBar } from "./kernel/AdminLayout";
export default function McpConnectPreview() {
  const [moved, setMoved] = useState("");
  return <><div className="p-3"><ScenarioBar /></div>
    {moved ? <p role="status" className="p-6 text-center text-sm">{moved === "approved" ? "連携先アプリへ戻りました（許可）" : "連携先アプリへ戻りました（許可しない）"}</p>
      : <McpConnect uid="preview-interaction-0001" navigate={setMoved} />}</>;
}
