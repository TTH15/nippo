"use client";

import { useCallback, useEffect, useMemo, useState, useId, useRef } from "react";
import type { ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faXmark } from "@fortawesome/free-solid-svg-icons";
import { SortableList } from "@/lib/components/SortableList";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { CheckboxField } from "@/lib/components/CheckboxField";
import { BLOCK_LABEL, blockTitle, driverChoices, rankingName, type DriverCandidate } from "@/lib/submitScreenBuilder";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { Skeleton } from "@/lib/components/Skeleton";
import { ErrorDialog } from "@/lib/components/ErrorDialog";
import { PostSubmitView } from "@/lib/components/PostSubmitView";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { hasCapability } from "@/lib/capabilities";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { DatePicker } from "@/lib/components/DatePicker";
import type { SubmitBlock, ResolvedBlock, BlockType, MetricField } from "@/lib/submitScreenBlocks";

// 注意バナーの期間（"YYYY-MM-DD" 文字列）と DatePicker（Date）の相互変換。
const ymdToDate = (s: string | null | undefined): Date | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const dateToYmd = (d: Date | undefined): string | null => {
  if (!d) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

type FieldRow = { id: string; field_key: string; label: string; group_label: string | null };
type UnitRow = { id: string; name: string; code: string | null; fields: FieldRow[] };
type CarrierRow = { id: string; name: string; units: UnitRow[] };
type DriverRow = DriverCandidate;
type EventRow = { id: string; name: string; status: string; starts_on: string | null; ends_on: string | null };
type FormNotice = {
  enabled: boolean;
  message: string;
  startDate: string | null;
  endDate: string | null;
};

type Config = {
  thanksTitle: string;
  thanksMessage: string;
  rankingSource: string;
  linkedEventId: string | null;
  metricLabel: string;
  metricFields: MetricField[];
  targetDriverIds: string[];
  teamRankingVisibleToDrivers: boolean;
  blocks: SubmitBlock[] | null;
  formNotice: FormNotice;
};

const fkid = (unitId: string, fieldKey: string) => `${unitId}|${fieldKey}`;
const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `b${Math.floor(performance.now())}`;

// blocks 未設定なら従来フラット設定から既定ブロックを導出（サーバと同じ方針）。
function defaultBlocks(c: Config): SubmitBlock[] {
  const blocks: SubmitBlock[] = [
    { id: "greeting", type: "greeting", enabled: true, title: c.thanksTitle, message: c.thanksMessage },
    { id: "today_reward", type: "today_reward", enabled: true },
  ];
  const wantsEvent = c.rankingSource === "auto" || c.rankingSource === "event";
  const wantsPersonal = c.rankingSource === "auto" || c.rankingSource === "individual";
  if (wantsEvent)
    blocks.push({
      id: "event_points",
      type: "event_points",
      enabled: true,
      source: c.rankingSource === "event" ? "event" : "auto",
      eventId: c.linkedEventId,
      showRanking: c.teamRankingVisibleToDrivers,
    });
  if (wantsPersonal)
    blocks.push({
      id: "personal_ranking",
      type: "personal_ranking",
      enabled: true,
      label: c.metricLabel,
      metricFields: c.metricFields,
      carrierIds: [],
      targetDriverIds: c.targetDriverIds,
    });
  return blocks;
}

function makeBlock(type: BlockType): SubmitBlock {
  const id = newId();
  switch (type) {
    case "greeting":
      return { id, type, enabled: true, title: "お疲れさまでした", message: "" };
    case "today_reward":
      return { id, type, enabled: true };
    case "event_points":
      return { id, type, enabled: true, source: "auto", eventId: null, showRanking: false };
    case "personal_count":
      return { id, type, enabled: true, label: "今月の個数", metricFields: [], carrierIds: [], targetDriverIds: [] };
    case "personal_ranking":
      return { id, type, enabled: true, label: "個人ランキング", metricFields: [], carrierIds: [], targetDriverIds: [] };
  }
}

// 設定ブロック → サンプルデータでプレビュー描画用に解決。
// 名前は設定候補、数値は見本。実際のランキング集計は本人向けAPIが行う。
function previewResolve(blocks: SubmitBlock[], drivers: DriverRow[]): ResolvedBlock[] {
  const names = drivers.map(d => d.name);
  const n1 = names[0] || "見本ドライバー";
  const out: ResolvedBlock[] = [];
  for (const b of blocks) {
    if (!b.enabled) continue;
    if (b.type === "greeting") out.push({ id: b.id, type: "greeting", title: b.title, message: b.message });
    else if (b.type === "today_reward") out.push({ id: b.id, type: "today_reward", todayReward: 18500 });
    else if (b.type === "event_points")
      out.push({
        id: b.id,
        type: "event_points",
        eventName: "（イベント例）",
        myTeamId: "t1",
        myTeam: { id: "t1", name: "自チーム", color: "#3b82f6", total: 2090 },
        todayPoints: 120,
        showRanking: b.showRanking,
        rankingVisible: b.showRanking,
        teams: b.showRanking
          ? [
              { rank: 1, teamId: "t2", name: "Bチーム", color: "#ef4444", total: 2210 },
              { rank: 2, teamId: "t1", name: "自チーム", color: "#3b82f6", total: 2090 },
            ]
          : [],
        individuals: b.showRanking ? [{ rank: 1, name: n1, total: 540, isMe: true }] : [],
      });
    else if (b.type === "personal_count")
      out.push({ id: b.id, type: "personal_count", label: b.label || "今月の個数", value: 1510 });
    else if (b.type === "personal_ranking") {
      const targets = drivers.filter(d => !b.targetDriverIds.length || b.targetDriverIds.includes(d.id));
      const ranking = targets.slice(0, 3).map((d, i) => ({ rank: i + 1, name: rankingName(d, drivers), value: [1820, 1510, 1390][i], isMe: false }));
      out.push({
        id: b.id,
        type: "personal_ranking",
        label: b.label || "個人ランキング",
        configured: b.metricFields.length > 0,
        ranking,
        myRank: ranking.find(d => d.isMe) ?? null,
        total: targets.length,
      });
    }
  }
  return out;
}

export default function SubmitScreenBuilderPage() {
  const [canWrite, setCanWrite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const editRevision = useRef(0);
  const markEdited = () => { editRevision.current += 1; setDirty(true); };
  const [draggingId, setDraggingId] = useState<string | null>(null);
  useEffect(() => {
    const end = () => setDraggingId(null);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => { window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end); };
  }, []);
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
  const [carriers, setCarriers] = useState<CarrierRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [baseConfig, setBaseConfig] = useState<Config | null>(null);
  const [blocks, setBlocks] = useState<SubmitBlock[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  // SWR でキャッシュし、遷移をまたいで保持する（再訪時の点滅をなくす）。
  const {
    data: screenData,
    error: screenError,
    isInitialLoading,
    mutate: mutateScreen,
  } = useApi<{ config: Config; drivers: DriverRow[]; carriers: CarrierRow[]; events: EventRow[] }>(
    "/api/admin/submit-screen",
    // blocks を編集中（作業状態）に取得結果で上書きしないよう、フォーカス再検証は無効化。
    { revalidateOnFocus: false },
  );
  const loading = isInitialLoading;

  useEffect(() => {
    if (!screenData || dirty || saving) return;
    setBaseConfig(screenData.config);
    setDirty(false);
    setDrivers(screenData.drivers ?? []);
    setCarriers(screenData.carriers ?? []);
    setEvents(screenData.events ?? []);
    setBlocks(
      screenData.config.blocks !== null
        ? screenData.config.blocks
        : defaultBlocks(screenData.config),
    );
  }, [screenData, dirty, saving]);

  // 書き込み後の再取得（旧 load の代替）。
  const load = useCallback(() => mutateScreen(), [mutateScreen]);

  useEffect(() => {
    setCanWrite(hasCapability("can_manage_submit_screen"));
  }, []);

  const preview = useMemo(
    () => previewResolve(blocks, driverChoices(drivers)),
    [blocks, drivers],
  );

  const reorder = (next: SubmitBlock[]) => { setBlocks(next); markEdited(); };
  const update = (id: string, patch: Partial<SubmitBlock>) => {
    markEdited();
    setBlocks(bs => bs.map(b => b.id === id ? ({ ...b, ...patch } as SubmitBlock) : b));
  };
  const remove = (id: string) => { markEdited(); setBlocks(bs => bs.filter(b => b.id !== id)); };
  const add = (type: BlockType) => {
    const b = makeBlock(type);
    markEdited(); setBlocks(bs => [...bs, b]); setExpandedId(b.id);
  };
  const movingIndex = blocks.findIndex(b => b.id === draggingId);
  const movingBlock = blocks[movingIndex];

  const notice = baseConfig?.formNotice ?? null;
  const updateNotice = (patch: Partial<FormNotice>) => {
    markEdited(); setBaseConfig(c => c ? { ...c, formNotice: { ...c.formNotice, ...patch } } : c);
  };

  const save = async () => {
    if (!baseConfig || !canWrite) return;
    const revision = editRevision.current;
    const submitted = { ...baseConfig, blocks };
    setSaving(true);
    try {
      const saved = await apiFetch<{ config: Config }>("/api/admin/submit-screen", {
        method: "PUT",
        body: JSON.stringify(submitted),
      });
      // 保存応答をキャッシュへ反映してから未保存状態を解除する。
      // 通信中の追加編集は、保存前のデータや応答で巻き戻さない。
      await mutateScreen(current => current ? { ...current, config: saved.config } : current, { revalidate: false });
      if (editRevision.current === revision) setDirty(false);
    } catch (e) {
      setError({ title: "保存に失敗しました", message: e instanceof Error ? e.message : "もう一度お試しください。" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">送信後画面の設定</h1>
            <p role="status" className="mt-1 text-xs text-slate-500">{dirty ? "未保存" : "保存済み"}</p>
          </div>
          {canWrite && (
            <button
              type="button"
              onClick={save}
              disabled={saving || loading || !!screenError || !baseConfig || !dirty}
              className="shrink-0 px-5 py-2 bg-slate-800 text-white text-sm font-medium rounded-lg hover:bg-slate-900 disabled:opacity-50"
            >
              {saving ? "保存中..." : "保存"}
            </button>
          )}
        </div>

        {!loading && !screenError && notice && (
          <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">送信フォームの注意バナー</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  ドライバーの日報入力画面の上部に、指定期間だけ注意メッセージを表示します。
                </p>
              </div>
              <CheckboxField label="表示する" checked={notice.enabled} disabled={!canWrite}
                onCheckedChange={enabled => updateNotice({ enabled })} className="shrink-0" />
            </div>

            <SmoothCollapse open={notice.enabled}><div className="mt-3 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">メッセージ</label>
                <textarea
                  value={notice.message}
                  disabled={!canWrite || !notice.enabled}
                  onChange={(e) => updateNotice({ message: e.target.value })}
                  rows={2}
                  maxLength={500}
                  placeholder="例: 本日は降雪のため、安全運転を徹底してください。"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:bg-slate-50"
                />
              </div>
              <div className="flex flex-wrap gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">開始日（任意）</label>
                  <div className="flex items-center gap-1.5">
                    <DatePicker
                      value={ymdToDate(notice.startDate)}
                      disabled={!canWrite || !notice.enabled}
                      onChange={(d) => updateNotice({ startDate: dateToYmd(d) })}
                      placeholder="下限なし"
                      className="w-44"
                    />
                    {canWrite && notice.enabled && notice.startDate && (
                      <button
                        type="button"
                        onClick={() => updateNotice({ startDate: null })}
                        className="px-1.5 py-1 text-xs text-slate-400 hover:text-slate-600"
                      >
                        クリア
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">終了日（任意）</label>
                  <div className="flex items-center gap-1.5">
                    <DatePicker
                      value={ymdToDate(notice.endDate)}
                      disabled={!canWrite || !notice.enabled}
                      onChange={(d) => updateNotice({ endDate: dateToYmd(d) })}
                      placeholder="上限なし"
                      className="w-44"
                    />
                    {canWrite && notice.enabled && notice.endDate && (
                      <button
                        type="button"
                        onClick={() => updateNotice({ endDate: null })}
                        className="px-1.5 py-1 text-xs text-slate-400 hover:text-slate-600"
                      >
                        クリア
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-slate-400">
                日付を空にすると、その側は無期限になります（両方空＝表示中はずっと表示）。終了日は当日を含みます。
              </p>
            </div></SmoothCollapse>
          </div>
        )}

        {screenError ? <div role="alert" className="rounded-xl border border-red-200 bg-white p-4 text-sm text-red-700">
          設定を読み込めませんでした。
          <button type="button" onClick={() => void load()} className="ml-2 min-h-11 font-semibold underline">再読み込み</button>
        </div> : loading ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-80 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2 items-start">
            {/* 左: ブロック一覧 */}
            <div className="space-y-2">
              {movingBlock && <div role="status" className="sticky top-2 z-30 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-slate-800">
                {blockTitle(movingBlock)} → {movingIndex + 1}番目{movingIndex > 0 ? `（${blockTitle(blocks[movingIndex - 1])}の後）` : "（先頭）"}
              </div>}
              {(() => {
                const row = (b: SubmitBlock, handle?: ReactNode) => <BlockRow key={b.id} block={b}
                  index={blocks.findIndex(item => item.id === b.id)} expanded={expandedId === b.id} canWrite={canWrite}
                  carriers={carriers} drivers={drivers} events={events} handle={handle}
                  onToggleExpand={() => setExpandedId(x => x === b.id ? null : b.id)}
                  onUpdate={patch => update(b.id, patch)} onRemove={() => remove(b.id)}
                  onHandleStart={() => setDraggingId(b.id)} onHandleKey={key => {
                    if (key === "Escape" || key === "Tab") setDraggingId(null);
                    else if (key === " " || key === "Enter") setDraggingId(current => current === b.id ? null : b.id);
                  }} />;
                return canWrite ? <SortableList items={blocks} onReorder={reorder} getLabel={blockTitle} label="送信後画面の表示順"
                  className="space-y-3" itemClassName={b => `${expandedId === b.id ? "border-slate-300" : ""} ${movingIndex >= 0 && blocks[movingIndex + 1]?.id === b.id ? "before:absolute before:-top-2 before:inset-x-0 before:h-0.5 before:bg-amber-500" : ""}`}>
                  {(b, handle) => row(b, handle)}
                </SortableList> : <div className="space-y-3">{blocks.map(b => <div key={b.id} className="rounded-xl border border-slate-200 bg-white">{row(b)}</div>)}</div>;
              })()}

              {canWrite && (
                <div className="rounded-lg border border-dashed border-slate-300 p-3">
                  <div className="text-[11px] font-medium text-slate-500 mb-2">ブロックを追加</div>
                  <div className="flex flex-wrap gap-2">
                    {(Object.keys(BLOCK_LABEL) as BlockType[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => add(t)}
                        className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                      >
                        ＋ {BLOCK_LABEL[t]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 右: ライブプレビュー */}
            <div className="lg:sticky lg:top-4">
              <div className="text-[11px] font-medium text-slate-500 mb-1.5">プレビュー（サンプルデータ）</div>
              <div className="rounded-2xl border border-slate-200 bg-slate-100 overflow-hidden lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
                {preview.length > 0 ? (
                  <PostSubmitView data={{ blocks: preview }} onClose={() => {}} />
                ) : (
                  <p className="p-10 text-center text-sm text-slate-400">表示するブロックがありません</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <ErrorDialog open={!!error} title={error?.title} message={error?.message ?? ""} onClose={() => setError(null)} />
    </AdminLayout>
  );
}

function BlockRow({ block, index, expanded, canWrite, carriers, drivers, events, handle, onToggleExpand, onUpdate, onRemove, onHandleStart, onHandleKey }: {
  block: SubmitBlock; index: number; expanded: boolean; canWrite: boolean; carriers: CarrierRow[]; drivers: DriverRow[]; events: EventRow[];
  handle?: ReactNode; onToggleExpand(): void; onUpdate(patch: Partial<SubmitBlock>): void; onRemove(): void;
  onHandleStart(): void; onHandleKey(key: string): void;
}) {
  const hasConfig = block.type !== "today_reward";
  const configId = useId();
  const title = blockTitle(block);
  return <div data-block-id={block.id}>
    <div data-block-header className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-x-1 gap-y-1 p-2 sm:grid-cols-[44px_minmax(0,1fr)_44px_64px_36px]">
      <span className="flex size-11 items-center justify-center" onPointerDownCapture={handle ? onHandleStart : undefined} onKeyDownCapture={handle ? event => onHandleKey(event.key) : undefined}>{handle}</span>
      <div className="flex min-h-11 min-w-0 flex-col justify-center px-1">
        <h2 className={`text-balance break-words text-sm font-semibold ${block.enabled ? "text-slate-900" : "text-slate-500"}`}>{index + 1}. {title}</h2>
        {title !== BLOCK_LABEL[block.type] && <p className="mt-0.5 text-[11px] text-slate-500">{BLOCK_LABEL[block.type]}</p>}
      </div>
      <div data-block-actions className="col-start-2 flex items-center justify-end gap-1 sm:contents">
        <button type="button" role="switch" aria-label={`${title}を表示`} aria-checked={block.enabled} disabled={!canWrite}
          onClick={() => onUpdate({ enabled: !block.enabled })} className="flex size-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 disabled:cursor-default">
          <span className={`inline-flex h-5 w-9 items-center rounded-full ${block.enabled ? "bg-slate-800" : "bg-slate-300"}`}>
            <span className={`size-4 rounded-full bg-white transition-transform ${block.enabled ? "translate-x-[18px]" : "translate-x-0.5"}`} />
          </span>
        </button>
        <div className="h-11 w-16 shrink-0">
          {hasConfig && <button type="button" onClick={onToggleExpand} aria-label={`${title}の設定`} aria-expanded={expanded} aria-controls={configId}
            className={`flex h-11 w-16 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${expanded ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            設定<FontAwesomeIcon icon={faChevronDown} className={`size-2.5 transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}/>
          </button>}
        </div>
        <div className="h-11 w-9 shrink-0">
          {canWrite && <button type="button" onClick={onRemove} aria-label={`${title}を削除`} className="flex h-11 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"><FontAwesomeIcon icon={faXmark}/></button>}
        </div>
      </div>
    </div>
    <SmoothCollapse id={configId} open={expanded && hasConfig}>
      <div className="border-t border-slate-200 px-4 py-5"><BlockConfig block={block} carriers={carriers} drivers={drivers} events={events} canWrite={canWrite} onUpdate={onUpdate}/></div>
    </SmoothCollapse>
  </div>;
}

const configInput = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-400 disabled:bg-slate-50";
const configLabel = "mb-2 block text-xs font-semibold text-slate-700";

function BlockConfig({ block, carriers, drivers, events, canWrite, onUpdate }: {
  block: SubmitBlock; carriers: CarrierRow[]; drivers: DriverRow[]; events: EventRow[]; canWrite: boolean;
  onUpdate: (patch: Partial<SubmitBlock>) => void;
}) {
  const fieldId = useId();
  if (block.type === "greeting") {
    return <div className="space-y-5">
      <div>
        <label htmlFor={`${fieldId}-title`} className={configLabel}>見出し</label>
        <input id={`${fieldId}-title`} value={block.title} onChange={e => onUpdate({ title: e.target.value })} disabled={!canWrite}
          placeholder="お疲れさまでした！" className={configInput}/>
      </div>
      <div>
        <label htmlFor={`${fieldId}-message`} className={configLabel}>メッセージ <span className="font-normal text-slate-500">（任意）</span></label>
        <textarea id={`${fieldId}-message`} value={block.message} onChange={e => onUpdate({ message: e.target.value })} disabled={!canWrite} rows={3} className={`${configInput} resize-y`}/>
      </div>
    </div>;
  }
  if (block.type === "event_points") {
    return <div className="space-y-5">
      <div>
        <h3 className={configLabel}>表示するイベント</h3>
        <div className="grid grid-cols-2 gap-2">
          {(["auto", "event"] as const).map(source => <button key={source} type="button" disabled={!canWrite}
            onClick={() => onUpdate({ source })} aria-pressed={block.source === source}
            className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-medium ${block.source === source ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            {source === "auto" ? "開催中を自動" : "イベント指定"}
          </button>)}
        </div>
        <SmoothCollapse open={block.source === "event"}>
          <div className="pt-3"><CustomSelect value={block.eventId ?? ""} onChange={v => onUpdate({ eventId: v || null })}
            disabled={!canWrite} clearable={false} placeholder="イベントを選択"
            options={events.map(ev => ({ value: ev.id, label: `${ev.name}（${ev.status === "active" ? "開催中" : ev.status === "closed" ? "終了" : "下書き"}）` }))}/></div>
        </SmoothCollapse>
      </div>
      <div className="border-t border-slate-200 pt-4"><CheckboxField label="チーム順位表も表示" checked={block.showRanking} disabled={!canWrite} onCheckedChange={showRanking => onUpdate({ showRanking })}/></div>
    </div>;
  }
  if (block.type === "personal_count" || block.type === "personal_ranking") {
    const toggleField = (unitId: string, fieldKey: string) => {
      const exists = block.metricFields.some(f => f.unitId === unitId && f.fieldKey === fieldKey);
      onUpdate({ metricFields: exists ? block.metricFields.filter(f => !(f.unitId === unitId && f.fieldKey === fieldKey)) : [...block.metricFields, { unitId, fieldKey }] });
    };
    return <div className="space-y-6">
      <div>
        <label htmlFor={`${fieldId}-label`} className={configLabel}>表示名</label>
        <input id={`${fieldId}-label`} value={block.label} onChange={e => onUpdate({ label: e.target.value })} disabled={!canWrite}
          placeholder="例：宅急便" className={configInput}/>
      </div>
      <section aria-label="集計の設定" className="border-t border-slate-200 pt-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">集計</h3><span className="text-xs text-slate-500">今月の合計</span>
        </div>
        <fieldset className="mb-5 min-w-0">
          <legend className={configLabel}>対象キャリア <span className="font-normal text-slate-500">（未選択はすべて）</span></legend>
          <div className="flex flex-wrap gap-x-2 gap-y-1">
            {carriers.map(c => <CheckboxField key={c.id} label={c.name} checked={block.carrierIds.includes(c.id)} disabled={!canWrite}
              onCheckedChange={() => onUpdate({ carrierIds: block.carrierIds.includes(c.id) ? block.carrierIds.filter(id => id !== c.id) : [...block.carrierIds, c.id] })}/>)}
          </div>
        </fieldset>
        <h4 className={configLabel}>報告項目</h4>
        <div className="divide-y divide-slate-200">
          {carriers.map(c => <fieldset key={c.id} className="min-w-0 py-3 first:pt-0 last:pb-0">
            <legend className="float-left mb-2 w-full text-xs font-semibold text-slate-700">{c.name}</legend>
            <div className="clear-both space-y-2">
              {c.units.map(u => <div key={u.id} className="grid grid-cols-1 items-start gap-x-3 sm:grid-cols-[88px_minmax(0,1fr)]">
                <span className="pt-3 text-xs text-slate-500">{u.name || u.code}</span>
                <div className="flex flex-wrap gap-x-1">
                  {u.fields.map(f => <CheckboxField key={f.id} label={`${f.group_label ? `${f.group_label} ` : ""}${f.label}`}
                    checked={block.metricFields.some(x => fkid(x.unitId, x.fieldKey) === fkid(u.id, f.field_key))} disabled={!canWrite}
                    onCheckedChange={() => toggleField(u.id, f.field_key)}/>)}
                </div>
              </div>)}
            </div>
          </fieldset>)}
        </div>
        {!carriers.length && <p className="text-sm text-slate-500">報告項目がありません</p>}
      </section>
      {block.type === "personal_ranking" && <DriverPicker drivers={drivers} selected={block.targetDriverIds} disabled={!canWrite}
        onToggle={id => onUpdate({ targetDriverIds: block.targetDriverIds.includes(id) ? block.targetDriverIds.filter(x => x !== id) : [...block.targetDriverIds, id] })}
        onAll={() => onUpdate({ targetDriverIds: [] })}/>}
    </div>;
  }
  return null;
}

function DriverPicker({ drivers, selected, disabled, onToggle, onAll }: {
  drivers: DriverRow[]; selected: string[]; disabled: boolean; onToggle(id: string): void; onAll(): void;
}) {
  const [search, setSearch] = useState("");
  const [showEnded, setShowEnded] = useState(false);
  const [editing, setEditing] = useState(false);
  const pickerId = useId();
  const options = driverChoices(drivers);
  const selectedOptions = options.filter(d => selected.includes(d.id));
  const visible = options.filter(d => (showEnded || d.status !== "inactive" || selected.includes(d.id)) && `${d.label} ${d.detail}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section aria-label="対象ドライバー" className="border-t border-slate-200 pt-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-slate-900">対象ドライバー <span className="ml-1 text-xs font-normal text-slate-500">{selected.length ? `${selected.length}人` : "全員"}</span></h3>
      <button type="button" onClick={() => setEditing(value => !value)} aria-label="対象ドライバーを変更" aria-expanded={editing} aria-controls={pickerId}
        className={`flex h-11 w-16 shrink-0 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium ${editing ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
        変更<FontAwesomeIcon icon={faChevronDown} className={`size-2.5 transition-transform motion-reduce:transition-none ${editing ? "rotate-180" : ""}`}/>
      </button>
    </div>
    {!editing && selected.length > 0 && <p className="mt-2 text-xs leading-6 text-slate-600">
      {selectedOptions.slice(0, 3).map(d => `${d.label}（${d.detail}）`).join("、")}{selected.length > 3 ? ` ほか${selected.length - 3}人` : ""}
    </p>}
    <SmoothCollapse id={pickerId} open={editing}>
      <div className="space-y-3 pt-3">
        <input type="search" aria-label="対象ドライバーを検索" placeholder="氏名・表示名・No.で検索" value={search} onChange={event => setSearch(event.target.value)} className={configInput}/>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CheckboxField label="稼働終了も表示" checked={showEnded} onCheckedChange={setShowEnded}/>
          <button type="button" onClick={onAll} disabled={disabled} aria-pressed={!selected.length} className="min-h-11 px-2 text-xs font-medium text-slate-700 underline underline-offset-4">全員を対象</button>
        </div>
        <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          <div className="divide-y divide-slate-100">
            {visible.map(d => <CheckboxField key={d.id} label={d.label} description={d.detail} className="px-1 py-0.5" checked={selected.includes(d.id)} disabled={disabled} onCheckedChange={() => onToggle(d.id)}/>)}
          </div>
          {!visible.length && <p className="p-4 text-sm text-slate-500">該当するドライバーはいません</p>}
        </div>
      </div>
    </SmoothCollapse>
  </section>;
}
