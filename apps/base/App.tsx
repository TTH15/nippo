import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BaseApp } from "./src/BaseApp";
import { devicePlatform } from "./src/device/platform";
import "./global.css";

// ハコ虎 Base（現場運営用）。金銭処理（請求・報酬確定・控除・振込・単価や契約条件の変更）はここに持ち込まない。
// 設計: docs/design/hakotora-base-design-2026-12.md
export default function App() {
  return <SafeAreaProvider>
    <BaseApp platform={devicePlatform} />
    <StatusBar style="dark" />
  </SafeAreaProvider>;
}
