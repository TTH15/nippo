"use client";

import { CourseRequestCards, type CourseRequestDay } from "./CourseRequests";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { DateRangePicker, type DateRangeValue } from "@/lib/components/DateRangePicker";
import { Skeleton } from "@/lib/components/Skeleton";
import { apiFetch } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { getDisplayName } from "@/lib/displayName";
import type { ReportContentUnit } from "@/lib/reportContent";
import { hasCapability } from "@/lib/capabilities";
import { getStoredDriver } from "@/lib/api";
import type { ReportVehicleNumber as NumberEvidence } from "@/lib/reportVehicleNumber";
import { reportDateDefaultJST } from "@/lib/date";
import type { SelectOption } from "@/lib/components/CustomSelect";
import { OtherReportsContent } from "../misc-reports/others/OtherReportsContent";
import { PendingDriverCard, AllReportCard, DailyReportTable, DailyDriverRow } from "./ReportCards";
import { groupDailyEntries, dailyReportStatus, missingReportAssignments, approvedOrderGroups } from "@/lib/dailyReportGrouping";
import type { ShiftReportAssignment } from "@/lib/shiftReportComparison";
import type { EditEntryValue } from "./EditReportModal";
import { dailyAttachmentKey, type DailyAttachmentSummary } from "@/lib/dailyAttachments";
import { format, parseISO } from "date-fns";
import { ja } from "date-fns/locale";

const DailyAttachmentModal = dynamic(() => import("./DailyAttachments").then(module => module.DailyAttachmentModal), {
  ssr: false,
  loading: () => null,
});

const EditReportModal = dynamic(() => import("./EditReportModal"), {
  ssr: false,
  loading: () => null,
});

const ProxyReportModal = dynamic(() => import("./ProxyReportModal"), {
  ssr: false,
  loading: () => null,
});

type ReportData = {
  id?: string;
  report_date: string;
  takuhaibin_completed: number;
  takuhaibin_returned: number;
  nekopos_completed: number;
  nekopos_returned: number;
  submitted_at: string;
  carrier?: "YAMATO" | "AMAZON";
  carrier_name?: string | null;
  course_id?: string | null;
  course_name?: string | null;
  cycle_no?: number;
  cycle_label?: string | null;
  content?: ReportContentUnit[];
  approved_at?: string | null;
  rejected_at?: string | null;
  rejection_reason?: "shift_changed" | null;
  vehicle_id?: string | null;
  meter_value?: number | null;
  vehicle_plate?: VehiclePlatePayload | null;
  vehicle_number_evidence?: NumberEvidence | null;
  vehicle_number_unavailable?: boolean;
  amazon_am_mochidashi?: number;
  amazon_am_completed?: number;
  amazon_pm_mochidashi?: number;
  amazon_pm_completed?: number;
  amazon_4_mochidashi?: number;
  amazon_4_completed?: number;
};

type Entry = {
  driver: { id: string; name: string; display_name?: string | null };
  report: ReportData;
};

type Group = {
  assignmentsByDriver?: Record<string, ShiftReportAssignment[]>;
  date: string;
  entries: Entry[];
};

type Tab = "pending" | "all";

type VehiclePlatePayload = {
  id: string;
  number_prefix?: string | null;
  number_class?: string | null;
  number_hiragana?: string | null;
  number_numeric?: string | null;
  manufacturer?: string | null;
  brand?: string | null;
};

type DaySummaryReport = {
  id: string;
  driver_id: string;
  report_date: string;
  course_id?: string | null;
  course_name?: string | null;
  cycle_no?: number;
  cycle_label?: string | null;
  content?: ReportContentUnit[];
  takuhaibin_completed: number;
  takuhaibin_returned: number;
  nekopos_completed: number;
  nekopos_returned: number;
  submitted_at: string;
  carrier: string | null;
  carrier_id?: string | null;
  carrier_name?: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  vehicle_id: string | null;
  meter_value: number | null;
  vehicle_plate: VehiclePlatePayload | null;
  vehicle_number_evidence?: NumberEvidence | null;
  vehicle_number_unavailable?: boolean;
  amazon_am_mochidashi?: number;
  amazon_am_completed?: number;
  amazon_pm_mochidashi?: number;
  amazon_pm_completed?: number;
  amazon_4_mochidashi?: number;
  amazon_4_completed?: number;
};

type SummaryDriver = { id: string; name: string; display_name: string | null; status?: string | null };

// drivers は全日共通のためトップレベル（応答の drivers）へ移動（日数ぶんの複製を廃止・2026-08-14）
type DaySummary = {
  date: string;
  shiftDriverIds: string[];
  shiftCoursesByDriver?: Record<string, string[]>;
  shiftAssignmentsByDriver?: Record<string, ShiftReportAssignment[]>;
  reportsByDriver: Record<string, DaySummaryReport[]>;
};

export default function AdminDailyPage() {
  const [reportTab, setReportTab] = useState<"daily" | "other">("daily");
  const [tab, setTab] = useState<Tab>("pending");
  const [groups, setGroups] = useState<Group[]>([]);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [approveWarnings, setApproveWarnings] = useState<string[]>([]);
  const [editingEntry, setEditingEntry] = useState<{ entry: Entry; groupDate: string } | null>(null);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [savingEdit, setSavingEdit] = useState(false);
  const editBusy = useRef(false);
  const [editContentSaved, setEditContentSaved] = useState(false);
  const [editSaveError, setEditSaveError] = useState<string | null>(null);
  const [allDateRange, setAllDateRange] = useState<DateRangeValue | undefined>(undefined);
  const [allSort, setAllSort] = useState<"date" | "approved">("date");
  const [daySummaries, setDaySummaries] = useState<DaySummary[]>([]);
  const [summaryDrivers, setSummaryDrivers] = useState<SummaryDriver[]>([]);
  const [attachmentTarget, setAttachmentTarget] = useState<{ driverId: string; driverName: string; date: string; first: "place" | "photo" } | null>(null);
  const [proxyTarget, setProxyTarget] = useState<{ driverId: string; driverName: string; date: string } | null>(null);

  const canWrite = hasCapability("can_edit_reports");
  const totalEntries = groups.reduce((sum, g) => sum + groupDailyEntries(g.entries).length, 0);
  const businessToday = reportDateDefaultJST();

  const toYmd = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  // SWR でタブ別にキャッシュし、画面遷移をまたいで保持する（再訪時の点滅をなくす）。
  // pending=要対応（期間で切らず全履歴の未提出・未承認） / all=全件（日付範囲指定）。
  // 非アクティブなタブは取得しない。
  const pendingKey = tab === "pending" ? "/api/admin/daily/day-summary-range?pending=1" : null;
  const allKey =
    tab === "all"
      ? `/api/admin/daily/all${
          allDateRange?.startDate && allDateRange?.endDate
            ? `?start=${toYmd(allDateRange.startDate)}&end=${toYmd(allDateRange.endDate)}`
            : ""
        }`
      : null;

  const pendingApi = useApi<{ days: DaySummary[]; drivers: SummaryDriver[] }>(pendingKey);
  const allApi = useApi<{ groups: Group[] }>(allKey);

  // 上部タブ（日報/その他の報告）の要対応件数。AdminLayout と同じ統合エンドポイント・
  // 同一 SWR キーを共有する（個別カウントAPIの重複取得をしない）。
  const badgesApi = useApi<{ dailyUnread: number | null; otherUnread: number | null }>(
    "/api/admin/badges",
  );
  const dailyActionableCount = badgesApi.data?.dailyUnread ?? 0;
  const miscActionableCount = badgesApi.data?.otherUnread ?? 0;

  // 取得結果を既存 state に同期する（楽観更新の setGroups を温存するため state は維持）。
  useEffect(() => {
    if (pendingApi.data) {
      setDaySummaries(pendingApi.data.days ?? []);
      setSummaryDrivers(pendingApi.data.drivers ?? []);
      setFetchError(null);
    }
  }, [pendingApi.data]);
  useEffect(() => {
    if (pendingApi.error) {
      setDaySummaries([]);
      setFetchError(
        pendingApi.error instanceof Error ? pendingApi.error.message : "日報の取得に失敗しました",
      );
    }
  }, [pendingApi.error]);
  useEffect(() => {
    if (allApi.data) {
      setGroups(allApi.data.groups ?? []);
      setFetchError(null);
    }
  }, [allApi.data]);
  useEffect(() => {
    if (allApi.error) {
      setGroups([]);
      setFetchError(
        allApi.error instanceof Error ? allApi.error.message : "日報の取得に失敗しました",
      );
    }
  }, [allApi.error]);

  // 返却場所と写真の枚数。読めなくても日報の確認と承認は続けられるよう、日報とは別に取る
  const attachmentDates = [...new Set((tab === "pending" ? (pendingApi.data?.days ?? []) : (allApi.data?.groups ?? [])).map(day => day.date))]
    .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= businessToday).sort().reverse().slice(0, 200);
  const attachmentsApi = useApi<{ items: DailyAttachmentSummary[] }>(
    reportTab === "daily" && attachmentDates.length ? `/api/admin/daily/attachments?dates=${attachmentDates.join(",")}` : null,
    { keepPreviousData: true },
  );
  // 運営が開けた過去の日。開いている間はドライバーが日付を選ばずにその日を送れる
  const unlockDates = attachmentDates.filter(date => date < businessToday);
  const unlocksApi = useApi<{ unlocks: { driverId: string; date: string }[] }>(
    reportTab === "daily" && unlockDates.length ? `/api/admin/daily/report-unlocks?dates=${unlockDates.join(",")}` : null,
    { keepPreviousData: true },
  );
  const unlockedKeys = new Set((unlocksApi.data?.unlocks ?? []).map(u => dailyAttachmentKey(u.date, u.driverId)));
  const [unlockBusy, setUnlockBusy] = useState<string | null>(null);
  const toggleUnlock = async (driverId: string, date: string, open: boolean) => {
    const key = dailyAttachmentKey(date, driverId);
    if (unlockBusy) return;
    setUnlockBusy(key);
    try {
      await apiFetch("/api/admin/daily/report-unlocks", { method: open ? "POST" : "DELETE", body: JSON.stringify({ driverId, date }) });
      await unlocksApi.mutate();
    } catch (err: unknown) {
      setFetchError(err instanceof Error ? err.message : "提出を依頼できませんでした");
    } finally {
      setUnlockBusy(null);
    }
  };
  const attachmentsByKey = new Map((attachmentsApi.data?.items ?? []).map(item => [dailyAttachmentKey(item.date, item.driverId), item]));
  const attachmentProps = (driver: { id: string; name: string; display_name?: string | null }, date: string) => ({
    attachments: attachmentsByKey.get(dailyAttachmentKey(date, driver.id)),
    onOpenAttachments: (first: "place" | "photo") => setAttachmentTarget({ driverId: driver.id, driverName: getDisplayName(driver), date, first }),
    unlocked: date < businessToday ? unlockedKeys.has(dailyAttachmentKey(date, driver.id)) : undefined,
    unlockBusy: unlockBusy === dailyAttachmentKey(date, driver.id),
    onToggleUnlock: date < businessToday ? (open: boolean) => void toggleUnlock(driver.id, date, open) : undefined,
  });

  // シフトに無いコース・便の追加申請。その人・その日の日報の行に並べ、承認・却下も日報と一緒に行う
  const requestsApi = useApi<{ days: CourseRequestDay[] }>(reportTab === "daily" ? "/api/admin/daily/course-requests" : null);
  const requestDays = requestsApi.data?.days ?? [];
  const requestsByKey = new Map(requestDays.map(day => [dailyAttachmentKey(day.date, day.driverId), day]));
  const addRequestsFor = (driverId: string, date: string) => requestsByKey.get(dailyAttachmentKey(date, driverId))?.requests;
  const [requestDecision, setRequestDecision] = useState<{ day: CourseRequestDay; approve: boolean } | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  const decideRequestDay = async () => {
    if (!requestDecision || requestBusy) return;
    const { day, approve } = requestDecision;
    setRequestBusy(true);
    try {
      const res = await apiFetch<{ warnings?: string[] }>(`/api/admin/daily/${approve ? "approve" : "reject"}`, { method: "POST", body: JSON.stringify({
        driverId: day.driverId, date: day.date, expectedRevision: day.revision, requestIds: day.requests.map(q => q.id),
      }) });
      if (approve) setApproveWarnings(res?.warnings ?? []);
      setRequestDecision(null);
      await Promise.all([requestsApi.mutate(), load(tab)]);
    } catch (err: unknown) {
      setRequestDecision(null);
      setFetchError(err instanceof Error ? err.message : "保存できませんでした。もう一度お試しください");
      void requestsApi.mutate();
    } finally {
      setRequestBusy(false);
    }
  };

  // 初回（キャッシュ未取得）のみスケルトン。再訪・キャッシュ済みタブ切替では点滅しない。
  const loading = tab === "pending" ? pendingApi.isInitialLoading : allApi.isInitialLoading;

  // 書き込み後の再取得（旧 load の代替）。range はキーから導出するため引数では無視。
  const load = useCallback(
    (targetTab: Tab, _range?: DateRangeValue): Promise<unknown> => {
      // 日報の承認/却下/代理入力/編集後はタブ・メニューの要対応件数も更新
      void badgesApi.mutate();
      return targetTab === "pending" ? pendingApi.mutate() : allApi.mutate();
    },
    [pendingApi, allApi, badgesApi],
  );

  // all タブの楽観更新は SWR キャッシュ側を書き換える（OtherReportsContent と同じ
  // mutate(updater, {revalidate:false}) パターン）。setGroups 直接更新だと、裏の再検証が
  // 「承認前のサーバー状態」を持ち帰った時に同期エフェクトが上書きして行が復活する。
  const removeFromAllCache = useCallback(
    (groupDate: string, driverId: string) => {
      void allApi.mutate(
        (prev) => {
          if (!prev) return prev;
          return {
            groups: (prev.groups ?? [])
              .map((g) =>
                g.date !== groupDate
                  ? g
                  : { ...g, entries: g.entries.filter((ent) => ent.driver.id !== driverId) },
              )
              .filter((g) => g.entries.length > 0),
          };
        },
        { revalidate: false },
      );
    },
    [allApi],
  );

  // pending タブの楽観更新もキャッシュ側を書き換える。承認＝その日の日報を承認済みへ、
  // 却下＝一覧から除外（一覧は非却下のみ＝未提出扱いに戻る）。サーバー確定後に呼ぶため
  // 再検証で巻き戻らない（要対応が消えた日は actionable 再計算で自動的に畳まれる）。
  const applyPendingDecision = useCallback(
    (groupDate: string, driverId: string, action: "approve" | "reject") => {
      void pendingApi.mutate(
        (prev) => {
          if (!prev) return prev;
          const now = new Date().toISOString();
          return {
            ...prev,
            days: prev.days.map((d) => {
              if (d.date !== groupDate) return d;
              const reportsByDriver = { ...d.reportsByDriver };
              if (action === "reject") {
                delete reportsByDriver[driverId];
              } else if (reportsByDriver[driverId]) {
                reportsByDriver[driverId] = reportsByDriver[driverId].map((r) => ({
                  ...r,
                  approved_at: now,
                  rejected_at: null,
                }));
              }
              return { ...d, reportsByDriver };
            }),
          };
        },
        { revalidate: false },
      );
      void badgesApi.mutate();
    },
    [pendingApi, badgesApi],
  );

  const handleApprove = async (e: Entry, groupDate: string) => {
    const requestDay = requestsByKey.get(dailyAttachmentKey(groupDate, e.driver.id));
    if (requestDay) { setRequestDecision({ day: requestDay, approve: true }); return; }
    try {
      const res = await apiFetch<{ ok?: boolean; warnings?: string[] }>("/api/admin/daily/approve", {
        method: "POST",
        body: JSON.stringify({ driverId: e.driver.id, date: groupDate }),
      });
      setApproveWarnings(res?.warnings ?? []);
      if (tab === "pending") {
        applyPendingDecision(groupDate, e.driver.id, "approve");
      } else {
        removeFromAllCache(groupDate, e.driver.id);
        void badgesApi.mutate();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "承認に失敗しました";
      setFetchError(msg);
    }
  };

  const openEdit = (entry: Entry) => {
    const r = entry.report;
    setEditSaveError(null);
    setEditContentSaved(false);
    setEditingEntry({ entry, groupDate: r.report_date });
    setEditForm({
      report_date: r.report_date ?? "",
      status: r.approved_at
        ? "approved"
        : r.rejected_at
          ? "rejected"
          : "",
    });
  };

  const openProxy = (driver: { id: string; name: string; display_name?: string | null }, date: string) => {
    setProxyTarget({ driverId: driver.id, driverName: getDisplayName(driver), date });
  };

  const saveEdit = async (entries: EditEntryValue[] | undefined) => {
    if (editBusy.current) return;
    if (!editingEntry?.entry.report.id) {
      setEditSaveError("日報IDが取得できません。画面を再読み込みしてください。");
      return;
    }
    editBusy.current = true;
    setSavingEdit(true);
    setEditSaveError(null);
    let contentSaved = editContentSaved;
    const originalReport = editingEntry.entry.report;
    const originalStatus = originalReport.approved_at ? "approved" : originalReport.rejected_at ? "rejected" : "";
    const desiredStatus = editForm.status || originalStatus;
    try {
      const reportDate = (editForm.report_date ?? "").trim();
      if (!contentSaved) {
        await apiFetch(`/api/admin/daily/reports/${editingEntry.entry.report.id}`, {
          method: "PUT",
          body: JSON.stringify({
            report_date: /^\d{4}-\d{2}-\d{2}$/.test(reportDate) ? reportDate : undefined,
            expectedSubmittedAt: originalReport.submitted_at,
            // 動的フォームの値（report_entries 縦持ち）。undefined のときは項目を変更しない。
            entries,
          }),
        });
        contentSaved = true;
        setEditContentSaved(true);
      }

      const effectiveDate =
        /^\d{4}-\d{2}-\d{2}$/.test(reportDate) && reportDate
          ? reportDate
          : originalReport.report_date;

      // 保存と承認/却下の両方が完了してから閉じる。途中失敗はこの画面で再試行する。
      if (desiredStatus === "approved") {
        const result = await apiFetch<{ warnings?: string[] }>("/api/admin/daily/approve", {
          method: "POST",
          body: JSON.stringify({ driverId: editingEntry.entry.driver.id, date: effectiveDate }),
        });
        setApproveWarnings(result?.warnings ?? []);
      } else if (desiredStatus === "rejected") {
        await apiFetch("/api/admin/daily/reject", {
          method: "POST",
          body: JSON.stringify({ driverId: editingEntry.entry.driver.id, date: effectiveDate }),
        });
      }
      setEditingEntry(null);
      void load(tab, tab === "all" ? allDateRange : undefined);
    } catch (err) {
      const detail = err instanceof Error ? err.message : "もう一度お試しください。";
      if (contentSaved) {
        const action = desiredStatus === "approved" ? "承認" : "却下";
        setEditSaveError(`変更は保存済みですが、${action}できませんでした。 ${detail}`);
        // PUTでsubmitted_atと承認状態が変わる。閉じて再編集する場合も最新値を使う。
        void load(tab, tab === "all" ? allDateRange : undefined);
      } else {
        setEditSaveError(`保存できませんでした。入力は残っています。 ${detail}`);
      }
    } finally {
      editBusy.current = false;
      setSavingEdit(false);
    }
  };


  const handleReject = async (e: Entry, groupDate: string) => {
    const requestDay = requestsByKey.get(dailyAttachmentKey(groupDate, e.driver.id));
    if (requestDay) { setRequestDecision({ day: requestDay, approve: false }); return; }
    try {
      await apiFetch("/api/admin/daily/reject", {
        method: "POST",
        body: JSON.stringify({ driverId: e.driver.id, date: groupDate }),
      });
      if (tab === "pending") {
        applyPendingDecision(groupDate, e.driver.id, "reject");
      } else {
        // 承認と同じくキャッシュ側を楽観更新（全履歴 refetch を待たない）
        removeFromAllCache(groupDate, e.driver.id);
        void badgesApi.mutate();
      }
    } catch {
      // noop
    }
  };

  return (
    <AdminLayout>
      <div className="mb-4 flex gap-6 border-b border-slate-200">
        <button type="button" onClick={() => setReportTab("daily")} className={`relative pb-2.5 text-sm font-medium inline-flex items-center gap-1.5 ${reportTab === "daily" ? "text-amber-600" : "text-slate-600 hover:text-slate-900"}`}>
          日報
          {dailyActionableCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold leading-none tabular-nums">
              {dailyActionableCount}
            </span>
          )}
          {reportTab === "daily" && <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-600" />}
        </button>
        <button type="button" onClick={() => setReportTab("other")} className={`relative pb-2.5 text-sm font-medium inline-flex items-center gap-1.5 ${reportTab === "other" ? "text-amber-600" : "text-slate-600 hover:text-slate-900"}`}>
          その他の報告
          {miscActionableCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold leading-none tabular-nums">
              {miscActionableCount}
            </span>
          )}
          {reportTab === "other" && <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-600" />}
        </button>
      </div>
      {reportTab === "other" ? (
        <OtherReportsContent onMutated={() => void badgesApi.mutate()} />
      ) : (
      <>
      <div className="w-full">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <h1 className="text-xl font-bold text-slate-900">日報報告</h1>
          <div className="flex rounded-lg bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setTab("pending")}
              className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${tab === "pending" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-800"
                }`}
            >
              未承認
            </button>
            <button
              type="button"
              onClick={() => setTab("all")}
              className={`px-4 py-2 text-sm font-medium rounded-md transition-colors ${tab === "all" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-800"
                }`}
            >
              すべて
            </button>
          </div>
        </div>

        {tab === "all" && (
          <div className="mb-6 flex flex-wrap items-center gap-3">
            {/* 過去の閲覧は1ヶ月単位で十分（半年・1年プリセットは撤去。2026-08-02 決定） */}
            <DateRangePicker
              value={allDateRange}
              onChange={setAllDateRange}
              presets={["last_month", "current_month", "custom"]}
            />
            <div className="flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="並び順">
              {([["date", "日付順"], ["approved", "承認順"]] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={allSort === value} onClick={() => setAllSort(value)}
                  className={`min-h-11 lg:min-h-9 px-4 text-sm font-medium rounded-md transition-colors ${allSort === value ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-800"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === "pending" && (
          <p className="mb-6 text-xs text-slate-500">
            未提出・未承認の日報は、期間に関係なくすべて表示されます（過去分の代理入力もここから）。
          </p>
        )}

        {loading ? (
          <>
            <div className="grid grid-cols-3 gap-2 md:gap-4 mb-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                  <Skeleton className="h-8 w-12 mb-1" />
                  <Skeleton className="h-3 w-16" />
                </div>
              ))}
            </div>
            {/* 読み込み後と同じ切替幅・列構成で表示する。 */}
            {[0, 1].map((d) => (
              <div key={d} className="mb-8">
                <Skeleton className="h-5 w-52 mb-2" />
                <div className="lg:hidden space-y-2">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="rounded-lg border border-slate-200 bg-white p-3">
                      <div className="flex items-center justify-between gap-2">
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-6 w-20 rounded-full" />
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <Skeleton className="h-4 w-16" />
                        <Skeleton className="h-4 w-20" />
                      </div>
                      <Skeleton className="h-4 w-40 mt-2" />
                    </div>
                  ))}
                </div>
                <DailyReportTable>
                  {[0, 1, 2, 3].map((i) => (
                    <tr key={i} className="border-b border-slate-100">
                      <td className="px-3 py-3"><Skeleton className="h-4 w-20" /></td>
                      <td className="px-3 py-3"><Skeleton className="h-8 w-24 rounded" /></td>
                      <td className="px-3 py-3"><Skeleton className="h-6 w-24 rounded" /></td>
                      <td className="px-3 py-3"><Skeleton className="h-4 w-40" /></td>
                      <td className="px-3 py-3"><Skeleton className="h-7 w-20 rounded-full" /></td>
                      <td className="px-3 py-3"><Skeleton className="h-4 w-10 ml-auto" /></td>
                    </tr>
                  ))}
                </DailyReportTable>
              </div>
            ))}
          </>
        ) : (
          <>
            {requestsApi.error && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
              追加申請を読み込めませんでした
              <button type="button" className="min-h-11 underline" onClick={() => void requestsApi.mutate()}>再読み込み</button>
            </div>}
            <CourseRequestCards days={requestDays.filter(day => {
              // 一覧の行に並べられない日（表示範囲の外など）だけ、ここに出す
              if (tab === "pending") return !(day.date <= businessToday && daySummaries.some(s => s.date === day.date) && summaryDrivers.some(d => d.id === day.driverId));
              return !groups.some(g => g.date === day.date && g.entries.some(ent => ent.driver.id === day.driverId));
            })} canWrite={canWrite} busy={requestBusy} onDecide={(day, approve) => setRequestDecision({ day, approve })} />
            {fetchError && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800 mb-4">
                日報の取得に失敗しました: {fetchError}
              </div>
            )}
            {attachmentsApi.error && !fetchError && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800" role="alert">
                返却場所と写真を読み込めませんでした
                <button type="button" className="min-h-11 font-medium underline underline-offset-2" onClick={() => void attachmentsApi.refresh()}>再読み込み</button>
              </div>
            )}
            {approveWarnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800 mb-4 flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-medium">承認しましたが、車両の走行距離について注意があります：</p>
                  {approveWarnings.map((w, i) => (
                    <p key={i}>・{w}</p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setApproveWarnings([])}
                  className="shrink-0 text-amber-600 hover:text-amber-800 text-xs"
                >
                  閉じる
                </button>
              </div>
            )}

            {tab === "pending" ? (
              (() => {
                type Status = "off" | "unsubmitted" | "pending" | "approved";
                const filteredSummaries = daySummaries
                  .filter((s) => s.date <= businessToday)
                  .sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : 0));

                // ドライバー×日付の状態を算出。1日複数コース対応のため「担当コードに対し
                // 未提出のコースが1つでもあれば代理入力が必要(needsProxy)」として扱う。
                const computeDriverRow = (s: DaySummary, driver: SummaryDriver) => {
                  const shiftCourses = s.shiftCoursesByDriver?.[driver.id] ?? [];
                  const hasShift = shiftCourses.length > 0 || s.shiftDriverIds.includes(driver.id);
                  const reps = s.reportsByDriver[driver.id] ?? []; // API側で却下分は除外済み
                  const assignments = s.shiftAssignmentsByDriver?.[driver.id] ?? shiftCourses.map(courseId => ({ courseId, cycleNo: 0 }));
                  const missingCount = hasShift ? missingReportAssignments(assignments, reps).length : 0;
                  const hasUnapproved = reps.some((r) => !r.approved_at);
                  const addRequests = addRequestsFor(driver.id, s.date);
                  let status: Status;
                  if (addRequests?.length) status = "pending";
                  else if (!hasShift) status = "off";
                  else if (reps.length === 0) status = "unsubmitted";
                  else if (hasUnapproved) status = "pending";
                  else status = "approved";
                  // 全コース未提出(unsubmitted) または 一部コースだけ未提出 → 代理入力が必要
                  const needsProxy = hasShift && (status === "unsubmitted" || missingCount > 0);
                  const actionable = needsProxy || hasUnapproved || !!addRequests?.length;
                  return { driver, reps, status, needsProxy, actionable, assignments, addRequests };
                };

                const withActionable = filteredSummaries.map((s) => {
                  const actionable = summaryDrivers.filter((d) => computeDriverRow(s, d).actionable).length;
                  return { summary: s, actionable };
                });

                const actionableSummaries = withActionable.filter((x) => x.actionable > 0);
                const totalActionable = actionableSummaries.reduce((acc, x) => acc + x.actionable, 0);
                const maxDrivers = actionableSummaries.length > 0 ? summaryDrivers.length : 0;

                const renderDayTable = (summary: DaySummary, actionableCount: number) => {
                  const baseRows = summaryDrivers
                    // 稼働終了で、その日シフトも日報も無い人は出さない
                    // （在籍中は休みでも表示。退職者でも実績があれば残る）。
                    .filter(
                      (driver) =>
                        driver.status === "active" ||
                        summary.shiftDriverIds.includes(driver.id) ||
                        (summary.reportsByDriver[driver.id] ?? []).length > 0 ||
                        !!addRequestsFor(driver.id, summary.date)?.length,
                    )
                    .map((driver) => computeDriverRow(summary, driver));
                  const isToday = summary.date === businessToday;
                  const rows = isToday ? baseRows : baseRows.filter((r) => r.actionable);
                  return (
                    <div key={summary.date} className="mb-8">
                      <h2 className="text-sm font-semibold text-slate-800 mb-2">
                        {(() => {
                          const [y, m, d] = summary.date.split("-");
                          return (
                            <>
                              <span className="text-slate-900 text-base">{y}</span>
                              <span className="text-slate-500 text-xs pl-0.5 pr-1">年</span>
                              <span className="text-slate-900 text-base">{parseInt(m, 10)}</span>
                              <span className="text-slate-500 text-xs pl-0.5 pr-1">月</span>
                              <span className="text-slate-900 text-base">{parseInt(d, 10)}</span>
                              <span className="text-slate-500 text-xs pl-0.5 pr-1">日</span>
                              <span className="text-slate-500 text-xs"> ({actionableCount} 件要対応)</span>
                            </>
                          );
                        })()}
                      </h2>
                      {rows.length > 0 && (
                        <>
                        {/* スマホ: カード表示 */}
                        <div className="lg:hidden space-y-2">
                          {rows.map(({ driver, reps, status, needsProxy, assignments, addRequests }) => {
                            const driverEntry: Entry = {
                              driver: { id: driver.id, name: driver.name, display_name: driver.display_name },
                              report: { report_date: summary.date, takuhaibin_completed: 0, takuhaibin_returned: 0, nekopos_completed: 0, nekopos_returned: 0, submitted_at: "", carrier: "YAMATO" } as ReportData,
                            };
                            return (
                              <PendingDriverCard
                                key={`card-${driver.id}-${summary.date}`}
                                driver={driver}
                                {...attachmentProps(driver, summary.date)}
                                reps={reps}
                                addRequests={addRequests}
                                assignments={assignments}
                                status={status}
                                needsProxy={needsProxy}
                                canWrite={canWrite}
                                onApprove={() => handleApprove(driverEntry, summary.date)}
                                onReject={() => handleReject(driverEntry, summary.date)}
                                onEdit={(r) => openEdit({
                                  driver: { id: driver.id, name: driver.name, display_name: driver.display_name },
                                  report: { ...(r as unknown as ReportData), id: r.id, report_date: summary.date },
                                })}
                                onProxyEntry={() => openProxy(driver, summary.date)}
                              />
                            );
                          })}
                        </div>
                        <DailyReportTable>
                          {rows.map(({ driver, reps, status, needsProxy, assignments, addRequests }) => {
                            const driverEntry: Entry = { driver, report: { report_date: summary.date } as ReportData };
                            return <DailyDriverRow key={`${driver.id}-${summary.date}`} driver={driver} reps={reps} addRequests={addRequests} {...attachmentProps(driver, summary.date)}
                              status={status} needsProxy={needsProxy} assignments={assignments} canWrite={canWrite}
                              onApprove={() => handleApprove(driverEntry, summary.date)}
                              onReject={() => handleReject(driverEntry, summary.date)}
                              onEdit={report => openEdit({ driver, report: { ...report, report_date: summary.date } as ReportData })}
                              onProxyEntry={() => openProxy(driver, summary.date)} />;
                          })}
                        </DailyReportTable>
                        </>
                      )}
                    </div>
                  );
                };

                return (
                  <>
                    <div className="grid grid-cols-3 gap-2 md:gap-4 mb-6">
                      <div className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                        <div className="text-xl md:text-2xl font-bold text-slate-900">{totalActionable}</div>
                        <div className="text-xs text-slate-500 mt-0.5">要対応（未提出・未承認）</div>
                      </div>
                      <div className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                        <div className="text-xl md:text-2xl font-bold text-slate-900">{maxDrivers}</div>
                        <div className="text-xs text-slate-500 mt-0.5">ドライバー数（最大）</div>
                      </div>
                      <div className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                        <div className="text-xl md:text-2xl font-bold text-slate-900">{actionableSummaries.length}</div>
                        <div className="text-xs text-slate-500 mt-0.5">対象日数</div>
                      </div>
                    </div>
                    {!fetchError && actionableSummaries.length === 0 && (
                      <div className="bg-white rounded-lg border border-slate-200 p-6 text-sm text-slate-500">
                        要対応の日報はありません。
                      </div>
                    )}
                    {!fetchError &&
                      actionableSummaries.map(({ summary, actionable }) =>
                        renderDayTable(summary, actionable)
                      )}
                  </>
                );
              })()
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 md:gap-4 mb-6">
                  <div className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                    <div className="text-xl md:text-2xl font-bold text-slate-900">{totalEntries}</div>
                    <div className="text-xs text-slate-500 mt-0.5">日報数</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                    <div className="text-xl md:text-2xl font-bold text-slate-900">{groups.length}</div>
                    <div className="text-xs text-slate-500 mt-0.5">対象日数</div>
                  </div>
                  <div className="bg-white rounded-lg border border-slate-200 p-3 md:p-4">
                    <div className="text-xl md:text-2xl font-bold text-slate-900">
                      {groups.length > 0 && groups[0].date && groups[0].date !== "-" ? (
                        (() => {
                          const [y, m, d] = groups[0].date.split("-");
                          return (
                            <>
                              <span className="text-slate-900 text-base">{y}</span>
                              <span className="text-slate-500 text-xs pl-0.5 pr-1">年</span>
                              <span className="text-slate-900 text-base">{parseInt(m, 10)}</span>
                              <span className="text-slate-500 text-xs pl-0.5 pr-1">月</span>
                              <span className="text-slate-900 text-base">{parseInt(d, 10)}</span>
                              <span className="text-slate-500 text-xs pl-0.5 pr-1">日</span>
                            </>)
                        })()
                      ) : (
                        "/"
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">最新の日付</div>
                  </div>
                </div>

                {!fetchError && groups.length === 0 && (
                  <div className="bg-white rounded-lg border border-slate-200 p-6 text-sm text-slate-500">
                    日報はありません。
                  </div>
                )}

                {allSort === "approved" && !fetchError && groups.length > 0 && (() => {
                  const days = approvedOrderGroups(groups);
                  if (!days.length) return <div className="bg-white rounded-lg border border-slate-200 p-6 text-sm text-slate-500">承認済みの日報はありません。</div>;
                  return days.map(({ approvedDate, items }) => (
                    <div key={approvedDate} className="mb-8">
                      <h2 className="text-sm font-semibold text-slate-800 mb-2">
                        <span className="text-slate-900 text-base">{format(parseISO(approvedDate), "M月d日（E）", { locale: ja })}</span>
                        <span className="text-slate-500 text-xs"> に承認 ({items.length} 件)</span>
                      </h2>
                      <div className="lg:hidden space-y-2">
                        {items.map(({ date, driver, reports, approvedAt, assignments }) => <AllReportCard
                          key={`card-${driver.id}-${date}`} driver={driver} reps={reports} approval={{ reportDate: date, approvedAt }} addRequests={addRequestsFor(driver.id, date)} {...attachmentProps(driver, date)} assignments={assignments} canWrite={canWrite}
                          onApprove={() => handleApprove({ driver, report: reports[0] }, date)}
                          onReject={() => handleReject({ driver, report: reports[0] }, date)}
                          onEdit={report => openEdit({ driver, report: { ...report, report_date: date } as ReportData })} />)}
                      </div>
                      <DailyReportTable>
                        {items.map(({ date, driver, reports, approvedAt, assignments }) => <DailyDriverRow
                          key={`${driver.id}-${date}`} driver={driver} reps={reports} approval={{ reportDate: date, approvedAt }} addRequests={addRequestsFor(driver.id, date)} {...attachmentProps(driver, date)} assignments={assignments} status={dailyReportStatus(reports)} canWrite={canWrite} history
                          onApprove={() => handleApprove({ driver, report: reports[0] }, date)}
                          onReject={() => handleReject({ driver, report: reports[0] }, date)}
                          onEdit={report => openEdit({ driver, report: { ...report, report_date: date } as ReportData })} />)}
                      </DailyReportTable>
                    </div>
                  ));
                })()}

                {allSort === "date" && groups.map((group) => (
                  <div key={group.date} className="mb-8">
                    <h2 className="text-sm font-semibold text-slate-800 mb-2">
                      {group.date === "/" ? "---" : (() => {
                        return (
                          <>
                            <span className="text-slate-900 text-xs">
                              <>
                                <span className="text-slate-900 text-base">{group.date.split("-")[0]}</span>
                                <span className="text-slate-500 text-xs pl-0.5 pr-1">年</span>
                                <span className="text-slate-900 text-base">{parseInt(group.date.split("-")[1], 10)}</span>
                                <span className="text-slate-500 text-xs pl-0.5 pr-1">月</span>
                                <span className="text-slate-900 text-base">{parseInt(group.date.split("-")[2], 10)}</span>
                                <span className="text-slate-500 text-xs pl-0.5 pr-1">日</span>
                              </>
                            </span>
                            <span className="text-slate-500 text-xs"> ({groupDailyEntries(group.entries).length} 件)</span>
                          </>
                        )
                      })()}
                    </h2>
                    <div className="lg:hidden space-y-2">
                      {groupDailyEntries(group.entries).map(({ driver, reports }) => <AllReportCard
                        key={`card-${driver.id}-${group.date}`} driver={driver} reps={reports} addRequests={addRequestsFor(driver.id, group.date)} {...attachmentProps(driver, group.date)} assignments={group.assignmentsByDriver ? group.assignmentsByDriver[driver.id] ?? [] : undefined} canWrite={canWrite}
                        onApprove={() => handleApprove({ driver, report: reports[0] }, group.date)}
                        onReject={() => handleReject({ driver, report: reports[0] }, group.date)}
                        onEdit={report => openEdit({ driver, report: { ...report, report_date: group.date } as ReportData })} />)}
                    </div>
                    <DailyReportTable>
                      {groupDailyEntries(group.entries).map(({ driver, reports }) => <DailyDriverRow
                        key={`${driver.id}-${group.date}`} driver={driver} reps={reports} addRequests={addRequestsFor(driver.id, group.date)} {...attachmentProps(driver, group.date)} assignments={group.assignmentsByDriver ? group.assignmentsByDriver[driver.id] ?? [] : undefined} status={dailyReportStatus(reports)} canWrite={canWrite} history
                        onApprove={() => handleApprove({ driver, report: reports[0] }, group.date)}
                        onReject={() => handleReject({ driver, report: reports[0] }, group.date)}
                        onEdit={report => openEdit({ driver, report: { ...report, report_date: group.date } as ReportData })} />)}
                    </DailyReportTable>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>

      {/* 編集モーダル（遅延読み込み） */}
      {editingEntry && (
        <EditReportModal
          key={editingEntry.entry.report.id}
          editingEntry={editingEntry}
          editForm={editForm}
          setEditForm={(updater) => setEditForm((prev) => updater(prev))}
          savingEdit={savingEdit}
          saveError={editSaveError}
          contentSaved={editContentSaved}
          onClose={() => {
            if (editBusy.current) return;
            setEditSaveError(null);
            setEditingEntry(null);
          }}
          onSave={saveEdit}
        />
      )}

      {attachmentTarget && <DailyAttachmentModal key={`${attachmentTarget.driverId}:${attachmentTarget.date}`} {...attachmentTarget}
        dateLabel={format(parseISO(attachmentTarget.date), "yyyy/MM/dd（E）", { locale: ja })} onClose={() => setAttachmentTarget(null)} />}

      <ConfirmDialog open={!!requestDecision} title={requestDecision?.approve ? "日報と追加を承認しますか？" : "日報と追加を却下しますか？"}
        message={requestDecision?.approve ? "追加のコース・便をこの日のシフトに入れます。" : "この日の日報と追加申請を却下します。"}
        confirmLabel={requestBusy ? "保存中…" : requestDecision?.approve ? "承認する" : "却下する"} tone="neutral"
        onConfirm={() => void decideRequestDay()} onClose={() => { if (!requestBusy) setRequestDecision(null); }} />

      {/* 代理入力モーダル（遅延読み込み） */}
      {proxyTarget && (
        <ProxyReportModal
          target={proxyTarget}
          onClose={() => setProxyTarget(null)}
          onSaved={() => {
            setProxyTarget(null);
            load("pending");
          }}
        />
      )}
      </>
      )}
    </AdminLayout>
  );
}
