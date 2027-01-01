import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { apiFetch } from "@repo/core/api";
import type { SubmitVehicle } from "@repo/core/types";
import { fetchToday, type WorkSession } from "./api/work";
import { reconcileVehicleTracking } from "./backgroundVehicleLocation";
import { planParkingNotice } from "./parkingNotice";
import { syncWorkDisplay } from "./workDisplay";
import { refreshShiftWidget } from "./widgets/shiftWidgetSync";

// 稼働セッション（出退勤）の状態をアプリ全体で共有する。
// 業務ホーム（WorkScreen）だけでなく、他画面下部の「稼働中ミニバー」（Spotify 型業務中モード）
// からも参照するため、WorkScreen ローカルから Context に昇格した。
type WorkSessionValue = {
  /** 進行中のセッション（なければ null） */
  open: WorkSession | null;
  /** 点検写真は送信済みで、駐車の記録だけが残っている */
  awaitingParking: boolean;
  /** 今日のセッション一覧（終了済みを含む） */
  todaySessions: WorkSession[];
  /** fetchToday の読み込み中フラグ（初回＋reload 中） */
  loading: boolean;
  /** fetchToday の失敗メッセージ（ホームの警告欄に表示する） */
  loadError: string | null;
  /** 車両一覧（稼働中のプレート表示・QR退避ルートの候補に使う） */
  vehicles: SubmitVehicle[];
  reload: () => Promise<void>;
};

const WorkSessionCtx = createContext<WorkSessionValue | null>(null);

export function WorkSessionProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<WorkSession | null>(null);
  const [awaitingParking, setAwaitingParking] = useState(false);
  const [todaySessions, setTodaySessions] = useState<WorkSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [linked, setVehicles] = useState<SubmitVehicle[]>([]);
  const [openVehicle, setOpenVehicle] = useState<SubmitVehicle | null>(null);
  const vehicles = openVehicle && !linked.some(v => v.id === openVehicle.id) ? [...linked, openVehicle] : linked;

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const t = await fetchToday();
      setOpen(t.open);
      setOpenVehicle(t.openVehicle ?? null);
      setAwaitingParking(!!t.open && t.awaitingParking === true);
      setTodaySessions(t.today ?? []);
      // 位置情報を許可していない人にも、記録忘れは知らせる
      if (t.open?.purpose === "work" && t.parkingNotice) void planParkingNotice(t.open.id, t.parkingNotice).catch(() => {});
      void syncWorkDisplay(t.open).catch(() => {});
      void reconcileVehicleTracking(t.open?.purpose === "work" ? t.open.id : null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "通信に失敗しました");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    apiFetch<{ vehicles: SubmitVehicle[] }>("/api/reports/vehicles")
      .then((d) => setVehicles(d.vehicles ?? []))
      .catch(() => setVehicles([]));
  }, [reload]);

  // アプリの外の表示（ロック画面・ウィジェット）は、開くたびに合わせる。操作中の画面は読み直さない。
  useEffect(() => {
    void refreshShiftWidget().catch(() => {});
    let last = Date.now();
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active" || Date.now() - last < 60_000) return;
      last = Date.now();
      void fetchToday().then(t => syncWorkDisplay(t.open)).catch(() => {});
      void refreshShiftWidget().catch(() => {});
    });
    return () => subscription.remove();
  }, []);

  return (
    <WorkSessionCtx.Provider value={{ open, awaitingParking, todaySessions, loading, loadError, vehicles, reload }}>
      {children}
    </WorkSessionCtx.Provider>
  );
}

export function useWorkSession(): WorkSessionValue {
  const v = useContext(WorkSessionCtx);
  if (!v) throw new Error("useWorkSession must be used within <WorkSessionProvider>");
  return v;
}
