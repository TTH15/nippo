import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MyPageReview } from "./MyPageReview";
import { LoginScreen } from "../../apps/mobile/src/screens/LoginScreen";
import { PasskeySettings } from "../../apps/mobile/src/components/PasskeySettings";
import { HomeDesignReview } from "./HomeDesignReview";
import { QrTransitionTest } from "./QrTransitionTest";
import { MeterGuideStudy } from "./MeterGuideStudy";
import { VehiclePhotoTest } from "./VehiclePhotoTest";
import { RestPlaygroundStudy } from "./RestPlaygroundStudy";
import { CurrentAppReview } from "./CurrentAppReview";
import { ParkingNoticeReview } from "./ParkingNoticeReview";
function Preview() {
  const [screen, setScreen] = useState(new URLSearchParams(location.search).get("screen") || "login");
  if (screen === "account") return <><a href="?screen=login">一覧へ</a><main className="mx-auto max-w-md p-4"><MyPageReview onAppSettings={() => setScreen("settings")} onDirtyChange={() => {}} /></main></>;
  if (screen === "rest-playground") return <RestPlaygroundStudy />;
  return <><nav className="flex flex-wrap gap-3 p-3 border-b border-brand-200 text-xs">
    <span>隔離プレビュー</span>{["qr-test", "vehicle-photo-test", "meter-guides", "login", "settings", "parking-notice", "home-design", "rewards", "capture"].map((key, i) => <button key={key} onClick={() => setScreen(key)}>{["QR読取テスト", "車体撮影テスト", "メーターガイド比較", "ログイン", "設定", "駐車の記録", "ホームの画面案", "報酬", "撮影の流れ"][i]}</button>)}<a href="?screen=rest-playground">休みの遊び案</a>
    <select aria-label="シナリオ" defaultValue={new URLSearchParams(location.search).get("scenario") || "normal"} onChange={e => { location.search = `screen=${screen}&scenario=${e.target.value}`; }}>
      {["normal", "empty", "long-name", "loading", "error", "storage-error", "cancel", "unsupported", "nofactor"].map(s => <option key={s}>{s}</option>)}
    </select>
  </nav><main className={screen === "home-design" || screen === "meter-guides" || screen === "vehicle-photo-test" ? "max-w-7xl mx-auto" : "max-w-lg mx-auto"}>
    {screen === "parking-notice" ? <ParkingNoticeReview /> : screen === "home-design" ? <HomeDesignReview /> : screen === "rewards" || screen === "capture" ? <CurrentAppReview key={screen} screen={screen} /> : screen === "meter-guides" ? <MeterGuideStudy /> : screen === "vehicle-photo-test" ? <VehiclePhotoTest /> : screen === "qr-test" || screen === "base-qr" ? <QrTransitionTest /> : screen === "login" ? <LoginScreen onLoggedIn={() => setScreen("settings")} /> : <div className="p-4"><PasskeySettings /></div>}
  </main></>;
}
createRoot(document.getElementById("root")!).render(<Preview />);
