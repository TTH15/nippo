"use client";

import { useEffect, useState } from "react";
import { CheckboxField } from "@/lib/components/CheckboxField";
import { reauthHeaders, useRecentAuthAction } from "@/lib/components/RecentAuth";
import { Skeleton } from "@/lib/components/Skeleton";
import { Button } from "@/lib/ui/button";
import { apiFetch } from "@/lib/api";
import { isInteractionId, rememberConnect, takeConnectPath } from "@/lib/mcp/connectReturn";
import { toggleScope } from "@/lib/mcp/scopes";
import type { McpApprovalView } from "@/lib/mcp/types";

/** 連携先アプリへ渡す範囲を、本人が確認して許可する画面。 */
export function McpConnect({ uid, navigate = url => window.location.assign(url) }: { uid: string; navigate?: (url: string) => void }) {
  const [view, setView] = useState<McpApprovalView | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const recentAuth = useRecentAuthAction();
  const base = `/api/oauth/interaction/${uid}`;

  useEffect(() => {
    if (!isInteractionId(uid)) { setError("接続を確認できません。連携元のアプリから、もう一度接続してください"); return; }
    let active = true;
    // 運営ログインへ移った場合だけ使う。読み込めたら控えを消す。
    rememberConnect(uid);
    apiFetch<McpApprovalView>(`/api/oauth/interaction/${uid}/details`).then(result => {
      takeConnectPath();
      if (!active) return;
      setView(result);
      setChosen(result.scopes.filter(scope => scope.available).map(scope => scope.scope));
    }, cause => { if (active) setError(cause instanceof Error ? cause.message : "接続を確認できませんでした"); });
    return () => { active = false; };
  }, [uid]);

  async function decide(action: "approve" | "deny", grant?: string) {
    setBusy(true); setError("");
    try {
      const { location } = await apiFetch<{ location: string }>(`${base}/${action}`, {
        method: "POST", headers: reauthHeaders(grant), body: JSON.stringify(action === "approve" ? { scopes: chosen } : {}),
      });
      navigate(location);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "接続を完了できませんでした");
      setBusy(false);
    }
  }
  const locked = busy || recentAuth.checking || recentAuth.verifying;
  const changes = !!view?.scopes.some(scope => scope.write && chosen.includes(scope.scope));
  const usable = !!view?.enabled && view.scopes.some(scope => scope.available);

  return <main className="mx-auto min-h-screen w-full max-w-md space-y-5 px-4 py-10">
    <h1 className="text-xl font-bold text-slate-900">AIアプリとの連携</h1>
    {!view && !error && <Skeleton className="h-56 w-full" />}
    {view && <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5">
      <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-3 text-sm">
        <dt className="text-slate-500">アプリ</dt><dd className="min-w-0 break-words font-semibold text-slate-900">{view.clientName}<span className="block break-all text-xs font-normal text-slate-500">{view.clientHost}</span></dd>
        <dt className="text-slate-500">会社</dt><dd className="min-w-0 break-words font-semibold text-slate-900">{view.organizationName}</dd>
        <dt className="text-slate-500">期間</dt><dd className="text-slate-900">最長{view.days}日</dd>
      </dl>
      {!view.enabled && <p role="alert" className="text-sm text-red-700">この会社では外部連携が無効です。会社設定の管理者に確認してください。</p>}
      {view.enabled && <fieldset className="space-y-2" disabled={locked}>
        <legend className="mb-2 text-sm font-semibold text-slate-900">許可する範囲</legend>
        {view.scopes.map(scope => <CheckboxField key={scope.scope} variant="row" label={scope.label} description={scope.available ? undefined : "あなたの権限では許可できません"}
          checked={chosen.includes(scope.scope)} disabled={locked || !scope.available}
          onCheckedChange={next => setChosen(previous => toggleScope(previous, scope.scope, next))} />)}
        {!view.scopes.length && <p className="text-sm text-slate-600">許可できる範囲がありません。</p>}
        {usable && <p className="text-sm text-slate-600">ドライバーの氏名を含む情報が、このアプリに渡ります。{changes && "AIによる変更は、すぐに正式なシフトへ保存されます。"}</p>}
      </fieldset>}
      {recentAuth.verification}
      <div className="grid grid-cols-2 gap-3">
        <Button variant="outline" className="min-h-11" disabled={locked} onClick={() => void decide("deny")}>許可しない</Button>
        <Button className="min-h-11" disabled={locked || !usable || !chosen.length} onClick={() => void recentAuth.run(grant => decide("approve", grant))}>{busy ? "接続中…" : "許可する"}</Button>
      </div>
    </section>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </main>;
}
