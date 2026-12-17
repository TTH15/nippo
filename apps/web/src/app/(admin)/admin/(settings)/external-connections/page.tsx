"use client";

import { Fragment, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCopy } from "@fortawesome/free-solid-svg-icons";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { CheckboxField } from "@/lib/components/CheckboxField";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { reauthHeaders, useRecentAuthAction } from "@/lib/components/RecentAuth";
import { Skeleton } from "@/lib/components/Skeleton";
import { Button } from "@/lib/ui/button";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import type { McpConnectionRow, McpConnectionsView, McpRuleRow } from "@/lib/mcp/types";
import { ChangeList } from "./ChangeList";
import { dateLabel } from "./format";
import { RuleList, ruleText } from "./RuleList";

const PATH = "/api/admin/mcp/connections";
const RULES_PATH = "/api/admin/mcp/rules";

export default function ExternalConnectionsPage() {
  const { data, error, refresh } = useApi<McpConnectionsView>(PATH);
  const recentAuth = useRecentAuthAction();
  const [target, setTarget] = useState<McpConnectionRow | null>(null);
  const [rule, setRule] = useState<McpRuleRow | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const locked = busy || recentAuth.checking || recentAuth.verifying;

  async function perform(action: () => Promise<unknown>, done: string) {
    setBusy(true); setMessage(""); setFailure("");
    try { await action(); await refresh(); setMessage(done); }
    catch (cause) { setFailure(cause instanceof Error ? cause.message : "変更できませんでした。もう一度お試しください"); void refresh(); }
    finally { setBusy(false); }
  }
  const save = (enabled: boolean, grant?: string) => apiFetch(PATH, { method: "PUT", headers: reauthHeaders(grant), body: JSON.stringify({ enabled }) });

  async function copy(url: string) {
    setFailure("");
    try { await navigator.clipboard.writeText(url); setMessage("接続先をコピーしました"); }
    catch { setFailure("コピーできませんでした。接続先を選択してコピーしてください"); }
  }

  return <AdminLayout><main className="min-w-0 space-y-4">
    <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-1">
      <h1 className="text-xl font-bold text-slate-900">外部連携</h1>
      <p role="status" className="text-sm text-slate-600">{message}</p>
    </div>
    {failure && <p role="alert" className="text-sm text-red-700">{failure}</p>}
    {error && !data && <div role="alert" className="text-sm">外部連携を読み込めませんでした。 <Button variant="outline" onClick={() => void refresh()}>再読み込み</Button></div>}
    {!data && !error && <Skeleton className="h-48 w-full" />}
    {data && !data.available && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">準備中です。</p>}
    {data?.available && <>
      <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">AIアプリとの連携</h2>
        {data.canManage ? <CheckboxField className="w-fit" label={data.enabled ? "有効" : "無効"} aria-label="AIアプリとの連携を有効にする" checked={data.enabled} disabled={locked}
          onCheckedChange={next => next ? void recentAuth.run(grant => perform(() => save(true, grant), "連携を有効にしました")) : setConfirmStop(true)} />
          : <p className="text-sm text-slate-600">{data.enabled ? "有効" : "無効"}</p>}
        {recentAuth.verification}
        {data.enabled && <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">接続先</span>
          <code className="min-w-0 select-all break-all rounded bg-slate-100 px-2 py-1 text-sm text-slate-800">{data.url}</code>
          <Button variant="outline" onClick={() => void copy(data.url)}><FontAwesomeIcon icon={faCopy} aria-hidden="true" />コピー</Button>
        </div>}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">接続中</h2>
        {!data.connections.length && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">接続はありません。</p>}
        {data.connections.length > 0 && <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {data.connections.map(row => <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
            <div className="min-w-0 flex-1 basis-56">
              <p className="break-words text-sm font-semibold text-slate-900">{row.clientName}</p>
              <p className="break-words text-sm text-slate-600">{row.memberName}</p>
            </div>
            <dl className="grid min-w-0 basis-56 grid-cols-[2.5rem_1fr] gap-x-2 gap-y-1 text-xs">
              {([["見る", false], ["変更", true]] as const).map(([label, write]) => { const items = row.scopes.filter(scope => scope.write === write); return items.length > 0 && <Fragment key={label}>
                <dt className="text-slate-500">{label}</dt><dd className="font-semibold text-slate-800">{items.map(scope => scope.label).join("・")}</dd>
              </Fragment>; })}
            </dl>
            <p className="text-xs text-slate-500">最終利用 {dateLabel(row.lastUsedAt)}<br />期限 {dateLabel(row.expiresAt)}</p>
            <Button variant="outline" className="ml-auto" disabled={locked} aria-label={`${row.memberName}の${row.clientName}を解除`} onClick={() => setTarget(row)}>解除</Button>
          </li>)}
        </ul>}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">会社のルール</h2>
        {!data.rules.length && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">ルールはありません。AIとの会話から追加できます。</p>}
        {data.rules.length > 0 && <RuleList rules={data.rules} canManage={data.canManageRules} locked={locked} onDelete={setRule} />}
      </section>
      {data.changes.length > 0 && <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">AIによる変更</h2>
        <ChangeList changes={data.changes} />
      </section>}
    </>}
    <ConfirmDialog open={!!target} title="連携を解除" message={target ? `${target.clientName}（${target.memberName}）からハコ虎を使えなくなります。` : ""} confirmLabel="解除する"
      onClose={() => setTarget(null)} onConfirm={() => {
        const row = target; setTarget(null);
        if (row) void perform(() => apiFetch(`${PATH}?id=${row.id}`, { method: "DELETE" }), `${row.clientName}の連携を解除しました`);
      }} />
    <ConfirmDialog open={!!rule} title="ルールを削除" message={rule ? `「${ruleText(rule)}」を削除します。全員のAIがこのルールを使わなくなります。` : ""} confirmLabel="削除する"
      onClose={() => setRule(null)} onConfirm={() => {
        const row = rule; setRule(null);
        if (row) void perform(() => apiFetch(`${RULES_PATH}?id=${row.id}&version=${row.version}`, { method: "DELETE" }), "ルールを削除しました");
      }} />
    <ConfirmDialog open={confirmStop} title="連携を停止" message="会社の全員がAIアプリからハコ虎を使えなくなります。再開後は、各自で接続し直す必要があります。" confirmLabel="停止する"
      onClose={() => setConfirmStop(false)} onConfirm={() => { setConfirmStop(false); void perform(() => save(false), "連携を停止しました"); }} />
  </main></AdminLayout>;
}
