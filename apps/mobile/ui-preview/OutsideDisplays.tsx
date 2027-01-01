import { useEffect } from "react";
import { Alert } from "react-native";
import { apiFetch } from "@repo/core/api";
import type { MeShift } from "@repo/core/types";
import { onAppLink } from "../src/appLinks";
import type { WorkSession } from "../src/api/work";
import { setShiftWidget } from "../src/widgets/ShiftWidget";
import { addDays, jstDate, shiftTimeline } from "../src/widgets/shiftDays";
import { syncWorkDisplay } from "../src/workDisplay";
import { previewHomeCourse } from "./home-course";
import { previewVehicle } from "./vehicle";
if (!__DEV__) throw new Error("画面確認モードは開発専用です");

// ロック画面の表示とウィジェットは本体のコード。予定と業務の状態だけが架空。
export function OutsideDisplays() {
  useEffect(() => {
    const today = jstDate(Date.now());
    const shift = (date: string, more: Partial<MeShift> = {}): MeShift => ({ shift_date: date, course_name: "中央", course_color: previewHomeCourse.color, slot: 1, meeting_time: "07:30", meeting_place: "中央配送センター 東側入口", vehicle: { ...previewVehicle, manufacturer: null, brand: null } as MeShift["vehicle"], ...more });
    setShiftWidget(shiftTimeline([shift(today), shift(today, { course_name: "西", course_color: "#95713C", slot: 2, meeting_time: "17:00", meeting_place: "西京センター", vehicle: null }), shift(addDays(today, 1))], Date.now()));
    const sync = () => void apiFetch<{ open: WorkSession | null }>("/api/work/today").then(t => syncWorkDisplay(t.open)).catch(error => console.warn("[表示]", error));
    const timer = setInterval(sync, 2000);
    const off = onAppLink(link => Alert.alert("開く先", link.to === "finish" ? "駐車を記録して業務終了" : link.to === "shifts" ? "シフト" : "ホーム"));
    return () => { clearInterval(timer); off(); };
  }, []);
  return null;
}
