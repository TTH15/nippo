import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { PhotoCaptureTask } from "@repo/core/logic/photoCapturePolicy";
import type { ParkingCandidate } from "../parkingCandidate";
import { AppIcon } from "./AppIcon";
import { ExtraPhotoFields } from "./ExtraPhotoFields";
import { ParkingSpot, type ParkingSpotPlace, type ParkingSpotValue } from "./ParkingSpot";

type Props = {
  message: string | null; tasksError: boolean; busy: boolean; meterTaken: boolean;
  /** 現在地を取れなかったときに選んでもらう登録車庫。null は現在地を使えるとき */
  places: ParkingSpotPlace[] | null;
  /** 登録車庫ではない場所の名前 */
  placeName: string; onPlaceName: (value: string) => void;
  stopped: ParkingCandidate | null; spot: ParkingSpotValue | null; onSpot: (value: ParkingSpotValue) => void;
  tasks: PhotoCaptureTask[]; captured: Record<string, boolean>;
  onMeter: () => void; onExtra: (task: PhotoCaptureTask) => void; onSubmit: () => void; onClose: () => void;
};
/** 駐車の記録シートの中身。撮影・送信は呼び出し側が行う。 */
export function ParkingRecord({ message, tasksError, busy, meterTaken, places, placeName, onPlaceName, stopped, spot, onSpot, tasks, captured, onMeter, onExtra, onSubmit, onClose }: Props) {
  return <>
    <View className="flex-row items-center justify-between"><Text className="text-xl font-bold text-brand-900">駐車の記録</Text><Pressable accessibilityRole="button" onPress={onClose} className="min-h-11 px-3 justify-center"><Text className="text-brand-600">閉じる</Text></Pressable></View>
    {message && <Text accessibilityRole="alert" className="text-red-700">{message}</Text>}
    {tasksError && <Text accessibilityRole="alert" className="text-red-700">撮影項目を読み込めませんでした。画面を開き直してください。</Text>}
    {(stopped || places) && <ParkingSpot candidate={stopped} places={places} placeName={placeName} onPlaceName={onPlaceName} value={spot} onChange={onSpot} />}
    <Pressable accessibilityRole="button" onPress={onMeter} disabled={busy} className="min-h-14 flex-row items-center gap-3 rounded-xl border border-brand-200 bg-white px-4 py-3"><AppIcon name={meterTaken ? "circle-check" : "camera"} size={17} color="#454c56" iconStyle="solid" /><Text className="flex-1 text-brand-900 font-medium">メーター</Text><Text className="text-brand-500 text-[12px]">{meterTaken ? "撮影済み・撮り直す" : "必須"}</Text></Pressable>
    <ExtraPhotoFields tasks={tasks} captured={captured} busy={busy} onCapture={onExtra} />
    <Pressable accessibilityRole="button" onPress={onSubmit} disabled={busy || !meterTaken || !spot || (spot === "other" && !placeName.trim()) || tasksError} className="min-h-14 items-center justify-center rounded-xl bg-accent-500 px-4 disabled:opacity-50">{busy ? <ActivityIndicator size="small" color="#15181c" /> : <Text className="text-brand-900 font-semibold">駐車を記録して業務終了</Text>}</Pressable>
  </>;
}
