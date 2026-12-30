import { MeterQualityFeedback } from "./MeterQualityFeedback";
import { checkMeterPhoto, meterQualityCopy, type MeterGuide, type MeterPhotoAssessor, type MeterQualityState } from "../capture/meter-quality";
import { MeterGuideOutline, MeterGuidePicker } from "./MeterGuideOutline";
import { SideCaptureOverlay } from "./SideCaptureOverlay";
import { useCaptureRotation } from "../capture/useCaptureRotation";
import { useSideShot } from "../capture/useSideShot";
import { isSideAngle, isLandscapePhoto, type CaptureRotation } from "../capture/orientation";
import type { CaptureStep } from "../capture/steps";
import { useEffect, useRef, useState } from "react";
import { Alert, AppState, Modal, View, Text, Pressable, ActivityIndicator, Image, Platform, ScrollView, StatusBar } from "react-native";
import { CameraView, useCameraPermissions, type LensInfo } from "expo-camera";
import * as Haptics from "expo-haptics";
import { AppIcon } from "./AppIcon";
import { LicenseGuideOutline } from "./LicenseGuideOutline";
import type { InspectionAngle } from "../api/work";
import { CaptureActions } from "./CaptureActions";
import { CaptureStrip, type CaptureStripItem } from "./CaptureStrip";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VanGuideOutline } from "./VanGuideOutline";
import { VehiclePlate } from "./VehiclePlate";
import type { VehiclePlateData } from "@repo/core/types";
import { QrScanFrame } from "./QrScanFrame";
import { qrMotionTarget, type QrMotionTarget } from "../capture/qr-geometry";
import { canAutoAdvancePhoto, captureLenses, photoAssessmentMessage, type PhotoAssessment } from "../capture/camera-options";

// ============================================================
// 統一フルスクリーンキャプチャ（qr_flow v2.0 案A・2026-08-03）。
// QR →（安全確認）→ 車両点検 → メーター を1つの全画面カメラで一筆書きに行う。
// 従来は撮影UIが4種バラバラ（円形カメラ／メーター／点検／免許）で、
// 画面が切り替わるたびに操作の作法が変わっていた。ここに集約して、
//   ・カメラは1つだけ張りっぱなし（ステップ間で再マウントしない＝途切れない）
//   ・上部に進捗、中央にガイド枠、下部にシャッター、という配置を全ステップ共通
//   ・円（PunchButton）は「開始のトリガー＋状態アンカー」に徹する
// を満たす。撮影結果はまとめて返し、保存は呼び出し側（WorkScreen）が行う。
// ============================================================

export type { CaptureStep } from "../capture/steps";

export type InspectionShot = { angle: InspectionAngle; base64: string };
export type QrVerification = { ok: true; vehicle?: VehiclePlateData } | { ok: false; message: string };

export type CaptureResult = {
  qrData: string | null;
  meterValue: number | null;
  meterBase64: string | null;
  inspection: InspectionShot[];
  licenseBase64: string | null;
};

const ANGLES: readonly InspectionAngle[] = ["front", "right", "rear", "left"];
const ANGLE_LABEL: Record<InspectionAngle, string> = { front: "前", right: "右", rear: "後ろ", left: "左" };

export function CaptureFlow({
  visible,
  steps,
  headline,
  onQrScanned,
  onFallback,
  onComplete,
  onCancel,
  assessPhoto,
  assessMeterPhoto,
  allowSkipInspection = true,
}: {
  visible: boolean;
  /** 実行するステップ列（呼び出し側が出勤/退勤で組み替える） */
  steps: CaptureStep[];
  /** 上部に出す文脈（例: 稼働開始 / 業務終了） */
  headline: string;
  /** QR 読み取り時の照合結果。失敗理由はカメラ内で示す。 */
  onQrScanned: (data: string) => Promise<QrVerification>;
  /** 「QRが読めない」からの退避ルート */
  onFallback?: () => void;
  onComplete: (result: CaptureResult) => void;
  onCancel: () => void;
  /** 端末内の画質解析を接続する境界。未接続/失敗は合格とは扱わず、目視確認へ進む。 */
  /** 即時の写り確認。数値読取・承認と分離し、未接続は明示する。 */
  assessMeterPhoto?: MeterPhotoAssessor;
  assessPhoto?: (uri: string, angle: InspectionAngle | null) => Promise<PhotoAssessment | null>;
  allowSkipInspection?: boolean;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const insets = useSafeAreaInsets();
  const camRef = useRef<CameraView>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [qrStatus, setQrStatus] = useState<"searching" | "verifying" | "verified" | "rejected">("searching");
  const [qrMessage, setQrMessage] = useState("");
  const [qrVehicle, setQrVehicle] = useState<VehiclePlateData | null>(null);
  const [qrTarget, setQrTarget] = useState<QrMotionTarget | null>(null);
  const [qrTooSmall, setQrTooSmall] = useState(false);
  const cameraSize = useRef({ width: 0, height: 0 });
  const [flash, setFlash] = useState<"auto" | "off">("auto");
  const [lenses, setLenses] = useState<LensInfo[]>([]);
  const [wide, setWide] = useState(false);
  const [assessment, setAssessment] = useState<PhotoAssessment | null>(null);
  const [meterGuide, setMeterGuide] = useState<MeterGuide>("wide");
  const [meterQuality, setMeterQuality] = useState<MeterQualityState>({ status: "idle" });
  const generation = useRef(0), photoRevision = useRef(0), captureBusy = useRef(false);
  const shotHandled = useRef(false);
  const available = captureLenses(lenses);
  // 直近の撮影（確認して次へ進むまでの一時保持）
  const [shot, setShot] = useState<string | null>(null);
  const [angleIndex, setAngleIndex] = useState(0);
  const reviewRetake = useRef(false);
  const qrHandledRef = useRef(false);
  const resultRef = useRef<CaptureResult>({
    qrData: null,
    meterValue: null,
    meterBase64: null,
    inspection: [],
    licenseBase64: null,
  });

  useEffect(() => {
    if (!visible) return;
    generation.current++;
    setCameraReady(false); setCameraError(""); setFlash("auto"); setWide(false); setLenses([]); setAssessment(null); captureBusy.current = false;
    setMeterQuality({ status: "idle" });
    setStepIndex(0);
    setShot(null);
    shotHandled.current = false;
    setAngleIndex(0);
    reviewRetake.current = false;
    setBusy(false);
    setQrStatus("searching"); setQrMessage(""); setQrVehicle(null); setQrTarget(null); setQrTooSmall(false);
    qrHandledRef.current = false;
    resultRef.current = {
      qrData: null,
      meterValue: null,
      meterBase64: null,
      inspection: [],
      licenseBase64: null,
    };
    if (permission && !permission.granted && permission.canAskAgain) requestPermission();
    return () => { generation.current++; };
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = steps[stepIndex];
  const reviewing = stepIndex >= steps.length;
  useEffect(() => { setFlash(step === "meter" ? "off" : "auto"); }, [step, visible]);
  const isCameraStep = step === "qr" || step === "meter" || step === "inspection" || step === "license";
  const side = step === "inspection" && isSideAngle(ANGLES[angleIndex]);
  const sideLayout = side && permission?.granted;
  const sideShot = useSideShot(visible && step === "inspection", side && !shot ? ANGLES[angleIndex] as "left" | "right" : null, resultRef.current.inspection.some(value => value.angle === "front"));
  const orientation = useCaptureRotation(visible && side && !shot);
  const [manualRotation, setManualRotation] = useState<CaptureRotation>(null);
  const [shotRotation, setShotRotation] = useState<CaptureRotation>(null);
  const captureRotation = shot ? shotRotation : manualRotation ?? orientation.rotation;
  useEffect(() => { setManualRotation(null); setShotRotation(null); }, [step, angleIndex, visible]);


  const goNext = () => {
    photoRevision.current++;
    setShot(null);
    setAssessment(null); setWide(false); setCameraError("");
    if (reviewRetake.current) {
      reviewRetake.current = false;
      setStepIndex(steps.length);
      return;
    }
    if (stepIndex < steps.length - 1) {
      setStepIndex(stepIndex + 1);
    } else {
      setStepIndex(steps.length);
    }
  };

  const retakeFromReview = (target: "inspection" | "meter", angle?: InspectionAngle) => {
    const index = steps.indexOf(target);
    if (index < 0) return;
    reviewRetake.current = true;
    photoRevision.current++;
    setShot(null); setAssessment(null); setMeterQuality({ status: "idle" });
    if (angle) setAngleIndex(ANGLES.indexOf(angle));
    setStepIndex(index);
  };

  async function handleBarcodeScanned(data: string, cornerPoints: { x: number; y: number }[]) {
    if (qrHandledRef.current || busy || !cameraReady) return;
    const position = qrMotionTarget(cornerPoints, cameraSize.current.width, cameraSize.current.height);
    if (cornerPoints.length >= 4 && !position) { setQrTooSmall(true); return; }
    const token = generation.current;
    qrHandledRef.current = true;
    setQrTooSmall(false);
    void camRef.current?.pausePreview().catch(() => {});
    setQrTarget(position);
    setBusy(true);
    try {
      setQrStatus("verifying"); setQrMessage("");
      const result = await onQrScanned(data);
      if (generation.current !== token) return;
      if (result.ok) {
        setQrStatus("verified"); setQrVehicle(result.vehicle ?? null);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        resultRef.current.qrData = data;
        setTimeout(() => { if (generation.current === token) { void camRef.current?.resumePreview().catch(() => {}); goNext(); } }, 1050);
      } else {
        setQrStatus("rejected"); setQrMessage(result.message);
      }
    } catch {
      if (generation.current === token) { setQrStatus("rejected"); setQrMessage("通信できませんでした。もう一度お試しください。"); }
    } finally {
      if (generation.current === token) setBusy(false);
    }
  }

  const takeShot = async () => {
    if (!camRef.current || busy || captureBusy.current || !cameraReady || (side && (!captureRotation || sideShot.message))) return;
    if (step === "inspection" && ANGLES[angleIndex] === "front") sideShot.markFront();
    const token = generation.current;
    const revision = ++photoRevision.current;
    captureBusy.current = true; shotHandled.current = false; setCameraError(""); setAssessment(null); setMeterQuality({ status: "idle" });
    setBusy(true);
    try {
      const pic = await camRef.current.takePictureAsync({
        base64: true,
        quality: step === "meter" ? 0.6 : 0.5,
        skipProcessing: false,
      });
      if (generation.current !== token || photoRevision.current !== revision) return;
      if (side && pic && !isLandscapePhoto(pic.width, pic.height)) {
        setCameraError("写真が縦向きになりました。横向きのまま、もう一度撮影してください。");
        return;
      }
      if (pic?.base64) {
        setShotRotation(captureRotation);
        setShot(pic.base64);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        if (step === "meter") {
          setMeterQuality({ status: "checking" });
          const value = await checkMeterPhoto(pic.uri, meterGuide, assessMeterPhoto);
          if (generation.current === token && photoRevision.current === revision) setMeterQuality(value);
        } else if (assessPhoto && pic.uri) {
          const value = await assessPhoto(pic.uri, step === "inspection" ? ANGLES[angleIndex] : null).catch(() => null);
          if (generation.current === token && photoRevision.current === revision) setAssessment(value);
        }
      } else {
        setCameraError("撮影できませんでした。もう一度撮影してください。");
      }
    } catch {
      if (generation.current === token && photoRevision.current === revision) setCameraError("撮影できませんでした。もう一度撮影してください。");
    } finally {
      if (generation.current === token) { setBusy(false); captureBusy.current = false; }
    }
  };

  /** 撮影した1枚を確定して次へ（点検は4方向ぶん繰り返す） */
  const confirmShot = () => {
    if (!shot || busy || shotHandled.current) return;
    shotHandled.current = true;
    if (step === "meter") {
      resultRef.current.meterBase64 = shot;
      resultRef.current.meterValue = null; // 数値の採用は写真のサーバー解析・確認後に行う。
      goNext();
      return;
    }
    if (step === "license") {
      resultRef.current.licenseBase64 = shot;
      goNext();
      return;
    }
    if (step === "inspection") {
      resultRef.current.inspection = [
        ...resultRef.current.inspection.filter(value => value.angle !== ANGLES[angleIndex]),
        { angle: ANGLES[angleIndex], base64: shot },
      ];
      if (reviewRetake.current) { goNext(); return; }
      // 順番を変えて撮れるので、次はまだ撮っていない向きへ進む
      const next = ANGLES.findIndex(angle => !resultRef.current.inspection.some(value => value.angle === angle));
      if (next >= 0) {
        setAngleIndex(next);
        setShot(null);
        setAssessment(null);
      } else {
        goNext();
      }
    }
  };

  useEffect(() => {
    if (!shot || busy || !visible) return;
    const passed = step === "inspection" ? canAutoAdvancePhoto(assessment) : step === "meter" && meterQuality.status === "ready" && meterQuality.result.odometerReadable && meterQuality.result.fuelReadable && meterQuality.result.issues.length === 0;
    if (!passed) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => { clearTimeout(timer); if (AppState.currentState === "active") timer = setTimeout(confirmShot, 650); };
    arm(); const listener = AppState.addEventListener("change", arm);
    return () => { clearTimeout(timer); listener.remove(); };
  }, [shot, busy, visible, step, assessment, meterQuality]); // eslint-disable-line react-hooks/exhaustive-deps

  // ステップの案内文（上部）とガイド枠（中央）はステップごとに差し替える。
  const guidance = (): { title: string; note: string } => {
    switch (step) {
      case "qr":
        return { title: "車両のQR", note: "" };
      case "safety":
        return { title: "免許証の携帯", note: "" };
      case "license":
        return { title: "免許証を撮影してください", note: "抜き打ちの携帯確認です。文字が読めるように写します" };
      case "meter":
        return { title: "メーター", note: "速度計・燃料計・走行距離を入れ、反射を避けて撮影" };
      case "inspection":
        return {
          title: `車両の${ANGLE_LABEL[ANGLES[angleIndex]]}`,
          note: "",
        };
      default:
        return { title: reviewing ? "写真の確認" : "", note: "" };
    }
  };
  const { title, note } = guidance();

  // 撮った写真があるときだけ確認する。QRだけの段階ではそのまま閉じる。
  const requestCancel = () => {
    const saved = resultRef.current;
    if (!shot && !saved.meterBase64 && !saved.licenseBase64 && saved.inspection.length === 0) { onCancel(); return; }
    Alert.alert("撮影をやめますか？", "撮った写真は消えます。", [
      { text: "撮影を続ける", style: "cancel" },
      { text: "やめる", style: "destructive", onPress: onCancel },
    ]);
  };

  const canSkip = step === "inspection" && allowSkipInspection;
  const jpeg = (base64: string) => `data:image/jpeg;base64,${base64}`;
  // 撮る写真の並び。点検写真とメーターを同じ1列で見せる
  const stripItems: CaptureStripItem[] = [
    ...(steps.includes("inspection") ? ANGLES.map(angle => {
      const saved = resultRef.current.inspection.find(value => value.angle === angle);
      return { key: angle, label: ANGLE_LABEL[angle], uri: saved && jpeg(saved.base64), guide: <VanGuideOutline angle={angle} /> };
    }) : []),
    ...(steps.includes("meter") ? [{ key: "meter", label: "メーター", uri: resultRef.current.meterBase64 ? jpeg(resultRef.current.meterBase64) : undefined, guide: <MeterGuideOutline guide={meterGuide} /> }] : []),
  ];
  const strip = (compact: boolean) => stripItems.length > 1 && <CaptureStrip compact={compact} items={compact ? stripItems.filter(item => item.key !== "meter") : stripItems} current={step === "meter" ? "meter" : ANGLES[angleIndex]}
    onSelect={step === "inspection" && !shot && !busy && !reviewRetake.current ? key => { const index = ANGLES.findIndex(angle => angle === key); if (index >= 0) { setCameraError(""); setAngleIndex(index); } } : undefined} />;
  const flashButton = <Pressable accessibilityRole="button" accessibilityLabel={`フラッシュ：${flash === "auto" ? "自動" : "オフ"}`} disabled={busy} onPress={() => setFlash(flash === "auto" ? "off" : "auto")} style={{ minWidth: 44, minHeight: 44, flexDirection: "row", gap: 5, alignItems: "center", justifyContent: "center" }}><AppIcon name="bolt" size={15} color={flash === "auto" ? "#FFD54A" : "#B4BBC4"} /><Text style={{ color: flash === "auto" ? "#FFD54A" : "#B4BBC4", fontSize: 12 }}>{flash === "auto" ? "自動" : "オフ"}</Text></Pressable>;
  const wideButton = Platform.OS === "ios" && !!available.ultra && !!available.standard && <Pressable accessibilityRole="button" accessibilityLabel={wide ? "標準レンズへ" : "広角レンズへ"} disabled={busy} onPress={() => setWide(!wide)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "#2A3037" }}><Text style={{ color: "#FFD54A", fontSize: 13 }}>{wide ? "広角" : "1×"}</Text></Pressable>;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={requestCancel}>
      <StatusBar barStyle="light-content" />
      <View className="flex-1 bg-black">
        {/* カメラは1枚だけ張り、ステップ間で再マウントしない（流れが途切れない） */}
        {visible && permission?.granted ? (
          <CameraView
            ref={camRef}
            style={{ flex: 1 }}
            onLayout={event => { cameraSize.current = event.nativeEvent.layout; }}
            facing="back"
            responsiveOrientationWhenOrientationLocked={step === "inspection"}
            flash={step === "qr" ? "off" : flash}
            selectedLens={Platform.OS === "ios" ? (step === "inspection" && wide && available.ultra ? available.ultra : available.standard) : undefined}
            onAvailableLensesChanged={({ lenses: values }) => { setLenses(values); if (!captureLenses(values).ultra) setWide(false); }}
            onCameraReady={() => { setCameraReady(true); setCameraError(""); }}
            onMountError={() => { setCameraReady(false); setCameraError("カメラを開けませんでした。閉じてからもう一度お試しください。"); }}
            barcodeScannerSettings={step === "qr" ? { barcodeTypes: ["qr"] } : undefined}
            onBarcodeScanned={step === "qr" && qrStatus === "searching" ? ({ data, cornerPoints }) => handleBarcodeScanned(data, cornerPoints) : undefined}
          />
        ) : (
          <View className="flex-1 items-center justify-center p-6">
            <Text className="text-white text-center mb-4">撮影にはカメラの許可が必要です。</Text>
            <Pressable
              className="px-4 py-2 rounded-lg bg-white active:opacity-80"
              onPress={() => requestPermission()}
            >
              <Text className="text-slate-900 font-medium">カメラを許可</Text>
            </Pressable>
          </View>
        )}
        {shot && !side && <View pointerEvents="none" style={{ position: "absolute", inset: 0, backgroundColor: "black" }}><Image source={{ uri: `data:image/jpeg;base64,${shot}` }} resizeMode="contain" style={{ flex: 1 }} /></View>}

        {/* 非カメラのステップはカメラの上に暗幕を重ねる（マウントは維持したまま） */}
        {!isCameraStep && <View style={{ position: "absolute", inset: 0, backgroundColor: "#0B0D10" }} />}

        {!sideLayout && <>
        {/* 上部: やめる・何を撮るか・フラッシュ */}
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: Math.max(insets.top, 12), paddingBottom: 10, paddingHorizontal: 8, backgroundColor: "#0B0D10D9" }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ width: 64, alignItems: "flex-start" }}><Pressable testID="capture-cancel" accessibilityRole="button" accessibilityLabel="やめる" onPress={requestCancel} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><AppIcon name="xmark" size={20} color="#FFFFFF" /></Pressable></View>
            <View style={{ flex: 1, alignItems: "center" }}><Text style={{ color: "#B4BBC4", fontSize: 12 }}>{headline}</Text><Text testID="capture-title" accessibilityRole="header" style={{ color: "white", fontSize: 18, fontWeight: "700", textAlign: "center" }}>{title}</Text></View>
            <View style={{ width: 64, alignItems: "flex-end" }}>{isCameraStep && step !== "qr" && !shot && flashButton}</View>
          </View>
          {!!note && !shot && <Text style={{ color: "#D1D6DC", fontSize: 13, textAlign: "center", paddingTop: 2 }}>{note}</Text>}
        </View>

        {/* 中央: ステップごとのガイド枠 */}
        {step === "qr" && <View style={{ position: "absolute", left: 0, right: 0, top: "50%", marginTop: -116, alignItems: "center" }}><QrScanFrame state={qrStatus} target={qrTarget} /></View>}
        {step === "qr" && qrStatus === "searching" && qrTooSmall && <View style={{ position: "absolute", top: "50%", marginTop: 132, left: 0, right: 0, alignItems: "center" }}><Text style={{ color: "white", backgroundColor: "#111C", paddingHorizontal: 12, paddingVertical: 8 }}>QRに近づける</Text></View>}
        {step === "meter" && !shot && (
          <View pointerEvents="none" style={{ position: "absolute", left: 16, right: 16, top: "28%", bottom: "28%", justifyContent: "center" }}>
            <MeterGuideOutline guide={meterGuide} />
          </View>
        )}
        {step === "license" && (
          <View className="absolute left-6 right-6 top-1/2 -mt-24 items-center">
            <LicenseGuideOutline />
          </View>
        )}
        {step === "inspection" && !shot && (
          <View pointerEvents="none" style={{ position: "absolute", left: 24, right: 24, top: "19%", bottom: "29%" }}>
            <VanGuideOutline angle={ANGLES[angleIndex]} />
          </View>
        )}
        {step === "safety" && <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: "38%", alignItems: "center" }}><AppIcon name="id-card" size={96} color="#FFFFFF" /></View>}
        {reviewing && <ScrollView style={{ position: "absolute", top: Math.max(insets.top, 12) + 72, bottom: Math.max(insets.bottom, 16) + 76, left: 16, right: 16 }} contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignContent: "flex-start", rowGap: 14, paddingBottom: 16 }}>
          {stripItems.filter(item => item.uri).map(item => <Pressable key={item.key} testID={`review-${item.key}`} accessibilityRole="button" accessibilityLabel={`${item.label}を撮り直す`} onPress={() => item.key === "meter" ? retakeFromReview("meter") : retakeFromReview("inspection", item.key as InspectionAngle)} style={{ width: "48.5%", gap: 6 }}>
            <Image source={{ uri: item.uri }} accessible={false} resizeMode="cover" style={{ width: "100%", height: 124, borderRadius: 12, backgroundColor: "#2A3037" }} />
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 24, paddingHorizontal: 2 }}><Text style={{ color: "white", fontSize: 14 }}>{item.label}</Text><AppIcon name="camera-rotate" size={15} color="#B4BBC4" /></View>
          </Pressable>)}
        </ScrollView>}

        {/* 下部: 写真の並びとシャッター */}
        <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 16), gap: 12, backgroundColor: "#0B0D10D9" }}>
          {step === "meter" && !shot && <MeterGuidePicker value={meterGuide} onChange={setMeterGuide} />}
          {step === "meter" && shot && <MeterQualityFeedback state={meterQuality} />}
          {!!cameraError && <Text accessibilityRole="alert" style={{ color: "#FFB4B4", textAlign: "center" }}>{cameraError}</Text>}
          {!!photoAssessmentMessage(assessment) && <Text accessibilityRole="alert" style={{ color: "#FFE08B", textAlign: "center" }}>{photoAssessmentMessage(assessment)}</Text>}
          {(step === "inspection" || step === "meter") && strip(false)}
          {step === "qr" && qrStatus !== "searching" && <View style={{ gap: 8, minHeight: 56, justifyContent: "center" }}><Text accessibilityRole={qrStatus === "rejected" ? "alert" : undefined} style={{ color: qrStatus === "rejected" ? "#FFB4B4" : "white", textAlign: "center", fontWeight: "600" }}>{qrStatus === "verifying" ? "車両を確認中" : qrStatus === "verified" ? "車両を確認しました" : qrMessage}</Text>{qrStatus === "verified" && qrVehicle && <View style={{ alignItems: "center" }}><VehiclePlate vehicle={qrVehicle} width={150} /></View>}{qrStatus === "rejected" && <Pressable accessibilityRole="button" onPress={() => { void camRef.current?.resumePreview().catch(() => {}); qrHandledRef.current = false; setQrTarget(null); setQrStatus("searching"); setQrMessage(""); }} style={{ minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: "#FFC52C" }}><Text style={{ color: "#192333", fontWeight: "700", fontSize: 16 }}>もう一度読み取る</Text></Pressable>}</View>}
          {step === "qr" && qrStatus !== "verifying" && qrStatus !== "verified" && onFallback && <Pressable accessibilityRole="button" onPress={onFallback} style={{ minHeight: 52, alignItems: "center", justifyContent: "center", borderRadius: 16, borderWidth: 1, borderColor: "#68717D" }}><Text style={{ color: "white", fontSize: 15, fontWeight: "600" }}>QRが読めない</Text></Pressable>}
          {isCameraStep && step !== "qr" && !shot && <View style={{ height: 80, flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1, alignItems: "flex-start", paddingLeft: 12 }}>{step === "inspection" && wideButton}</View>
            <Pressable testID="capture-photo" accessibilityRole="button" accessibilityLabel="写真を撮影" style={{ width: 76, height: 76, borderRadius: 38, borderWidth: 3, borderColor: "white", padding: 4, opacity: busy || !cameraReady ? .45 : 1 }} onPress={takeShot} disabled={busy || !cameraReady}>
              <View style={{ flex: 1, borderRadius: 34, backgroundColor: "white", alignItems: "center", justifyContent: "center" }}>{busy && <ActivityIndicator color="#111" />}</View>
            </Pressable>
            <View style={{ flex: 1, alignItems: "flex-end" }}>{canSkip && <Pressable accessibilityRole="button" onPress={goNext} style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}><Text style={{ color: "#D1D6DC", fontSize: 13 }}>点検をスキップ</Text></Pressable>}</View>
          </View>}
          {shot && <View style={{ height: 80, justifyContent: "center" }}><CaptureActions disabled={busy} retakeTestID="capture-retake" confirmTestID="capture-confirm-photo" onRetake={() => { photoRevision.current++; setShot(null); setAssessment(null); setMeterQuality({ status: "idle" }); }} onConfirm={confirmShot}
            confirmLabel={busy ? "写真を確認中" : step === "meter" ? meterQualityCopy(meterQuality).label : photoAssessmentMessage(assessment) ? "この写真で続ける" : "この写真を使う"} /></View>}
          {(step === "safety" || reviewing) && <Pressable accessibilityRole="button" onPress={() => { if (reviewing) onComplete(resultRef.current); else goNext(); }} style={{ minHeight: 56, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: "#FFC52C" }}><Text style={{ color: "#192333", fontSize: 16, fontWeight: "700" }}>{reviewing ? "次へ" : "免許証を携帯しています"}</Text></Pressable>}
        </View>
        </>}
        {sideLayout && <SideCaptureOverlay angle={ANGLES[angleIndex] as "left" | "right"} rotation={captureRotation} shot={!!shot} photoUri={shot ? `data:image/jpeg;base64,${shot}` : undefined} busy={busy || !cameraReady}
          blocked={sideShot.message} onAllow={sideShot.allow} error={cameraError} warning={photoAssessmentMessage(assessment)} unavailable={orientation.unavailable} onManual={() => setManualRotation(90)}
          onShot={() => void takeShot()} onRetake={() => { photoRevision.current++; setShot(null); setAssessment(null); setCameraError(""); }} onConfirm={confirmShot} onCancel={requestCancel} onSkip={canSkip ? goNext : undefined}
          strip={strip(true)} controls={<View style={{ alignItems: "center", gap: 4 }}>{flashButton}{wideButton}</View>} />}
      </View>
    </Modal>
  );
}
