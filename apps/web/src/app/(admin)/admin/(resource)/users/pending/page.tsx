"use client";

import { useCallback, useEffect, useRef, useState, useId, type ReactNode } from "react";
import useSWR from "swr";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faXmark, faUserPlus, faIdCard, faCopy, faLink, faWandMagicSparkles, faChevronDown } from "@fortawesome/free-solid-svg-icons";
import { AdminLayout } from "@/lib/components/AdminLayout";
import { SmoothCollapse } from "@/lib/components/SmoothCollapse";
import { Skeleton } from "@/lib/components/Skeleton";
import { ConfirmDialog } from "@/lib/components/ConfirmDialog";
import { ErrorDialog } from "@/lib/components/ErrorDialog";
import { apiFetch, getStoredDriver } from "@/lib/api";
import { swrFetcher } from "@/lib/swr";
import { getCompany } from "@/config/companies";
import { hasCapability } from "@/lib/capabilities";
import { CoursePicker } from "@/lib/components/CoursePicker";

// ============================================================
// ドライバーの参加・承認（Phase 7b → §2-1a 承認1回統合）。
// 単回招待リンクの発行（モーダル）と、承認待ち（status='pending'）の承認/却下。
// 参加の入口は個別リンク一本（共有 join_code の UI は 2026-08-02 撤去。API は互換のため残置）。
// 申請者は web ウィザードで KYC（免許・顔・住所・口座）まで提出してくるため、
// 承認モーダルで免許/顔を目視のうえ、承認1回で active 化＋本人確認（kyc_verified_at）まで行う
// （PUT /api/admin/users/[id] → POST verify-kyc）。KYC 未提出のまま承認した場合は
// 従来どおり「本人確認待ち」リストに現れる（移行中の既存ドライバーも同リスト）。
// ============================================================

type Course = { id: string; name: string; color: string; carrier_name?: string | null; group_name?: string | null };
type PendingDriver = {
  id: string;
  name: string;
  nameKana?: string;
  phone: string | null;
  status: string;
  created_at: string | null;
  faceUrl?: string | null;
  hasLicensePhoto?: boolean;
  hasFacePhoto?: boolean;
  kycComplete?: boolean;
};
type KycDriver = { id: string; name: string; nameKana?: string; created_at: string | null };
type Invite = {
  id: string;
  name: string;
  token: string;
  createdAt: string;
  expiresAt: string;
  status: "active" | "used" | "expired" | "revoked";
};
type KycDetail = {
  name: string;
  nameKana: string;
  phone: string;
  licenseUrl: string | null;
  faceUrl: string | null;
  licenseExpiry: string;
  dob: string;
  postalCode: string;
  address: string;
  addressMatchesLicense: boolean | null;
  bankName: string;
  bankNo: string;
  bankHolder: string;
};

// 住所の本人申告表示（true=免許記載と同一 / false=異なる=目視で要注意 / null=未申告）。
const addressAttestation = (v: boolean | null) =>
  v === null ? null : v ? (
    <span className="text-[11px] text-slate-400">免許記載と同一（本人申告）</span>
  ) : (
    <span className="text-[11px] font-medium text-amber-700">免許記載と異なる（本人申告・要確認）</span>
  );

// "YYYY-MM-DD" → 1999年3月30日。人が読む日付にハイフン表記を出さない（UI規約）。
// 「年月日」の単位は小さく薄くして数字を主役にする。
function DateJP({ value }: { value: string }) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return <>{value || "—"}</>;
  // 単位の後ろにマージンを置き、1999年 / 3月 / 30日 のかたまりを離して読みやすくする。
  const unit = "text-[11px] text-slate-400 ml-px mr-1.5";
  return (
    <>
      {Number(m[1])}
      <span className={unit}>年</span>
      {Number(m[2])}
      <span className={unit}>月</span>
      {Number(m[3])}
      <span className="text-[11px] text-slate-400 ml-px">日</span>
    </>
  );
}

// E.164（+81…）を国内表記（0始まり）に。携帯（0X0 の11桁）は 3-4-4 で区切る。
const formatPhoneJP = (p: string): string => {
  const digits = p.replace(/^\+81/, "0").replace(/\D/g, "");
  if (!digits) return "—";
  if (/^0[5789]0\d{8}$/.test(digits)) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  return digits;
};

// 詳細1項目: ラベルは小さく中身の左上、中身は左揃え。
function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-[11px] text-slate-400 mb-0.5">{label}</p>
      <p className="text-sm text-slate-900">{children}</p>
    </div>
  );
}

// AI 照合（KYC 承認支援）: 免許証写真を読み取り、申告内容との一致/不一致を表示する。
// 実行は明示ボタン（開くたびの自動実行はしない＝コスト・レイテンシ制御）。判定は参考情報。
type KycCheckResult = {
  isDriversLicense: boolean;
  checks: Array<{
    key: "name" | "dob" | "expiry" | "address";
    label: string;
    application: string;
    extracted: string;
    verdict: "match" | "partial" | "mismatch" | "unknown";
  }>;
  warnings: string[];
};

const VERDICT_BADGE: Record<KycCheckResult["checks"][number]["verdict"], { label: string; cls: string }> = {
  match: { label: "一致", cls: "bg-emerald-50 text-emerald-700" },
  partial: { label: "概ね一致", cls: "bg-amber-50 text-amber-700" },
  mismatch: { label: "不一致", cls: "bg-rose-50 text-rose-700" },
  unknown: { label: "未確認", cls: "bg-slate-100 text-slate-500" },
};

function KycAiCheck({ driverId }: { driverId: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<KycCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await apiFetch<KycCheckResult>(`/api/admin/users/${driverId}/kyc-check`, { method: "POST" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI 照合に失敗しました");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400">AI 照合（免許証の記載と申請内容）</p>
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
        >
          <FontAwesomeIcon icon={faWandMagicSparkles} className="h-3 w-3" />
          {busy ? "照合中..." : result ? "もう一度照合" : "AIで照合する"}
        </button>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {result && !result.isDriversLicense && (
        <p className="text-xs font-medium text-amber-700 bg-amber-50 rounded px-2 py-1.5">
          提出された画像が運転免許証ではない可能性があります
        </p>
      )}
      {result?.isDriversLicense && (
        <div className="space-y-1">
          {result.checks.map((c) => (
            <div key={c.key} className="flex items-center gap-2 text-xs">
              <span className="w-16 text-slate-500">{c.label}</span>
              <span className={`px-1.5 py-0.5 rounded font-medium ${VERDICT_BADGE[c.verdict].cls}`}>
                {VERDICT_BADGE[c.verdict].label}
              </span>
              {c.verdict !== "match" && c.extracted && (
                <span className="text-slate-600 min-w-0 truncate">免許証: {c.extracted}</span>
              )}
            </div>
          ))}
        </div>
      )}
      {result && result.warnings.length > 0 && (
        <div className="space-y-0.5">
          {result.warnings.map((w, i) => (
            <p key={i} className="text-[11px] text-slate-400">・{w}</p>
          ))}
        </div>
      )}
      {result && (
        <p className="text-[11px] text-slate-400">AI の読み取りは参考情報です。最終確認は写真の目視で行ってください。</p>
      )}
    </div>
  );
}

// 承認待ち一覧のスケルトン。実際の行（丸アバター／氏名・フリガナ＋申請日／状態バッジ／
// 承認・却下ボタン）と同じ骨格・同じ寸法で組み、読み込み後にレイアウトが動かないようにする。
function PendingListSkeleton({ canWrite }: { canWrite: boolean }) {
  return (
    <ul className="divide-y divide-slate-100">
      {[0, 1].map((i) => (
        <li key={i} className="py-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:flex sm:justify-between">
          <Skeleton className="w-14 h-14 rounded-full shrink-0" />
          <div className="min-w-0 flex-1">
            <Skeleton className="h-4 w-32 mb-1.5" />
            <Skeleton className="h-3 w-44" />
            <Skeleton className="h-4 w-24 mt-1.5 rounded" />
          </div>
          {canWrite && (
            <div className="col-start-2 flex items-center gap-2 shrink-0">
              <Skeleton className="h-7 w-16 rounded" />
              <Skeleton className="h-7 w-16 rounded" />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

// KYC 詳細の読み込み中スケルトン（出す内容は決まっているのでレイアウトを先に見せる）。
function KycDetailSkeleton() {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {[0, 1].map((i) => (
          <div key={i}>
            <Skeleton className="h-3 w-12 mb-1" />
            <Skeleton className="w-full aspect-[4/3] rounded" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i}>
            <Skeleton className="h-3 w-16 mb-1.5" />
            <Skeleton className="h-4 w-28" />
          </div>
        ))}
        <div className="col-span-2">
          <Skeleton className="h-3 w-16 mb-1.5" />
          <Skeleton className="h-4 w-full max-w-sm" />
        </div>
      </div>
    </>
  );
}

// KYC 詳細（免許・顔写真＋申告内容）。本人確認モーダルと承認モーダルで共用。
// 写真はクリックで全画面拡大（免許の細かい文字を読むため）。
function KycDetailView({ detail, onZoom }: { detail: KycDetail; onZoom: (src: string, alt: string) => void }) {
  return (
    <>
      {/* 写真は同一サイズ（4:3 トリミング）で並べる。原寸確認はクリックの拡大表示で行う */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-[11px] text-slate-400 mb-1">免許証</p>
          {detail.licenseUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={detail.licenseUrl}
              alt="免許証"
              onClick={() => onZoom(detail.licenseUrl!, "免許証")}
              title="クリックで拡大"
              className="w-full aspect-[4/3] object-cover rounded border border-slate-200 cursor-zoom-in transition-opacity hover:opacity-90"
            />
          ) : (
            <p className="text-xs text-slate-400">未提出</p>
          )}
        </div>
        <div>
          <p className="text-[11px] text-slate-400 mb-1">顔写真</p>
          {detail.faceUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={detail.faceUrl}
              alt="顔写真"
              onClick={() => onZoom(detail.faceUrl!, "顔写真")}
              title="クリックで拡大"
              className="w-full aspect-[4/3] object-cover rounded border border-slate-200 cursor-zoom-in transition-opacity hover:opacity-90"
            />
          ) : (
            <p className="text-xs text-slate-400">未提出</p>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <DetailField label="氏名">{detail.name || "—"}</DetailField>
        <DetailField label="フリガナ">{detail.nameKana || "—"}</DetailField>
        <DetailField label="生年月日"><DateJP value={detail.dob} /></DetailField>
        <DetailField label="免許有効期限"><DateJP value={detail.licenseExpiry} /></DetailField>
        <DetailField label="電話番号">{formatPhoneJP(detail.phone)}</DetailField>
        {detail.bankName && (
          <DetailField label="口座">
            {detail.bankName} / {detail.bankNo} / {detail.bankHolder}
          </DetailField>
        )}
        <div className="col-span-2">
          <DetailField label="住所">
            <span className="block text-xs text-slate-500 mb-0.5">〒{detail.postalCode}</span>
            {/* 空白入りで提出された住所（番地と建物名の区切り想定）はそこで改行する。
                空白なしの長い住所は CJK の自然折返しに任せる */}
            {(detail.address.trim() ? detail.address.trim().split(/\s+/) : ["—"]).map((line, i) => (
              <span key={i} className="block">
                {line}
              </span>
            ))}
          </DetailField>
          {addressAttestation(detail.addressMatchesLicense) && (
            <div className="mt-0.5">{addressAttestation(detail.addressMatchesLicense)}</div>
          )}
        </div>
      </div>
    </>
  );
}

export default function PendingApprovalPage() {
  const [canWrite, setCanWrite] = useState(false);
  const [companyCode, setCompanyCode] = useState<string>(getCompany(process.env.NEXT_PUBLIC_COMPANY_CODE).code || "");
  // 招待リンクの発行UIはモーダルに退避（主役は承認待ちリスト）。
  const [inviteModalOpen, setInviteModalOpen] = useState(false);

  useEffect(() => {
    const d = getStoredDriver();
    setCanWrite(hasCapability("can_approve_members"));
    if (d?.companyCode) setCompanyCode(d.companyCode);
  }, []);

  // 単回招待リンク（参加の唯一の入口・§2-1a）。共有参加コードの UI は 2026-08-02 撤去
  //（運用は個別リンク一本。/join?code= と join-code API は既存導線互換のため残置）。
  const { data: invitesRes, mutate: mutateInvites } = useSWR<{ invites: Invite[] }>(
    "/api/admin/invites",
    swrFetcher,
    { revalidateOnFocus: false },
  );
  const invites = (invitesRes?.invites ?? []).filter(i => i.status === "active");
  const inviteHistory = (invitesRes?.invites ?? []).filter(i => i.status !== "active");
  const [showInviteHistory, setShowInviteHistory] = useState(false);
  const inviteHistoryId = useId();
  const [inviteName, setInviteName] = useState("");
  const [inviteCreating, setInviteCreating] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  const inviteUrlOf = (token: string) =>
    typeof window === "undefined" ? "" : `${window.location.origin}/join?invite=${token}`;

  const createInvite = async () => {
    setInviteCreating(true);
    try {
      const res = await apiFetch<{ invite: Invite }>("/api/admin/invites", {
        method: "POST",
        body: JSON.stringify({ name: inviteName.trim() }),
      });
      setInviteName("");
      // POST の返り値でキャッシュを直接更新し、一覧へ即時反映する（再取得の往復を待たない）。
      await mutateInvites(
        (prev) => ({ invites: [res.invite, ...(prev?.invites ?? [])] }),
        { revalidate: false },
      );
    } catch (e) {
      setErrorState({ title: "招待の発行に失敗しました", message: e instanceof Error ? e.message : "不明なエラー" });
    } finally {
      setInviteCreating(false);
    }
  };

  const copyInviteLink = async (inv: Invite) => {
    try {
      await navigator.clipboard.writeText(inviteUrlOf(inv.token));
      setCopiedInviteId(inv.id);
      setTimeout(() => setCopiedInviteId((prev) => (prev === inv.id ? null : prev)), 1500);
    } catch {
      // クリップボード不可の環境では無視
    }
  };

  const revokeInvite = async (inv: Invite) => {
    try {
      await apiFetch(`/api/admin/invites/${inv.id}`, { method: "DELETE" });
      // 失効した招待も履歴へ残し、再取得後と表示を揃える。
      await mutateInvites(
        (prev) => ({ invites: (prev?.invites ?? []).map(i => i.id === inv.id ? { ...i, status: "revoked" as const } : i) }),
        { revalidate: false },
      );
    } catch (e) {
      setErrorState({ title: "失効に失敗しました", message: e instanceof Error ? e.message : "不明なエラー" });
    }
  };

  const { data: pendingRes, isLoading, mutate: mutatePending } = useSWR<{ drivers: PendingDriver[]; total: number }>(
    "/api/admin/users?status=pending&limit=100",
    swrFetcher,
    { revalidateOnFocus: false },
  );
  const { data: coursesRes } = useSWR<{ courses: Course[] }>(
    "/api/admin/courses",
    swrFetcher,
    { revalidateOnFocus: false, dedupingInterval: 30 * 60 * 1000 },
  );
  const { data: kycRes, mutate: mutateKyc } = useSWR<{ drivers: KycDriver[]; total: number }>(
    "/api/admin/users?stage=kyc",
    swrFetcher,
    { revalidateOnFocus: false },
  );
  const courses = coursesRes?.courses ?? [];
  const pending = pendingRes?.drivers ?? [];
  const kycList = kycRes?.drivers ?? [];

  const [confirmReject, setConfirmReject] = useState<PendingDriver | null>(null);
  const [approveTarget, setApproveTarget] = useState<PendingDriver | null>(null);
  const [approveForm, setApproveForm] = useState({ driverNumber: "", officeCode: "", courseIds: [] as string[] });
  const [saving, setSaving] = useState(false);
  const [errorState, setErrorState] = useState<{ title: string; message: string } | null>(null);
  const [kycTarget, setKycTarget] = useState<KycDriver | null>(null);
  const [kycDetail, setKycDetail] = useState<KycDetail | null>(null);
  const [kycLoading, setKycLoading] = useState(false);
  const [confirmKycReject, setConfirmKycReject] = useState<KycDriver | null>(null);
  // 承認モーダル内の KYC レビュー（承認1回統合）。can_view_pii が無い場合は null のまま。
  const [approveKyc, setApproveKyc] = useState<KycDetail | null>(null);
  const [approveKycLoading, setApproveKycLoading] = useState(false);
  // 拡大表示（免許の細かい文字を読むためのライトボックス）
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string } | null>(null);
  useEffect(() => {
    if (!zoomImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomImage(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomImage]);
  // 承認待ち一覧の時点で KYC 詳細を裏で取得しておき、モーダルを即表示する。
  // 署名URLは10分で失効するため、開くときに裏で取り直す（stale-while-revalidate）。
  const kycCacheRef = useRef<Map<string, KycDetail>>(new Map());

  const fetchKyc = useCallback(async (driverId: string): Promise<KycDetail | null> => {
    try {
      const detail = await apiFetch<KycDetail>(`/api/admin/users/${driverId}/kyc`);
      kycCacheRef.current.set(driverId, detail);
      return detail;
    } catch {
      return null;
    }
  }, []);

  const openApprove = (d: PendingDriver) => {
    setApproveForm({ driverNumber: "", officeCode: "", courseIds: [] });
    setApproveTarget(d);
    // KYC（免許/顔）を提出済みなら、承認モーダル内で目視レビューできるよう取得する。
    // 閲覧には can_view_pii が必要（無いロールはレビューなしの active 化のみ）。
    if (!((d.hasLicensePhoto || d.hasFacePhoto) && hasCapability("can_view_pii"))) {
      setApproveKyc(null);
      return;
    }
    const cached = kycCacheRef.current.get(d.id) ?? null;
    setApproveKyc(cached);
    setApproveKycLoading(!cached);
    // キャッシュがあっても署名URLの失効に備えて取り直す（表示は先に出す）。
    fetchKyc(d.id)
      .then((fresh) => {
        if (fresh) setApproveKyc((prev) => (prev === cached || prev === null ? fresh : prev));
      })
      .finally(() => setApproveKycLoading(false));
  };

  const submitApprove = async () => {
    if (!approveTarget) return;
    const num = approveForm.driverNumber.replace(/\D/g, "");
    const office = approveForm.officeCode.replace(/\D/g, "");
    if (num.length !== 6) {
      setErrorState({ title: "入力エラー", message: "ドライバー番号は6桁の数字で入力してください" });
      return;
    }
    if (office.length !== 6) {
      setErrorState({ title: "入力エラー", message: "事業所コードは6桁の数字で入力してください" });
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/admin/users/${approveTarget.id}`, {
        method: "PUT",
        body: JSON.stringify({
          status: "active",
          driverCode: `${companyCode}${num}`.toUpperCase(),
          officeCode: office,
          courseIds: approveForm.courseIds,
        }),
      });
      // 承認1回統合: 免許と顔をこのモーダルで目視済みなら、そのまま本人確認まで完了させる。
      // 失敗しても active 化は成立しており「本人確認待ち」リストで拾えるため、エラーは通知のみ。
      if (approveKyc?.licenseUrl && approveKyc?.faceUrl) {
        try {
          await apiFetch(`/api/admin/users/${approveTarget.id}/verify-kyc`, {
            method: "POST",
            body: JSON.stringify({ action: "approve" }),
          });
        } catch (e) {
          setErrorState({
            title: "本人確認の記録に失敗しました",
            message: `参加は承認済みです。「本人確認待ち」から本人確認をやり直してください。（${e instanceof Error ? e.message : "不明なエラー"}）`,
          });
        }
      }
      setApproveTarget(null);
      setApproveKyc(null);
      await Promise.all([mutatePending(), mutateKyc()]);
    } catch (e) {
      setErrorState({ title: "承認に失敗しました", message: e instanceof Error ? e.message : "不明なエラー" });
    } finally {
      setSaving(false);
    }
  };

  const reject = async (d: PendingDriver) => {
    try {
      await apiFetch(`/api/admin/users/${d.id}`, {
        method: "PUT",
        body: JSON.stringify({ status: "rejected" }),
      });
      await mutatePending();
    } catch (e) {
      setErrorState({ title: "却下に失敗しました", message: e instanceof Error ? e.message : "不明なエラー" });
    }
  };

  const toggleCourse = (cid: string) =>
    setApproveForm((f) => ({
      ...f,
      courseIds: f.courseIds.includes(cid) ? f.courseIds.filter((id) => id !== cid) : [...f.courseIds, cid],
    }));

  const openKycReview = async (d: KycDriver) => {
    setKycTarget(d);
    const cached = kycCacheRef.current.get(d.id) ?? null;
    setKycDetail(cached);
    setKycLoading(!cached);
    const fresh = await fetchKyc(d.id);
    if (fresh) setKycDetail(fresh);
    else if (!cached) {
      setErrorState({ title: "取得に失敗しました", message: "本人確認情報を取得できませんでした" });
      setKycTarget(null);
    }
    setKycLoading(false);
  };

  // 一覧が出そろった時点で KYC 詳細を裏で先読みし、承認モーダルを待ち時間なしで開けるようにする。
  // 直列に流して同時リクエストを増やさない（署名URL発行はサーバー側で往復するため）。
  useEffect(() => {
    if (!hasCapability("can_view_pii")) return;
    const targets = [
      ...pending.filter((d) => d.hasLicensePhoto || d.hasFacePhoto).map((d) => d.id),
      ...kycList.map((d) => d.id),
    ].filter((id) => !kycCacheRef.current.has(id));
    if (targets.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const id of targets) {
        if (cancelled) return;
        await fetchKyc(id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pending, kycList, fetchKyc]);

  const verifyKyc = async (action: "approve" | "reject") => {
    if (!kycTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/admin/users/${kycTarget.id}/verify-kyc`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      setKycTarget(null);
      setKycDetail(null);
      await mutateKyc();
    } catch (e) {
      setErrorState({ title: action === "approve" ? "本承認に失敗しました" : "却下に失敗しました", message: e instanceof Error ? e.message : "不明なエラー" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="max-w-3xl mx-auto p-4 space-y-6">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <FontAwesomeIcon icon={faUserPlus} className="h-5 w-5 text-slate-700" />
            <h1 className="text-lg font-bold text-slate-900">ドライバーの参加・承認</h1>
          </div>
          {/* 招待の発行は右上に小さく。主役は下の承認待ちリスト */}
          <button
            type="button"
            onClick={() => { setShowInviteHistory(false); setInviteModalOpen(true); }}
            className="inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
          >
            <FontAwesomeIcon icon={faLink} className="h-3 w-3" />
            招待リンク
          </button>
        </div>

        {/* 承認待ち */}
        <section className="bg-white rounded-lg border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">
            承認待ち{pendingRes ? `（${pending.length}）` : ""}
          </h2>
          {isLoading ? (
            <PendingListSkeleton canWrite={canWrite} />
          ) : pending.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">承認待ちの申請はありません</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {pending.map((d) => (
                <li key={d.id} className="py-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:flex sm:justify-between">
                  {/* 提出済みの顔写真をアバター表示（対面済みの運営が「誰か」を直感できるように） */}
                  {d.faceUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={d.faceUrl}
                      alt={`${d.name} の顔写真`}
                      className="w-14 h-14 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-base font-bold text-slate-400 shrink-0">
                      {d.name.charAt(0)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900 truncate">{d.name}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {d.nameKana || "フリガナ未登録"}
                      {d.created_at ? `　${new Date(d.created_at).toLocaleDateString("ja-JP")} 申請` : ""}
                    </p>
                    <span
                      className={`inline-block mt-1 px-1.5 py-0.5 rounded text-[11px] font-medium ${
                        d.kycComplete
                          ? "bg-emerald-50 text-emerald-700"
                          : d.hasLicensePhoto || d.hasFacePhoto
                            ? "bg-amber-50 text-amber-700"
                            : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {d.kycComplete ? "本登録 提出済み" : d.hasLicensePhoto || d.hasFacePhoto ? "本登録 入力中" : "本登録 未提出"}
                    </span>
                  </div>
                  {canWrite && (
                    <div className="col-start-2 flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openApprove(d)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                      >
                        <FontAwesomeIcon icon={faCheck} className="h-3 w-3" />
                        承認
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReject(d)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
                      >
                        <FontAwesomeIcon icon={faXmark} className="h-3 w-3" />
                        却下
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 本人確認待ち（本承認）。承認1回統合後は「KYC未提出のまま承認した」場合だけ使う
            フォールバックのため、対象がいるときのみ表示する */}
        {kycList.length > 0 && (
        <section className="bg-white rounded-lg border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-900 mb-1">
            本人確認待ち{kycRes ? `（${kycList.length}）` : ""}
          </h2>
          <p className="text-xs text-slate-500 mb-3">
            本登録（免許証・顔写真）を提出したドライバーです。免許・顔を確認して本承認してください。
          </p>
          <ul className="divide-y divide-slate-100">
            {kycList.map((d) => (
              <li key={d.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{d.name}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {d.nameKana || "フリガナ未登録"}
                    {d.created_at ? `　${new Date(d.created_at).toLocaleDateString("ja-JP")} 申請` : ""}
                  </p>
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => openKycReview(d)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 transition-colors"
                  >
                    <FontAwesomeIcon icon={faIdCard} className="h-3 w-3" />
                    確認
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
        )}
      </div>

      {/* 招待リンクのモーダル（発行は右上ボタンから。参加の入口は個別リンク一本） */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setInviteModalOpen(false)}>
          <div className="bg-white rounded-lg shadow-lg w-full max-w-lg max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 pt-5 pb-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">招待リンク（1人につき1回）</h2>
              <button type="button" onClick={() => setInviteModalOpen(false)} className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800">
                閉じる
              </button>
            </div>
            <div className="px-5 py-4">
        <section>
          <p className="text-xs text-slate-500 mb-3">リンクは1回限り・有効期限7日。</p>
          {canWrite && (
            <div className="flex gap-2 mb-3">
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                className="flex-1 min-w-0 py-2 px-3 text-sm rounded-lg border border-slate-200 focus:border-slate-400 focus:outline-none"
                placeholder="宛先メモ（任意・管理用。本人には表示されません）"
              />
              <button
                type="button"
                onClick={createInvite}
                disabled={inviteCreating}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                <FontAwesomeIcon icon={faUserPlus} className="h-3.5 w-3.5" />
                {inviteCreating ? "発行中..." : "リンクを発行"}
              </button>
            </div>
          )}
          {invites.length === 0 ? (
            <p className="text-sm text-slate-400 py-3 text-center">有効な招待はありません</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {invites.map((inv) => (
                <li key={inv.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900 truncate">{inv.name || "（メモなし）"}</p>
                    <p className="text-xs text-slate-500">
                      {`有効 ・ ${new Date(inv.expiresAt).toLocaleDateString("ja-JP")} まで`}
                    </p>
                  </div>
                  {inv.status === "active" && (
                    <div className="flex items-center gap-2 shrink-0">
                      {/* コピーはアイコンのみ。コピー済みはチェックを緑にして遷移を見せる */}
                      <button
                        type="button"
                        onClick={() => copyInviteLink(inv)}
                        title="リンクをコピー"
                        aria-label="リンクをコピー"
                        className={`inline-flex items-center justify-center w-8 h-8 rounded border transition-all duration-300 ease-out ${
                          copiedInviteId === inv.id
                            ? "border-emerald-300 bg-emerald-50 text-emerald-600 scale-105"
                            : "border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <FontAwesomeIcon
                          icon={copiedInviteId === inv.id ? faCheck : faCopy}
                          className="h-3.5 w-3.5 transition-transform duration-300 ease-out"
                        />
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => revokeInvite(inv)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border border-slate-200 text-slate-500 hover:bg-slate-50 transition-colors"
                        >
                          <FontAwesomeIcon icon={faXmark} className="h-3 w-3" />
                          失効
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {inviteHistory.length > 0 && <div className="mt-3 border-t border-slate-200 pt-2">
            <button type="button" onClick={() => setShowInviteHistory(open => !open)} aria-expanded={showInviteHistory} aria-controls={inviteHistoryId}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 text-xs font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
              履歴（{inviteHistory.length}件）
              <FontAwesomeIcon icon={faChevronDown} className={`size-3 transition-transform motion-reduce:transition-none ${showInviteHistory ? "rotate-180" : ""}`}/>
            </button>
            <SmoothCollapse id={inviteHistoryId} open={showInviteHistory}>
              <ul aria-label="招待履歴" className="divide-y divide-slate-100">
                {inviteHistory.map(inv => <li key={inv.id} className="flex items-start justify-between gap-3 px-2 py-3">
                  <div className="min-w-0">
                    <p className="break-words text-sm text-slate-700">{inv.name || "（メモなし）"}</p>
                    <p className="mt-1 text-xs text-slate-500">発行日 {new Date(inv.createdAt).toLocaleDateString("ja-JP")}</p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-500">{inv.status === "expired" ? "期限切れ" : inv.status === "used" ? "使用済み" : "失効済み"}</span>
                </li>)}
              </ul>
            </SmoothCollapse>
          </div>}
        </section>
            </div>
          </div>
        </div>
      )}

      {/* 本人確認モーダル */}
      {kycTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && setKycTarget(null)}>
          <div className="bg-white rounded-lg shadow-lg w-full max-w-lg max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 pt-5 pb-3 border-b border-slate-200">
              {/* 氏名は詳細グリッド（KycDetailView）に出るためヘッダーでは重複させない */}
              <h2 className="text-sm font-semibold text-slate-900">本人確認</h2>
            </div>
            <div className="px-5 py-4 space-y-4">
              {!kycDetail ? (
                <KycDetailSkeleton />
              ) : (
                <>
                  <KycDetailView detail={kycDetail} onZoom={(src, alt) => setZoomImage({ src, alt })} />
                  {kycDetail.licenseUrl && <KycAiCheck driverId={kycTarget.id} />}
                </>
              )}
            </div>
            {canWrite && (
              <div className="px-5 py-3 flex justify-end gap-2 border-t border-slate-100">
                <button type="button" onClick={() => setConfirmKycReject(kycTarget)} disabled={saving} className="px-3 py-1.5 text-xs text-red-600 hover:text-red-800">
                  却下
                </button>
                <button
                  type="button"
                  onClick={() => verifyKyc("approve")}
                  disabled={saving || !kycDetail}
                  className="px-4 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
                >
                  {saving ? "処理中..." : "本承認する"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 承認モーダル（KYC 目視レビュー＋driver_code 割り当て → 承認1回で完了） */}
      {approveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !saving && setApproveTarget(null)}>
          <div className="bg-white rounded-lg shadow-lg w-full max-w-md max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 pt-5 pb-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">参加を承認</h2>
              {/* 氏名・電話は詳細グリッドに出るため、KYC 未提出（グリッド無し）のときだけ補足する */}
              {!approveKyc && !approveKycLoading && (
                <p className="text-xs text-slate-500 mt-1">{approveTarget.name}</p>
              )}
            </div>
            <div className="px-5 py-4 space-y-4">
              {approveKycLoading && !approveKyc ? (
                <KycDetailSkeleton />
              ) : approveKyc ? (
                <div className="space-y-3">
                  <KycDetailView detail={approveKyc} onZoom={(src, alt) => setZoomImage({ src, alt })} />
                  {approveKyc.licenseUrl && <KycAiCheck driverId={approveTarget.id} />}
                  <hr className="border-slate-100" />
                </div>
              ) : (
                <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                  本登録（免許・顔写真）が未提出です。承認すると参加は有効になりますが、本人確認は提出後に「本人確認待ち」から行ってください。
                </p>
              )}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">ドライバー番号（6桁）</label>
                <div className="flex">
                  <span className="inline-flex items-center px-3 py-2 border border-r-0 border-slate-200 bg-slate-50 rounded-l-lg text-sm font-mono text-slate-600 select-none">
                    {companyCode}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={approveForm.driverNumber}
                    onChange={(e) => setApproveForm((f) => ({ ...f, driverNumber: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                    className="w-full font-mono py-2 px-3 border border-slate-200 rounded-r-lg focus:border-slate-400 focus:outline-none"
                    placeholder="123456"
                    autoFocus
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">事業所コード（6桁）</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={approveForm.officeCode}
                  onChange={(e) => setApproveForm((f) => ({ ...f, officeCode: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                  className="w-full font-mono py-2 px-3 border border-slate-200 rounded-lg focus:border-slate-400 focus:outline-none"
                  placeholder="000001"
                />
              </div>
              {courses.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">コース（任意）</label>
                  <CoursePicker courses={courses} selectedIds={approveForm.courseIds} onToggle={toggleCourse} />
                </div>
              )}
              <p className="text-xs text-slate-500">
                {approveKyc?.licenseUrl && approveKyc?.faceUrl
                  ? "承認するとドライバー番号を割り当て、本人確認（免許・顔の目視）まで完了します。本人はアプリをインストールしてすぐ業務を開始できます。"
                  : "承認するとドライバー番号を割り当てます。本人確認は本登録の提出後に「本人確認待ち」から行ってください。"}
              </p>
            </div>
            <div className="px-5 py-3 flex justify-end gap-2 border-t border-slate-100">
              <button type="button" onClick={() => setApproveTarget(null)} disabled={saving} className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800">
                キャンセル
              </button>
              <button
                type="button"
                onClick={submitApprove}
                disabled={saving}
                className="px-4 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {saving ? "承認中..." : approveKyc?.licenseUrl && approveKyc?.faceUrl ? "確認して承認" : "承認して有効化"}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmReject}
        title="申請を却下"
        message={confirmReject ? `${confirmReject.name} の参加申請を却下しますか？` : ""}
        confirmLabel="却下"
        onConfirm={() => {
          if (confirmReject) reject(confirmReject);
        }}
        onClose={() => setConfirmReject(null)}
      />
      <ConfirmDialog
        open={!!confirmKycReject}
        title="本人確認を却下"
        message={confirmKycReject ? `${confirmKycReject.name} を却下しますか？（申請は却下扱いになります）` : ""}
        confirmLabel="却下"
        onConfirm={() => verifyKyc("reject")}
        onClose={() => setConfirmKycReject(null)}
      />
      {/* 画像の拡大表示（免許の細かい文字を読むため）。クリック・Esc で閉じる */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 cursor-zoom-out"
          onClick={() => setZoomImage(null)}
          role="dialog"
          aria-label={`${zoomImage.alt}の拡大表示`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomImage.src}
            alt={zoomImage.alt}
            className="max-h-full max-w-full object-contain rounded shadow-2xl"
          />
          <button
            type="button"
            onClick={() => setZoomImage(null)}
            className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
            aria-label="閉じる"
          >
            <FontAwesomeIcon icon={faXmark} className="h-4 w-4" />
          </button>
        </div>
      )}

      <ErrorDialog
        open={!!errorState}
        title={errorState?.title ?? ""}
        message={errorState?.message ?? ""}
        onClose={() => setErrorState(null)}
      />
    </AdminLayout>
  );
}
