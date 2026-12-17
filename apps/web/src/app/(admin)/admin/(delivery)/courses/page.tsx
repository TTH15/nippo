"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { preload } from "swr";
import { swrFetcher } from "@/lib/swr";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faPlus,
  faChevronRight,
  faGripVertical,
  faCat,
  faTruck,
  faCheck,
  faCoins,
  faListCheck,
  faGear,
  faPalette,
  faCircleExclamation,
  faBuilding,
  faPen,
} from "@fortawesome/free-solid-svg-icons";
import { faAmazon } from "@fortawesome/free-brands-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { CustomSelect } from "@/lib/components/CustomSelect";
import { Skeleton } from "@/lib/components/Skeleton";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { ErrorDialog } from "@/lib/components/ErrorDialog";
import { CourseReportFieldsEditor, type CourseReportFieldsEditorHandle } from "@/lib/components/CourseReportFieldsEditor";
import { CourseRateEditor, type CourseRateEditorHandle } from "@/lib/components/CourseRateEditor";
import { apiFetch, getStoredDriver } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { invalidateApi } from "@/lib/swr";
import { useAutoSave } from "@/lib/useAutoSave";
import { getDisplayName } from "@/lib/displayName";
import { hasCapability } from "@/lib/capabilities";
import { slotDisplayLabel } from "@/lib/timeSlot";
import { Button } from "@/lib/ui/button";
import { DigitInput } from "@/lib/components/DigitInput";
import { cycleLabel } from "@repo/core/logic/courseCycle";
import {
  CourseCyclesEditor,
  toCycleDrafts,
  toCyclePayload,
  type CycleDraft,
} from "./CourseCyclesEditor";
import { splitByGroup, type CourseGroup } from "@/lib/courseGroups";
import { CourseGroupModal } from "./CourseGroupModal";
import { CourseFlowConnector } from "./CourseFlowConnector";
import { CourseTimeField } from "./CourseTimeField";
import {
  validateCourseSettings,
  type CourseSettingsValidationField,
} from "./courseSettingsValidation";

type CourseCarrier = "YAMATO" | "AMAZON" | "OTHER";
type CourseCycleRow = {
  id: string;
  cycle_no: number;
  label?: string | null;
  meeting_place?: string | null;
  meeting_time?: string | null;
  arrival_time?: string | null;
  end_time?: string | null;
  max_drivers?: number | null;
};

type Course = {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  /** サイクル(便)を使うか。false=コース自身が時間を持つ（docs/design/course-cycle.md） */
  uses_cycles?: boolean | null;
  course_cycles?: CourseCycleRow[] | null;
  max_drivers?: number | null;
  carrier?: CourseCarrier | null;
  carrier_id?: string | null;
  group_id?: string | null;
  group_name?: string | null;
  summary_title?: string | null;
  daily_lease?: number | null;
  /** 画像から読んだ件数の目視確認を省くコースか（件数が報酬に効かないコース向け・migration 182） */
  report_image_auto_fill?: boolean | null;
  principal_invoice_address_id?: string | null;
  counterparty_invoice_address_id?: string | null;
  slot_id?: string | null;
  /** A2 時間モデル: 標準の集合場所・集合/着車/終業時刻（NULL=未設定） */
  meeting_place?: string | null;
  meeting_time?: string | null;
  arrival_time?: string | null;
  end_time?: string | null;
  archived_at?: string | null;
};

type TimeSlot = { id: string; name: string; startTime: string | null; endTime: string | null };

/** DB の time 値（"HH:MM:SS"）を input type=time 用の "HH:MM" へ。 */
function toTimeInputValue(v: string | null | undefined): string {
  return v ? v.slice(0, 5) : "";
}
type InvoiceAddress = { id: string; name: string };
type Carrier = { id: string; name: string; code: string | null };
type Driver = {
  id: string;
  name: string;
  display_name?: string | null;
  role: string;
  driver_identities?: {
    driver_courses: { course_id: string; courses: { id: string; name: string; color: string } }[];
  }[];
  driver_courses?: { course_id: string; courses: { id: string; name: string; color: string } }[];
};

function driverHasCourse(d: Driver, courseId: string): boolean {
  if (d.driver_identities?.length) {
    return d.driver_identities.some((idn) =>
      (idn.driver_courses ?? []).some((dc) => dc.course_id === courseId),
    );
  }
  return (d.driver_courses ?? []).some((dc) => dc.course_id === courseId);
}

/** キャリアのアイコン（ヤマト=ネコ / Amazon=Amazonロゴ / その他=トラック） */
function carrierIcon(code: string | null): IconDefinition {
  if (code === "YAMATO") return faCat;
  if (code === "AMAZON") return faAmazon;
  return faTruck;
}

const NO_CARRIER_KEY = "__none__";

/** 時間帯セレクトのラベル（便名＋時刻があれば併記）。 */
function slotOptionLabel(s: TimeSlot): string {
  const t = slotDisplayLabel(s);
  return t === s.name ? s.name : `${s.name}（${t}）`;
}

const COLORS = [
  "#2563eb", "#0891b2", "#0f766e", "#16a34a", "#84cc16",
  "#ca8a04", "#ea580c", "#dc2626", "#db2777", "#7c3aed",
];

type CourseFormState = {
  name: string;
  color: string;
  max_drivers: string;
  carrierId: string;
  groupId: string;
  summary_title: string;
  daily_lease: string;
  principal_invoice_address_id: string;
  counterparty_invoice_address_id: string;
  slotId: string;
  meeting_place: string;
  meeting_time: string;
  arrival_time: string;
  end_time: string;
};

const EMPTY_COURSE_FORM: CourseFormState = {
  name: "",
  color: COLORS[0],
  max_drivers: "2",
  carrierId: "",
  groupId: "",
  summary_title: "",
  daily_lease: "",
  principal_invoice_address_id: "",
  counterparty_invoice_address_id: "",
  slotId: "",
  meeting_place: "",
  meeting_time: "",
  arrival_time: "",
  end_time: "",
};

export default function CoursesPage() {
  const [canWrite, setCanWrite] = useState(false);
  const [canViewPricing, setCanViewPricing] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [invoiceAddresses, setInvoiceAddresses] = useState<InvoiceAddress[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  // null は、区分を保存できない環境（DB更新の適用前）。区分に関する操作を出さない。
  const [courseGroups, setCourseGroups] = useState<CourseGroup[] | null>(null);
  const [groupFilter, setGroupFilter] = useState("");
  const [groupEditor, setGroupEditor] = useState<{ carrier: { id: string; name: string }; group: CourseGroup | null } | null>(null);
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  // 選択キャリアから旧 carrier テキスト(YAMATO/AMAZON/OTHER)を導出（移行期の互換用）
  const legacyCarrierOf = (carrierId: string): CourseCarrier => {
    const code = carriers.find((c) => c.id === carrierId)?.code;
    return code === "YAMATO" || code === "AMAZON" ? code : "OTHER";
  };
  const [showModal, setShowModal] = useState(false);
  // 編集モーダルに埋め込む単価エディタ（保存時に ref 経由で course-billing を保存）
  const reportFieldsRef = useRef<CourseReportFieldsEditorHandle>(null);
  const billingRef = useRef<CourseRateEditorHandle>(null);
  const createBillingRef = useRef<CourseRateEditorHandle>(null);
  const [newCourse, setNewCourse] = useState<CourseFormState>(EMPTY_COURSE_FORM);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [editForm, setEditForm] = useState<CourseFormState>(EMPTY_COURSE_FORM);
  // 便は courses 本体とは別テーブルなので、フォーム状態も分けて持つ
  const [editUsesCycles, setEditUsesCycles] = useState(false);
  const [editImageAutoFill, setEditImageAutoFill] = useState(false);
  const [editCycles, setEditCycles] = useState<CycleDraft[]>([]);
  const [editBillingRevision, setEditBillingRevision] = useState(0);
  const [editModalTab, setEditModalTab] = useState<"settings" | "pricing" | "reportFields">("settings");
  const [editColorOpen, setEditColorOpen] = useState(false);
  const [editValidationVisible, setEditValidationVisible] = useState(false);
  const basicSectionRef = useRef<HTMLElement>(null);
  const operationSectionRef = useRef<HTMLElement>(null);
  const [showArchivedCourses, setShowArchivedCourses] = useState(false);

  const [showEditModal, setShowEditModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [closingEditModal, setClosingEditModal] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    message: string;
    onConfirm: () => void;
    confirmLabel?: string;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    title: string;
    message: string;
    detail?: string;
  } | null>(null);
  const [reordering, setReordering] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const editSettingsErrors = useMemo(
    () => validateCourseSettings({
      name: editForm.name,
      maxDrivers: editForm.max_drivers,
      usesCycles: editUsesCycles,
      cycleCount: editCycles.length,
    }),
    [editForm.name, editForm.max_drivers, editUsesCycles, editCycles.length],
  );
  const editSettingsValid = editSettingsErrors.length === 0;
  const editErrorFor = (field: CourseSettingsValidationField) =>
    editValidationVisible ? editSettingsErrors.find((error) => error.field === field) : undefined;

  const visibleGroups = useMemo(() => (courseGroups ?? []).filter((group) =>
    courses.some((course) => course.group_id === group.id && (showArchivedCourses ? course.archived_at : !course.archived_at))), [courseGroups, courses, showArchivedCourses]);
  // 消えた区分で絞り込んだままにしない
  const activeGroupId = visibleGroups.some((group) => group.id === groupFilter) ? groupFilter : "";

  // キャリア別にコースをグルーピング（カラム=キャリアマスタ順、未設定は末尾）
  const carrierGroups = useMemo(() => {
    const byCarrier = new Map<string, Course[]>();
    for (const c of courses.filter((course) => (showArchivedCourses ? !!course.archived_at : !course.archived_at) && (!activeGroupId || course.group_id === activeGroupId))) {
      const key = c.carrier_id ?? NO_CARRIER_KEY;
      const arr = byCarrier.get(key) ?? [];
      arr.push(c);
      byCarrier.set(key, arr);
    }
    const groups: { key: string; name: string; code: string | null; courses: Course[] }[] = [];
    const consumed = new Set<string>();
    carriers.forEach((cr) => {
      const arr = byCarrier.get(cr.id);
      if (arr && arr.length) {
        groups.push({ key: cr.id, name: cr.name, code: cr.code, courses: arr });
        consumed.add(cr.id);
      }
    });
    // マスタに無い carrier_id（想定外）も拾う
    for (const [key, arr] of byCarrier) {
      if (key === NO_CARRIER_KEY || consumed.has(key)) continue;
      groups.push({ key, name: "不明なキャリア", code: null, courses: arr });
    }
    const none = byCarrier.get(NO_CARRIER_KEY);
    if (none && none.length) {
      groups.push({ key: NO_CARRIER_KEY, name: "キャリア未設定", code: null, courses: none });
    }
    return groups;
  }, [courses, carriers, showArchivedCourses, activeGroupId]);

  const reorderCourses = async (newOrder: Course[]) => {
    if (!canWrite) return;
    const prev = courses;
    setReordering(true);
    setCourses(newOrder); // 楽観的反映
    try {
      await apiFetch("/api/admin/courses", {
        method: "PATCH",
        body: JSON.stringify({ order: newOrder.map((c) => c.id) }),
      });
      void refreshBundle(); // 並べ替えが再訪時に戻らないようキャッシュも確定（待たない）
    } catch (e) {
      console.error(e);
      setCourses(prev); // 巻き戻し
      const reason = e instanceof Error ? e.message : "";
      setErrorState({
        title: "並べ替えに失敗しました",
        message: "コースの並べ替えを保存できませんでした。もう一度お試しください。",
        detail: reason || undefined,
      });
    } finally {
      setReordering(false);
    }
  };

  // グループ内での並べ替え。グローバル順序のスロットを維持したまま入れ替える。
  const reorderWithinGroup = (groupCourses: Course[], srcId: string, targetId: string) => {
    if (srcId === targetId) return;
    const arr = [...groupCourses];
    const from = arr.findIndex((c) => c.id === srcId);
    const to = arr.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0 || from === to) return;
    const [moved] = arr.splice(from, 1);
    arr.splice(to, 0, moved);
    const ids = new Set(arr.map((c) => c.id));
    const slots: number[] = [];
    courses.forEach((c, i) => {
      if (ids.has(c.id)) slots.push(i);
    });
    const next = [...courses];
    slots.forEach((slotIdx, k) => {
      next[slotIdx] = arr[k];
    });
    void reorderCourses(next);
  };

  // SWR で5エンドポイントをまとめて1キーにキャッシュし、遷移をまたいで保持する。
  // courses は楽観更新（reorder/作成/編集/削除）で setCourses するため state を維持し、
  // 取得結果は同期エフェクトで流し込む。
  const {
    data: bundle,
    error: bundleError,
    isInitialLoading,
    refresh: refreshBundle,
  } = useApi<{
    courses: Course[];
    groups: CourseGroup[] | null;
    drivers: Driver[];
    addresses: InvoiceAddress[];
    carriers: { id: string; name: string; code: string | null }[];
    slots: TimeSlot[];
  }>("admin/courses:bundle", {
    fetcher: async () => {
      const [coursesRes, usersRes, invoiceAddressesRes, carriersRes, slotsRes] = await Promise.all([
        apiFetch<{ courses: Course[]; groups?: CourseGroup[] | null }>("/api/admin/courses?include_archived=1"),
        // 名簿・請求の権限が無いロールでは 403 になる。コース一覧（設定権限）まで
        // 巻き込まず、担当ドライバー・請求先の候補が空になるだけに留める。
        // all=1: ページングなしの全件（既定 limit=20 のままだと21人目以降の
        // 担当表示・割当候補が黙って欠ける）。
        apiFetch<{ drivers: Driver[] }>("/api/admin/users?all=1").catch(() => ({
          drivers: [] as Driver[],
        })),
        apiFetch<{ addresses: InvoiceAddress[] }>("/api/admin/invoice-addresses").catch(() => ({
          addresses: [] as InvoiceAddress[],
        })),
        apiFetch<{ carriers: Carrier[] }>("/api/admin/carriers"),
        apiFetch<{ slots: TimeSlot[] }>("/api/admin/shift-slots").catch(() => ({
          slots: [] as TimeSlot[],
        })),
      ]);
      return {
        courses: coursesRes.courses,
        groups: coursesRes.groups ?? null,
        // API 側が works_as_driver=true で絞るため、role による除外はしない
        drivers: usersRes.drivers,
        addresses: invoiceAddressesRes.addresses ?? [],
        carriers: (carriersRes.carriers ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          code: c.code ?? null,
        })),
        slots: slotsRes.slots ?? [],
      };
    },
  });

  const loading = isInitialLoading;

  useEffect(() => {
    if (!bundle) return;
    // 保存中は同期しない（「保存前のサーバー状態」で楽観更新が巻き戻るのを防ぐ・P3）
    if (saveInflightRef.current > 0) return;
    setCourses(bundle.courses);
    setCourseGroups(bundle.groups);
    setDrivers(bundle.drivers);
    setInvoiceAddresses(bundle.addresses);
    setCarriers(bundle.carriers);
    setSlots(bundle.slots);
  }, [bundle]);

  useEffect(() => {
    setCanWrite(hasCapability("can_manage_courses"));
    setCanViewPricing(hasCapability("can_view_sales") && hasCapability("can_view_profit"));
  }, []);

  // 担当ドライバーの割当（コース作成直後にそのまま担当を決められるようにする・2026-08-03）。
  // 実体はドライバー編集と同じ driver_courses（API: /api/admin/courses/[id]/drivers）。
  const [assignTarget, setAssignTarget] = useState<Course | null>(null);
  const [assignSelected, setAssignSelected] = useState<string[]>([]);
  const [assignQuery, setAssignQuery] = useState("");
  const [assignSaving, setAssignSaving] = useState(false);

  const openAssign = (course: Course) => {
    setAssignTarget(course);
    setAssignSelected(getDriversForCourse(course.id).map((d) => d.id));
    setAssignQuery("");
  };

  // 入力途中でも失わないよう自動保存する。閉じる操作でも必ず保存するので、
  // 「保存を押し忘れて閉じた」で消えることはない（2026-08-06 全画面展開）。
  const persistRef = useRef<(() => Promise<void>) | null>(null);
  const { status: autoSave, flush: flushAutoSave } = useAutoSave({
    value: { editForm, editUsesCycles, editCycles, editBillingRevision },
    enabled: showEditModal && !!editingCourse && canWrite && editSettingsValid,
    resetKey: editingCourse?.id ?? null,
    onSave: async () => {
      await persistRef.current?.();
    },
  });

  // 差分PUT の基準値（モーダルを開いた時点/最後に保存した時点のフォーム値）。
  // users/page.tsx と同型（P1）。変わった項目だけをサーバーへ送る。
  const baselineFormRef = useRef<CourseFormState | null>(null);
  const baselineOperationRef = useRef("");
  // 二重保存ガード（P3）: 自動保存の再実行や遅延refetchが重なっても、
  // 同一PUTを並走させず、サーバー状態で楽観反映を巻き戻さない。
  const saveInflightRef = useRef(0);
  const bundleRefreshTimer = useRef<number | null>(null);
  const scheduleBundleRefresh = useCallback(() => {
    if (bundleRefreshTimer.current != null) window.clearTimeout(bundleRefreshTimer.current);
    const tick = () => {
      bundleRefreshTimer.current = null;
      if (saveInflightRef.current > 0) {
        bundleRefreshTimer.current = window.setTimeout(tick, 1500);
        return;
      }
      void refreshBundle();
    };
    bundleRefreshTimer.current = window.setTimeout(tick, 1500);
  }, [refreshBundle]);
  useEffect(() => {
    return () => {
      if (bundleRefreshTimer.current != null) window.clearTimeout(bundleRefreshTimer.current);
    };
  }, []);

  // hover intent 先読み（P8）: 行に 120ms 留まったら単価（course-billing・編集モーダルの
  // CourseRateEditor と同一SWRキー）を裏取得してキャッシュを温める。
  const courseHoverTimerRef = useRef<number | null>(null);
  const prefetchedBillingRef = useRef(new Set<string>());
  const onCourseRowHoverStart = useCallback((cid: string) => {
    if (courseHoverTimerRef.current != null) window.clearTimeout(courseHoverTimerRef.current);
    courseHoverTimerRef.current = window.setTimeout(() => {
      courseHoverTimerRef.current = null;
      const key = `/api/admin/course-billing?course_id=${cid}`;
      if (prefetchedBillingRef.current.has(key)) return;
      prefetchedBillingRef.current.add(key);
      void preload(key, swrFetcher);
    }, 120);
  }, []);
  const onCourseRowHoverEnd = useCallback(() => {
    if (courseHoverTimerRef.current != null) {
      window.clearTimeout(courseHoverTimerRef.current);
      courseHoverTimerRef.current = null;
    }
  }, []);

  const saveAssign = async () => {
    if (!assignTarget) return;
    setAssignSaving(true);
    try {
      await apiFetch(`/api/admin/courses/${assignTarget.id}/drivers`, {
        method: "PUT",
        body: JSON.stringify({ driverIds: assignSelected }),
      });
      setAssignTarget(null);
      await refreshBundle();
      // ドライバー一覧の「担当コース」も変わる。自画面だけ直しても一覧は未設定のまま残る。
      void invalidateApi("/api/admin/users");
    } catch (e) {
      // ConfirmDialog（削除ボタン付き）を誤用していたのを ErrorDialog へ（2026-08-15）
      setErrorState({
        title: "担当ドライバーの保存に失敗しました",
        message: "時間をおいて再度お試しください。",
        detail: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setAssignSaving(false);
    }
  };

  const addCourse = async () => {
    if (!canWrite) return;
    if (!newCourse.name.trim()) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ course: Course }>("/api/admin/courses", {
        method: "POST",
        body: JSON.stringify({
          name: newCourse.name.trim(),
          color: newCourse.color,
          max_drivers: Math.max(1, parseInt(newCourse.max_drivers, 10) || 1),
          carrier_id: newCourse.carrierId || null,
          carrier: legacyCarrierOf(newCourse.carrierId),
          ...(newCourse.groupId ? { group_id: newCourse.groupId } : {}),
          summary_title: newCourse.summary_title.trim() ? newCourse.summary_title.trim() : null,
          ...(canViewPricing ? { daily_lease: Math.max(0, parseInt(newCourse.daily_lease, 10) || 0) } : {}),
          principal_invoice_address_id: newCourse.principal_invoice_address_id || null,
          counterparty_invoice_address_id: newCourse.counterparty_invoice_address_id || null,
          slot_id: newCourse.slotId || null,
          meeting_place: newCourse.meeting_place.trim() || null,
          meeting_time: newCourse.meeting_time || null,
          arrival_time: newCourse.arrival_time || null,
          end_time: newCourse.end_time || null,
        }),
      });
      const createdCourse: Course = res.course;
      // 作成直後に、埋め込み単価フォームの内容を新コースID宛に保存。
      // 単価保存だけ失敗しても、コース本体は作成済み＝全体を失敗と見せない
      // （従来は「コースの追加に失敗しました」と出るのに一覧には作成済みコースが
      // 現れる紛らわしい状態だった・2026-08-14 実地報告）。
      try {
        await createBillingRef.current?.save(createdCourse.id, { force: true });
      } catch (e) {
        console.error(e);
        setErrorState({
          title: "単価の保存に失敗しました",
          message:
            "コース自体は作成されています。\n作成されたコースを開いて、単価をもう一度保存してください。",
          detail: e instanceof Error ? e.message : undefined,
        });
      }
      const nextCourses = [...courses, createdCourse].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      setCourses(nextCourses);
      setShowModal(false);
      setNewCourse(EMPTY_COURSE_FORM);
      void refreshBundle();
    } catch (e) {
      console.error(e);
      const reason = e instanceof Error ? e.message : "";
      setErrorState({
        title: "コースの追加に失敗しました",
        message:
          "サーバーでエラーが発生したため、新しいコースを追加できませんでした。\n\n" +
          "コース名が重複していないかなど入力内容を確認し、もう一度追加してください。\n" +
          "同じエラーが続く場合は、システム管理者に連絡してください。",
        detail: reason || undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const openEditCourse = (course: Course) => {
    if (!canWrite) return;
    setEditingCourse(course);
    const form: CourseFormState = {
      name: course.name,
      color: course.color || COLORS[0],
      max_drivers: String(Math.max(1, course.max_drivers ?? 1)),
      carrierId: course.carrier_id ?? "",
      groupId: course.group_id ?? "",
      summary_title: course.summary_title ?? "",
      daily_lease: course.daily_lease != null && Number(course.daily_lease) > 0 ? String(course.daily_lease) : "",
      principal_invoice_address_id: course.principal_invoice_address_id ?? "",
      counterparty_invoice_address_id: course.counterparty_invoice_address_id ?? "",
      slotId: course.slot_id ?? "",
      meeting_place: course.meeting_place ?? "",
      meeting_time: toTimeInputValue(course.meeting_time),
      arrival_time: toTimeInputValue(course.arrival_time),
      end_time: toTimeInputValue(course.end_time),
    };
    setEditForm(form);
    setEditUsesCycles(Boolean(course.uses_cycles));
    setEditImageAutoFill(Boolean(course.report_image_auto_fill));
    const cycleDrafts = toCycleDrafts(course.course_cycles ?? []);
    setEditCycles(cycleDrafts);
    setEditBillingRevision(0);
    setEditModalTab("settings");
    setEditColorOpen(false);
    setEditValidationVisible(false);
    setClosingEditModal(false);
    baselineFormRef.current = { ...form };
    baselineOperationRef.current = JSON.stringify({
      usesCycles: Boolean(course.uses_cycles),
      cycles: Boolean(course.uses_cycles) ? toCyclePayload(cycleDrafts) : [],
    });
    setShowEditModal(true);
  };

  /**
   * コース編集の保存本体。閉じる操作とは切り離してあり、自動保存からも「保存して閉じる」からも呼ぶ。
   * 単価（course-billing）は別コンポーネントの状態なので、ここで必ず一緒に保存する。
   */
  const persistCourseEdit = async () => {
    if (!canWrite || !editingCourse) return;
    if (!editForm.name.trim()) return;
    // 二重保存ガード: 同一内容のPUTを並走させない（P3）
    if (saveInflightRef.current > 0) return;
    saveInflightRef.current += 1;
    setSaving(true);
    try {
      const dailyLease = Math.max(0, parseInt(editForm.daily_lease, 10) || 0);
      // 差分PUT（P1）: 基準値から変わった項目だけ送る。サーバーは undefined の項目を
      // 変更しない部分更新仕様（courses/[id] PUT）。
      const base = baselineFormRef.current;
      const changed = (key: keyof CourseFormState) => !base || base[key] !== editForm[key];
      const payload: Record<string, unknown> = {};
      if (changed("name")) payload.name = editForm.name.trim();
      if (changed("color")) payload.color = editForm.color;
      if (changed("max_drivers")) payload.max_drivers = Math.max(1, parseInt(editForm.max_drivers, 10) || 1);
      if (changed("carrierId")) {
        payload.carrier_id = editForm.carrierId || null;
        payload.carrier = legacyCarrierOf(editForm.carrierId);
      }
      if (changed("groupId")) payload.group_id = editForm.groupId || null;
      if (changed("summary_title")) payload.summary_title = editForm.summary_title.trim() ? editForm.summary_title.trim() : null;
      if (canViewPricing && changed("daily_lease")) payload.daily_lease = dailyLease;
      if (changed("principal_invoice_address_id")) payload.principal_invoice_address_id = editForm.principal_invoice_address_id || null;
      if (changed("counterparty_invoice_address_id")) payload.counterparty_invoice_address_id = editForm.counterparty_invoice_address_id || null;
      if (changed("slotId")) payload.slot_id = editForm.slotId || null;
      if (changed("meeting_place")) payload.meeting_place = editForm.meeting_place.trim() || null;
      if (changed("meeting_time")) payload.meeting_time = editForm.meeting_time || null;
      if (changed("arrival_time")) payload.arrival_time = editForm.arrival_time || null;
      if (changed("end_time")) payload.end_time = editForm.end_time || null;
      // 画像から読んだ件数の扱い（差分PUTの対象外の状態なので、開いた時点の値と比べる）
      if (Boolean(editingCourse.report_image_auto_fill) !== editImageAutoFill) {
        payload.report_image_auto_fill = editImageAutoFill;
      }

      // 本体と単価（course-billing・別コンポーネント状態）を並列で保存する（P2）
      const jobs: Promise<unknown>[] = [];
      if (Object.keys(payload).length > 0) {
        jobs.push(
          apiFetch(`/api/admin/courses/${editingCourse.id}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          }),
        );
      }
      const billingSave = billingRef.current?.save();
      if (billingSave) jobs.push(billingSave);
      // 便は別テーブルなので、基本情報だけの変更では書き直さない。
      const operationPayload = {
        usesCycles: editUsesCycles,
        cycles: editUsesCycles ? toCyclePayload(editCycles) : [],
      };
      const operationSnapshot = JSON.stringify(operationPayload);
      if (baselineOperationRef.current !== operationSnapshot) {
        jobs.push(
          apiFetch(`/api/admin/courses/${editingCourse.id}/cycles`, {
            method: "PUT",
            body: operationSnapshot,
          }),
        );
      }
      await Promise.all(jobs);
      baselineFormRef.current = { ...editForm };
      baselineOperationRef.current = operationSnapshot;
      const updatedCourse: Course = {
        ...editingCourse,
        name: editForm.name.trim(),
        color: editForm.color,
        max_drivers: Math.max(1, parseInt(editForm.max_drivers, 10) || 1),
        carrier: legacyCarrierOf(editForm.carrierId),
        carrier_id: editForm.carrierId || null,
        group_id: editForm.groupId || null,
        summary_title: editForm.summary_title.trim() ? editForm.summary_title.trim() : null,
        daily_lease: dailyLease,
        principal_invoice_address_id: editForm.principal_invoice_address_id || null,
        counterparty_invoice_address_id: editForm.counterparty_invoice_address_id || null,
        slot_id: editForm.slotId || null,
        meeting_place: editForm.meeting_place.trim() || null,
        meeting_time: editForm.meeting_time || null,
        arrival_time: editForm.arrival_time || null,
        end_time: editForm.end_time || null,
        uses_cycles: editUsesCycles,
        report_image_auto_fill: editImageAutoFill,
        course_cycles: editUsesCycles
          ? editCycles.map((cycle) => {
            const existing = editingCourse.course_cycles?.find((row) => row.cycle_no === cycle.cycleNo);
            return {
              id: existing?.id ?? cycle.key,
              cycle_no: cycle.cycleNo,
              label: cycle.label,
              meeting_place: cycle.meetingPlace,
              meeting_time: cycle.meetingTime,
              arrival_time: cycle.arrivalTime,
              end_time: cycle.endTime,
              max_drivers: cycle.maxDrivers,
            };
          })
          : [],
      };
      setCourses((prev) => prev.map((c) => (c.id === editingCourse.id ? updatedCourse : c)));
      // 5APIの全再取得を毎回待たず、落ち着いてから1回だけ（P3 遅延 refetch）
      scheduleBundleRefresh();
    } catch (e) {
      console.error(e);
      const reason = e instanceof Error ? e.message : "";
      setErrorState({
        title: "コースの保存に失敗しました",
        message:
          "サーバーでエラーが発生したため、コース情報を保存できませんでした。\n\n" +
          "入力内容（コース名の重複など）を確認し、もう一度保存してください。\n" +
          "同じエラーが続く場合は、システム管理者に連絡してください。",
        detail: reason || undefined,
      });
      throw e;
    } finally {
      saveInflightRef.current -= 1;
      setSaving(false);
    }
  };

  const groupOptions = (carrierId: string) => (courseGroups ?? []).filter((group) => group.carrier_id === carrierId).map((group) => ({ value: group.id, label: group.name }));

  const getDriversForCourse = (courseId: string) => {
    return drivers.filter((d) => driverHasCourse(d, courseId));
  };

  persistRef.current = persistCourseEdit;

  const focusCourseValidationField = (field: CourseSettingsValidationField) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const container = document.querySelector<HTMLElement>(`[data-course-validation-field="${field}"]`);
        const target = container?.querySelector<HTMLElement>("input, button");
        container?.scrollIntoView({ behavior: "smooth", block: "center" });
        target?.focus({ preventScroll: true });
      });
    });
  };

  /** 保留中・実行中の自動保存が完了してから編集モーダルを閉じる。 */
  const closeEditModal = async () => {
    if (closingEditModal) return;
    if (reportFieldsRef.current && !(await reportFieldsRef.current.save())) return;
    if (!editSettingsValid) {
      setEditValidationVisible(true);
      setEditModalTab("settings");
      setEditColorOpen(false);
      focusCourseValidationField(editSettingsErrors[0].field);
      return;
    }
    setClosingEditModal(true);
    const saved = await flushAutoSave();
    if (saved) {
      setShowEditModal(false);
      setEditingCourse(null);
    }
    setClosingEditModal(false);
  };

  const deleteCourse = async (courseId: string, name: string) => {
    if (!canWrite) return;
    setConfirmState({
      message: `${name} を削除しますか？\n関連するシフトや単価も削除されます。`,
      onConfirm: async () => {
        setSaving(true);
        try {
          await apiFetch(`/api/admin/courses/${courseId}`, {
            method: "DELETE",
          });
          setCourses((prev) => prev.filter((c) => c.id !== courseId));
          void refreshBundle(); // 削除したコースが復活しないように
        } catch (e) {
          console.error(e);
          const reason = e instanceof Error ? e.message : "";
          setErrorState({
            title: "コースの削除に失敗しました",
            message:
              "サーバーでエラーが発生したため、このコースを削除できませんでした。\n\n" +
              "このコースに紐付いたシフトやドライバーが原因の可能性があります。時間をおいて再度お試しいただくか、システム管理者に連絡してください。",
            detail: reason || undefined,
          });
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const setCourseArchived = (course: Course, archived: boolean) => {
    if (!canWrite) return;
    setConfirmState({
      message: archived
        ? `${course.name} をアーカイブしますか？\n通常のコース一覧と新しい割り当て候補から外れますが、過去の計算記録は残ります。`
        : `${course.name} を稼働中へ戻しますか？`,
      confirmLabel: archived ? "アーカイブ" : "稼働中に戻す",
      onConfirm: async () => {
        setSaving(true);
        try {
          await apiFetch(`/api/admin/courses/${course.id}`, {
            method: "PUT",
            body: JSON.stringify({ archived }),
          });
          const archivedAt = archived ? new Date().toISOString() : null;
          setCourses((prev) => prev.map((item) => item.id === course.id
            ? { ...item, archived_at: archivedAt }
            : item));
          setShowEditModal(false);
          setEditingCourse(null);
          void refreshBundle();
        } catch (e) {
          setErrorState({
            title: archived ? "アーカイブに失敗しました" : "アーカイブ解除に失敗しました",
            message: "時間をおいて再度お試しください。",
            detail: e instanceof Error ? e.message : undefined,
          });
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const renderCourseRow = (course: Course, group: { key: string; courses: Course[] }) => {
    const assignedDrivers = getDriversForCourse(course.id);
    const counterpartyName = course.counterparty_invoice_address_id
      ? invoiceAddresses.find((address) => address.id === course.counterparty_invoice_address_id)?.name ?? "未設定"
      : "未設定";
    const isDragOver = dragOverId === course.id;
    return (
      <div
        key={course.id}
        onMouseEnter={() => onCourseRowHoverStart(course.id)}
        onMouseLeave={onCourseRowHoverEnd}
        onTouchStart={() => onCourseRowHoverStart(course.id)}
        onClick={() => canWrite && openEditCourse(course)}
        role={canWrite ? "button" : undefined}
        tabIndex={canWrite ? 0 : undefined}
        onKeyDown={(e) => {
          if (canWrite && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            openEditCourse(course);
          }
        }}
        onDragOver={(e) => {
          if (!draggingId || !group.courses.some((c) => c.id === draggingId)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setDragOverId(course.id);
        }}
        onDragLeave={() => setDragOverId(null)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverId(null);
          if (!canWrite || !draggingId) return;
          reorderWithinGroup(group.courses, draggingId, course.id);
          setDraggingId(null);
        }}
        className={`bg-white rounded-lg border border-slate-200 p-4 border-l-4 transition-all ${canWrite ? "cursor-pointer hover:border-slate-300 hover:shadow-sm active:bg-slate-50" : ""
          } ${isDragOver ? "ring-2 ring-slate-400 ring-offset-2" : ""}`}
        style={{ borderLeftColor: course.color }}
      >
        <div className="flex items-center justify-between gap-3">
          {canWrite && !course.archived_at && !reordering && (
            <div
              draggable
              onClick={(e) => e.stopPropagation()}
              onDragStart={(e) => {
                e.stopPropagation();
                e.dataTransfer.effectAllowed = "move";
                setDraggingId(course.id);
              }}
              onDragEnd={() => {
                setDraggingId(null);
                setDragOverId(null);
              }}
              className="shrink-0 -m-2 flex h-11 w-9 items-center justify-center text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing touch-none"
              title="ドラッグして並べ替え"
              aria-label="ドラッグして並べ替え"
            >
              <FontAwesomeIcon icon={faGripVertical} className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="font-medium text-slate-900">{course.name}</h3>
              {course.archived_at ? (
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">アーカイブ済み</span>
              ) : null}
              {/* 便を使うコースだけ、どんな便があるかを見出しに出す */}
              {course.uses_cycles &&
                (course.course_cycles ?? []).map((cy) => (
                  <span
                    key={cy.id}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                  >
                    {cycleLabel({ cycleNo: cy.cycle_no, label: cy.label })}
                  </span>
                ))}
            </div>
            <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
              <FontAwesomeIcon icon={faBuilding} className="h-3 w-3 shrink-0 text-slate-300" />
              <span className="shrink-0 text-slate-400">取引先</span>
              <span className="truncate font-medium text-slate-600" title={counterpartyName}>{counterpartyName}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {assignedDrivers.length > 0 ? (
                assignedDrivers.map((d) => (
                  <span key={d.id} className="px-2 py-0.5 bg-slate-100 text-slate-600 text-xs rounded">
                    {getDisplayName(d)}
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-400">担当ドライバー未設定</span>
              )}
              {canWrite && !course.archived_at && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openAssign(course);
                  }}
                  className="rounded border border-dashed border-slate-300 px-2 py-0.5 text-xs text-slate-500 hover:border-slate-400 hover:text-slate-700 transition-colors"
                >
                  担当を選ぶ
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-4 h-4 rounded-full shrink-0" style={{ backgroundColor: course.color }} />
            {canWrite && (
              <span className="hidden sm:inline text-[11px] text-slate-400">編集・単価</span>
            )}
            {canWrite && <FontAwesomeIcon icon={faChevronRight} className="w-3.5 h-3.5 text-slate-300" />}
          </div>
        </div>
      </div>
    );
  };

  return (
    <AdminLayout>
      <div className="w-full">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-xl font-bold text-slate-900">コース管理</h1>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="default" onClick={() => setShowArchivedCourses((value) => !value)}>
              {showArchivedCourses ? "稼働中のコース" : "アーカイブ"}
            </Button>
          {canWrite && !showArchivedCourses && (
            <Button variant="default" size="default" disabled={!!bundleError || isInitialLoading} onClick={() => setShowModal(true)}>
              <FontAwesomeIcon icon={faPlus} className="w-3.5 h-3.5" />
              新規追加
            </Button>
          )}
          </div>
        </div>

        {bundleError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <span>コースを読み込めませんでした。</span>
            <button type="button" className="min-h-11 underline" onClick={() => void refreshBundle()}>再読み込み</button>
          </div>
        ) : loading ? (
          <div className="space-y-2">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="bg-white rounded border border-slate-200 p-4 border-l-4 border-l-slate-200">
                <div className="flex items-center justify-between">
                  <div>
                    <Skeleton className="h-4 w-24 mb-1.5" />
                    <Skeleton className="h-5 w-32" />
                  </div>
                  <Skeleton className="w-5 h-5 rounded-full shrink-0" />
                </div>
              </div>
            ))}
          </div>
        ) : carrierGroups.length === 0 ? (
          <p className="text-sm text-slate-400">コースがまだありません。「新規追加」から作成してください。</p>
        ) : (
          <div className="space-y-6">
            {visibleGroups.length > 0 && (
              <div role="group" aria-label="区分で絞り込み" className="flex flex-wrap gap-1.5">
                {[{ id: "", name: "すべて" }, ...visibleGroups].map((group) => (
                  <button key={group.id} type="button" aria-pressed={activeGroupId === group.id} onClick={() => setGroupFilter(group.id)}
                    className={`min-h-11 max-w-full truncate rounded-lg border px-3.5 text-sm font-medium transition-colors sm:min-h-9 ${activeGroupId === group.id
                      ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                    {group.name}
                  </button>
                ))}
              </div>
            )}
            {carrierGroups.map((group) => {
              const carrier = carriers.find((item) => item.id === group.key);
              const ownGroups = (courseGroups ?? []).filter((item) => item.carrier_id === group.key);
              const editable = canWrite && !showArchivedCourses && courseGroups !== null && !!carrier;
              return (
              <section key={group.key}>
                <div className="flex min-h-9 items-center gap-2 mb-2 px-0.5">
                  <FontAwesomeIcon icon={carrierIcon(group.code)} className="w-4 h-4 text-slate-500" />
                  <h2 className="text-sm font-semibold text-slate-700">{group.name}</h2>
                  <span className="text-xs text-slate-400">{group.courses.length}コース</span>
                  {editable && !activeGroupId && (
                    <Button type="button" variant="ghost" size="sm" className="ml-auto h-11 text-slate-500 sm:h-8" onClick={() => setGroupEditor({ carrier, group: null })}>
                      <FontAwesomeIcon icon={faPlus} className="w-3 h-3" />区分
                    </Button>
                  )}
                </div>
                <div className="space-y-4">
                  {splitByGroup(group.courses, ownGroups).filter((section) => section.courses.length > 0 || (editable && !activeGroupId)).map((section) => (
                    <div key={section.group?.id ?? NO_CARRIER_KEY}>
                      {ownGroups.length > 0 && (
                        <div className="mb-1.5 flex min-h-9 items-center gap-2 px-0.5">
                          <h3 className="min-w-0 truncate text-xs font-semibold text-slate-600">{section.group?.name ?? "区分なし"}</h3>
                          <span className="shrink-0 text-xs text-slate-400">{section.courses.length}コース</span>
                          {editable && section.group && (
                            <button type="button" aria-label={`${section.group.name}を編集`} onClick={() => setGroupEditor({ carrier, group: section.group })}
                              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 sm:size-9">
                              <FontAwesomeIcon icon={faPen} className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                      <div className="space-y-2">
                        {section.courses.map((course) => renderCourseRow(course, { key: group.key, courses: section.courses }))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              );
            })}
          </div>
        )}
      </div>

      {groupEditor && (
        <CourseGroupModal key={groupEditor.group?.id ?? "new"} carrier={groupEditor.carrier} group={groupEditor.group}
          courses={courses.filter((course) => !course.archived_at && course.carrier_id === groupEditor.carrier.id)
            .map((course) => ({ ...course, carrier_name: groupEditor.carrier.name }))}
          onClose={() => setGroupEditor(null)} onSaved={refreshBundle} />
      )}

      {/* 担当ドライバーの割当モーダル（コース側からの導線） */}
      {assignTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => !assignSaving && setAssignTarget(null)}
        >
          <div
            className="bg-white rounded-lg shadow-lg w-full max-w-md max-h-[90vh] overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 pt-5 pb-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">担当ドライバー</h2>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: assignTarget.color }} />
                {assignTarget.name}
              </p>
            </div>
            <div className="px-5 py-4 space-y-3">
              {drivers.length === 0 ? (
                <p className="text-sm text-slate-400">ドライバーを取得できませんでした（名簿の閲覧権限が必要です）。</p>
              ) : (
                <>
                  <input
                    type="text"
                    value={assignQuery}
                    onChange={(e) => setAssignQuery(e.target.value)}
                    placeholder="名前で絞り込み"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm focus:border-slate-400 focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {drivers
                      .filter((d) => {
                        const q = assignQuery.trim();
                        if (!q) return true;
                        return `${d.name}${d.display_name ?? ""}`.includes(q);
                      })
                      .map((d) => {
                        const on = assignSelected.includes(d.id);
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() =>
                              setAssignSelected((prev) =>
                                prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                              )
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-medium transition-colors ${
                              on
                                ? "border-slate-800 bg-slate-800 text-white"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                            }`}
                          >
                            {on && <FontAwesomeIcon icon={faCheck} className="h-3 w-3" />}
                            {getDisplayName(d)}
                          </button>
                        );
                      })}
                  </div>
                </>
              )}
            </div>
            <div className="px-5 py-3 flex justify-end gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                disabled={assignSaving}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={saveAssign}
                disabled={assignSaving}
                className="px-4 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {assignSaving ? "保存中..." : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 新規コース追加モーダル */}
      {showModal && canWrite && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setShowModal(false)}>
          <div className="bg-white rounded-lg shadow-lg w-full max-w-6xl max-h-[95vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-slate-900 mb-4">新規コース追加</h2>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-4">
              {/* 列1: 基本情報＋請求関連・人数・色 */}
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">キャリア</label>
                  <CustomSelect
                    options={carriers.map((c) => ({ value: c.id, label: c.name }))}
                    value={newCourse.carrierId}
                    onChange={(v) => setNewCourse((f) => ({ ...f, carrierId: v, groupId: "" }))}
                    clearable={false}
                    size="md"
                  />
                </div>
                {groupOptions(newCourse.carrierId).length > 0 && (
                  <div>
                    <label className="block text-sm font-medium text-slate-600 mb-1">区分</label>
                    <CustomSelect ariaLabel="区分" options={[{ value: "", label: "なし" }, ...groupOptions(newCourse.carrierId)]} value={newCourse.groupId}
                      onChange={(v) => setNewCourse((f) => ({ ...f, groupId: v }))} clearable={false} size="md" />
                  </div>
                )}
                {/* 時間に関する設定を1箇所に集約（時間帯=分類 / 標準時間=実時刻。役割は別物） */}
                <div className="rounded-lg border border-slate-200 p-3 space-y-3">
                  <p className="text-sm font-semibold text-slate-700">時間</p>
                  <div>
                    <label className="block text-sm font-medium text-slate-600 mb-1">時間帯</label>
                    <CustomSelect
                      options={[
                        { value: "", label: "終日（指定なし）" },
                        ...slots.map((s) => ({ value: s.id, label: slotOptionLabel(s) })),
                      ]}
                      value={newCourse.slotId}
                      onChange={(v) => setNewCourse((f) => ({ ...f, slotId: v }))}
                      clearable={false}
                      size="md"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">コース名</label>
                  <input
                    type="text"
                    value={newCourse.name}
                    onChange={(e) => setNewCourse((f) => ({ ...f, name: e.target.value }))}
                    placeholder="例: 横大路（キャリアは上で選択）"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                  <p className="mt-1 text-xs text-slate-500">キャリアはグループで表示されるため、コース名に「ヤマト」「Amazon」を含める必要はありません。</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">略記（集計・シフト表示用）</label>
                  <input
                    type="text"
                    value={newCourse.summary_title}
                    onChange={(e) => setNewCourse((f) => ({ ...f, summary_title: e.target.value }))}
                    placeholder="例: 横大路、ミッドナイト"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">取引先（請求先）</label>
                  <CustomSelect
                    options={[
                      { value: "", label: "未設定" },
                      ...invoiceAddresses.map((a) => ({ value: a.id, label: a.name })),
                    ]}
                    value={newCourse.counterparty_invoice_address_id}
                    onChange={(v) => setNewCourse((f) => ({ ...f, counterparty_invoice_address_id: v }))}
                    clearable={false}
                    size="md"
                    disabled={invoiceAddresses.length === 0}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">いつもの1日の人数</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={newCourse.max_drivers}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, "");
                      setNewCourse((f) => ({ ...f, max_drivers: v }));
                    }}
                    placeholder="2"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-600 mb-2">色</label>
                  <div className="flex flex-wrap gap-2 mb-2">
                    {COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewCourse((f) => ({ ...f, color: c }))}
                        className={`w-7 h-7 rounded-full border-2 transition-all ${newCourse.color === c ? "border-slate-900 scale-110" : "border-transparent"
                          }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-xs text-slate-500">または</span>
                    <input
                      type="color"
                      value={newCourse.color}
                      onChange={(e) => setNewCourse((f) => ({ ...f, color: e.target.value }))}
                      className="w-9 h-9 rounded border border-slate-200 cursor-pointer p-0.5 bg-white"
                      title="好きな色を選択"
                    />
                    <span className="text-xs text-slate-500">好きな色を選択</span>
                  </div>
                </div>
              </div>

              {/* 列2: 日額リース＋単価設定 */}
              <div className="min-w-0 space-y-4 lg:border-l lg:border-slate-100 lg:pl-6">
                {canViewPricing && <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">日額リース代（円/稼働日）</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={newCourse.daily_lease}
                    onChange={(e) => setNewCourse((f) => ({ ...f, daily_lease: e.target.value.replace(/\D/g, "") }))}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>}
                {canViewPricing && <div className="pt-2 border-t border-slate-100">
                  <CourseRateEditor
                    ref={createBillingRef}
                    courseId={null}
                    carrierId={newCourse.carrierId || null}
                    compact
                    onError={(msg) => setErrorState({ title: "単価設定", message: msg })}
                  />
                </div>}
              </div>
            </div>

            <div className="flex justify-end gap-2 mt-6">
              <button
                onClick={() => setShowModal(false)}
                className="px-3 py-1.5 text-sm text-slate-600 hover:text-slate-800 transition-colors"
              >
                キャンセル
              </button>
              <button
                onClick={addCourse}
                disabled={saving || !newCourse.name.trim()}
                className="px-4 py-1.5 bg-slate-800 text-white text-sm font-medium rounded hover:bg-slate-700 disabled:opacity-50 transition-colors"
              >
                {saving ? "追加中..." : "追加"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* コース編集モーダル（横長2カラム・単価設定統合） */}
      {showEditModal && editingCourse && canWrite && (
        <div
          className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => void closeEditModal()}
        >
          <div className="flex h-[92vh] w-[calc(100vw-2rem)] max-w-[1280px] flex-col overflow-hidden rounded-2xl bg-white p-5 shadow-2xl lg:w-[88vw] xl:w-[72vw]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex shrink-0 items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                <FontAwesomeIcon icon={carrierIcon(carriers.find((carrier) => carrier.id === editForm.carrierId)?.code ?? null)} className="h-5 w-5" />
              </div>
              <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: editForm.color }} />
              <div className="min-w-0 flex-1" data-course-validation-field="name">
                <input
                  id="edit-course-name"
                  type="text"
                  value={editForm.name}
                  onChange={(event) => setEditForm((form) => ({ ...form, name: event.target.value }))}
                  placeholder="コース名"
                  aria-label="コース名"
                  aria-invalid={Boolean(editErrorFor("name")) || undefined}
                  aria-describedby={editErrorFor("name") ? "edit-course-name-error" : undefined}
                  className={`w-full max-w-2xl rounded-md border bg-transparent px-1 py-0.5 text-lg font-semibold text-slate-900 outline-none transition-colors ${editErrorFor("name") ? "border-red-400 bg-red-50/60 focus:border-red-500 focus:ring-2 focus:ring-red-100" : "border-transparent hover:border-slate-200 focus:border-amber-400 focus:bg-amber-50/40"}`}
                />
                <div className="text-xs text-slate-500">{carriers.find((carrier) => carrier.id === editForm.carrierId)?.name ?? "キャリア未設定"}</div>
                {editErrorFor("name") && <p id="edit-course-name-error" className="mt-1 text-xs font-medium text-red-600">{editErrorFor("name")?.message}</p>}
              </div>
            </div>
            <div className="mb-4 flex shrink-0 gap-1 border-b border-slate-200">
              {([
                ["settings", "コース設定", faGear],
                ["pricing", "単価設定", faCoins],
                ["reportFields", "日報設定", faListCheck],
              ] as const).filter(([key]) => key !== "pricing" || canViewPricing).map(([key, label, icon]) => (
                <button key={key} type="button" onClick={async () => { if (reportFieldsRef.current && !(await reportFieldsRef.current.save())) return; setEditModalTab(key); }}
                  className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-xs sm:px-4 sm:text-sm font-medium transition-colors ${editModalTab === key ? "border-amber-500 text-amber-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
                  <span className="hidden sm:inline-flex"><FontAwesomeIcon icon={icon} className="h-3.5 w-3.5" /></span>
                  {label}
                  {key === "settings" && editValidationVisible && editSettingsErrors.length > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                      {editSettingsErrors.length}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <div className="mx-auto w-full">
              {editModalTab === "settings" && (
                <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(270px,0.75fr)_48px_minmax(0,1.45fr)] xl:gap-x-0 xl:gap-y-5">
                  {editValidationVisible && editSettingsErrors.length > 0 && (
                    <div role="alert" className="col-span-full flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-800">
                      <FontAwesomeIcon icon={faCircleExclamation} className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                      <div className="min-w-0">
                        <p className="text-sm font-bold">保存する前にコース設定を確認してください</p>
                        <ul className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                          {editSettingsErrors.map((error) => (
                            <li key={error.field}>
                              <button type="button" onClick={() => focusCourseValidationField(error.field)} className="text-left font-medium underline decoration-red-300 underline-offset-2 hover:text-red-950 focus:outline-none focus:ring-2 focus:ring-red-300">
                                {error.message}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                  <section ref={basicSectionRef} className="rounded-2xl border border-slate-200 bg-slate-50/45 p-5 sm:p-6" aria-labelledby="course-basic-heading">
                    <div className="mb-5 flex items-start justify-between gap-4">
                      <div>
                        <h2 id="course-basic-heading" className="text-base font-bold text-slate-900">基本情報</h2>
                        <p className="mt-1 text-xs text-slate-400">すべての運行サイクルに共通</p>
                      </div>
                      <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold tracking-wide text-slate-500">コース共通</span>
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-500">キャリア</label>
                        <CustomSelect options={carriers.map((c) => ({ value: c.id, label: c.name }))} value={editForm.carrierId}
                          onChange={(value) => setEditForm((form) => value === form.carrierId ? form : { ...form, carrierId: value, groupId: "" })} clearable={false} size="md" />
                      </div>
                      {groupOptions(editForm.carrierId).length > 0 && (
                        <div>
                          <label className="mb-1.5 block text-xs font-medium text-slate-500">区分</label>
                          <CustomSelect ariaLabel="区分" options={[{ value: "", label: "なし" }, ...groupOptions(editForm.carrierId)]} value={editForm.groupId}
                            onChange={(value) => setEditForm((form) => ({ ...form, groupId: value }))} clearable={false} size="md" />
                        </div>
                      )}
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-500">取引先（請求先）</label>
                        <CustomSelect options={[{ value: "", label: "未設定" }, ...invoiceAddresses.map((address) => ({ value: address.id, label: address.name }))]}
                          value={editForm.counterparty_invoice_address_id}
                          onChange={(value) => setEditForm((form) => ({ ...form, counterparty_invoice_address_id: value }))}
                          clearable={false} size="md" disabled={invoiceAddresses.length === 0} />
                      </div>
                      <label className="block">
                        <span className="mb-1.5 block text-xs font-medium text-slate-500">略記（集計・シフト表示用）</span>
                        <input type="text" value={editForm.summary_title}
                          onChange={(event) => setEditForm((form) => ({ ...form, summary_title: event.target.value }))}
                          placeholder="例: 横大路、ミッドナイト"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100" />
                        <span className="mt-1.5 block text-[11px] text-slate-400">未入力の場合はコース名を表示します。</span>
                      </label>
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-slate-500">時間帯</label>
                        <CustomSelect options={[{ value: "", label: "終日（指定なし）" }, ...slots.map((slot) => ({ value: slot.id, label: slotOptionLabel(slot) }))]}
                          value={editForm.slotId} onChange={(value) => setEditForm((form) => ({ ...form, slotId: value }))}
                          clearable={false} size="md" />
                      </div>

                      <div className="border-t border-slate-200 pt-4">
                        <div className="grid grid-cols-[minmax(0,1fr)_minmax(150px,0.9fr)] gap-3">
                          <label className="block" data-course-validation-field="maxDrivers">
                            <span className="mb-1.5 block text-xs font-medium text-slate-500">いつもの1日の人数</span>
                            <DigitInput value={editForm.max_drivers === "" ? null : Number(editForm.max_drivers)} allowEmpty
                              onValueChange={(value) => setEditForm((form) => ({ ...form, max_drivers: value == null ? "" : String(value) }))}
                              placeholder="2" ariaLabel="いつもの1日の人数" id="edit-course-max-drivers"
                              ariaInvalid={Boolean(editErrorFor("maxDrivers"))}
                              ariaDescribedBy={editErrorFor("maxDrivers") ? "edit-course-max-drivers-error" : undefined}
                              className={`w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition ${editErrorFor("maxDrivers") ? "border-red-400 focus:border-red-500 focus:ring-2 focus:ring-red-100" : "border-slate-200 focus:border-amber-400 focus:ring-2 focus:ring-amber-100"}`} />
                            {editErrorFor("maxDrivers") && <span id="edit-course-max-drivers-error" className="mt-1.5 block text-[11px] font-medium text-red-600">{editErrorFor("maxDrivers")?.message}</span>}
                          </label>
                          <div className="relative">
                            <span className="mb-1.5 block text-xs font-medium text-slate-500">色</span>
                            <button type="button" onClick={() => setEditColorOpen((open) => !open)} aria-expanded={editColorOpen} aria-label="コース色を選択"
                              className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-amber-200">
                              <span className="h-7 w-7 shrink-0 rounded-md border border-slate-300 shadow-inner" style={{ backgroundColor: editForm.color }} />
                              <span className="min-w-0 flex-1 truncate">色を選択</span>
                              <FontAwesomeIcon icon={faPalette} className="h-3 w-3 text-slate-400" />
                            </button>
                            {editColorOpen && (
                              <div className="absolute right-0 top-[calc(100%+8px)] z-30 w-60 rounded-xl border border-slate-200 bg-white p-3 shadow-xl shadow-slate-300/40">
                                <div className="grid grid-cols-5 gap-2" role="group" aria-label="コース色">
                                  <span className="col-span-5 mb-0.5 text-[10px] font-semibold text-slate-400">おすすめの色</span>
                                  {COLORS.map((color) => (
                                    <button key={color} type="button" aria-label={`色 ${color}`} aria-pressed={editForm.color === color}
                                      onClick={() => { setEditForm((form) => ({ ...form, color })); setEditColorOpen(false); }}
                                      className={`h-7 w-7 rounded-full border-2 transition hover:scale-110 focus:outline-none focus:ring-2 focus:ring-amber-300 ${editForm.color === color ? "border-slate-900" : "border-transparent"}`}
                                      style={{ backgroundColor: color }} />
                                  ))}
                                </div>
                                <label className="mt-3 flex cursor-pointer items-center gap-2 border-t border-slate-100 pt-3 text-xs font-medium text-slate-600">
                                  <input type="color" value={editForm.color} onChange={(event) => setEditForm((form) => ({ ...form, color: event.target.value }))}
                                    aria-label="好きな色を選択" className="h-8 w-10 cursor-pointer rounded-md border border-slate-200 bg-white p-1" />
                                  <span className="min-w-0 flex-1">好きな色を選択</span>
                                  <span className="font-mono text-[10px] uppercase text-slate-400">{editForm.color}</span>
                                </label>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>

                  <CourseFlowConnector sourceRef={basicSectionRef} targetRef={operationSectionRef}
                    targetKeys={editUsesCycles ? editCycles.map((cycle) => cycle.key) : ["standard"]} usesCycles={editUsesCycles} />

                  <div data-course-validation-field="cycles" className={editErrorFor("cycles") ? "rounded-2xl ring-2 ring-red-300 ring-offset-2" : undefined}>
                    <CourseCyclesEditor usesCycles={editUsesCycles} cycles={editCycles} disabled={!canWrite}
                      onUsesCyclesChange={setEditUsesCycles} onCyclesChange={setEditCycles} sectionRef={operationSectionRef}
                      courseTimes={
                      <div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          {([[
                            "meeting_time", "集合",
                          ], ["arrival_time", "開始"], ["end_time", "終了目安"]] as const).map(([key, label]) => (
                            <div key={key}>
                              <span className="mb-1.5 block text-xs font-medium text-slate-500">{label}</span>
                              <CourseTimeField value={editForm[key] || null}
                                onChange={(value) => setEditForm((form) => ({ ...form, [key]: value ?? "" }))}
                                ariaLabel={`標準運行の${label}時刻`} />
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_112px] gap-3">
                          <label className="block min-w-0">
                            <span className="mb-1.5 block text-xs font-medium text-slate-500">集合場所</span>
                            <input type="text" value={editForm.meeting_place}
                              onChange={(event) => setEditForm((form) => ({ ...form, meeting_place: event.target.value }))}
                              placeholder="集合場所"
                              className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100" />
                          </label>
                          <label className="block">
                            <span className="mb-1.5 block text-xs font-medium text-slate-500">人数</span>
                            <DigitInput value={editForm.max_drivers === "" ? null : Number(editForm.max_drivers)} allowEmpty
                              onValueChange={(value) => setEditForm((form) => ({ ...form, max_drivers: value == null ? "" : String(value) }))}
                              placeholder="人数" ariaLabel="標準運行の人数"
                              className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100" />
                          </label>
                        </div>
                      </div>
                      } />
                    {editErrorFor("cycles") && <p className="mt-2 text-xs font-medium text-red-600">{editErrorFor("cycles")?.message}</p>}
                  </div>
                </div>
              )}

              {/* 列2: 日額リース＋単価設定 */}
              {editModalTab === "pricing" && <div className="space-y-4">
                {canViewPricing && <div>
                  <label className="block text-sm font-medium text-slate-600 mb-1">日額リース代（円/稼働日）</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={editForm.daily_lease}
                    onChange={(e) => setEditForm((f) => ({ ...f, daily_lease: e.target.value.replace(/\D/g, "") }))}
                    placeholder="0"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>}
                {canViewPricing && <div className="pt-2 border-t border-slate-100">
                  <CourseRateEditor
                    ref={billingRef}
                    courseId={editingCourse.id}
                    usesCycles={editUsesCycles}
                    cycles={editCycles}
                    onDirty={() => setEditBillingRevision((revision) => revision + 1)}
                    onError={(msg) => setErrorState({ title: "単価設定", message: msg })}
                  />
                </div>}
              </div>}

              {/* 日報で使う入力項目（コース／便ごと） */}
              {editModalTab === "reportFields" && (
                <CourseReportFieldsEditor
                  ref={reportFieldsRef}
                  courseId={editingCourse.id}
                  onError={(msg) => setErrorState({ title: "日報項目", message: msg })}
                  disabled={!canWrite}
                />
              )}
            </div>
            </div>

            <div className="mt-3 flex shrink-0 flex-col items-stretch gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center justify-between gap-2 sm:justify-start">
                <button
                  onClick={() => setCourseArchived(editingCourse, !editingCourse.archived_at)}
                  className="rounded border border-slate-300 px-4 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-50"
                >
                  {editingCourse.archived_at ? "稼働中に戻す" : "アーカイブ"}
                </button>
                <button
                  onClick={() => {
                    deleteCourse(editingCourse.id, editingCourse.name);
                    setShowEditModal(false);
                    setEditingCourse(null);
                  }}
                  className="px-4 py-2 text-sm text-red-600 border border-red-300 rounded hover:bg-red-50 transition-colors"
                >
                  削除
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <span hidden={editModalTab === "reportFields"} className={`text-xs ${autoSave === "error" || (editValidationVisible && !editSettingsValid) ? "text-red-600" : "text-slate-400"}`} aria-live="polite">
                  {editValidationVisible && !editSettingsValid
                    ? "入力内容を確認してください"
                    : saving || autoSave === "saving"
                    ? "保存中…"
                    : autoSave === "saved"
                      ? "自動保存しました"
                      : autoSave === "error"
                        ? "保存に失敗しました"
                        : "変更は自動保存されます"}
                </span>
                <button
                  onClick={() => void closeEditModal()}
                  disabled={saving || closingEditModal}
                  aria-busy={closingEditModal || undefined}
                  className="min-h-11 shrink-0 whitespace-nowrap px-4 py-1.5 bg-slate-800 text-white text-sm font-medium rounded hover:bg-slate-700 disabled:opacity-50 transition-colors"
                >
                  保存して閉じる
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmState}
        message={confirmState?.message ?? ""}
        onConfirm={confirmState?.onConfirm ?? (() => { })}
        onClose={() => setConfirmState(null)}
        confirmLabel={confirmState?.confirmLabel ?? "削除"}
      />
      <ErrorDialog
        open={!!errorState}
        title={errorState?.title}
        message={errorState?.message ?? ""}
        detail={errorState?.detail}
        onClose={() => setErrorState(null)}
      />
    </AdminLayout>
  );
}
