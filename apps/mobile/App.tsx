import { AccountDetailScreen } from "./src/screens/AccountDetailScreen";
import { accountSectionTitles } from "./src/components/MyPageMenu";
import "./global.css";
import { useEffect, useState } from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet, Alert } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { NavigationContainer, useNavigation, useIsFocused, useNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { getStoredDriver, getToken, clearAuth, type StoredDriver } from "@repo/core/auth";
import { apiFetch, getApiBaseUrl } from "@repo/core/api";
import { revokeSession } from "./src/auth/revokeSession";
import { bootstrap } from "./src/bootstrap";
import { AuthContext } from "./src/AuthContext";
import { LoginScreen } from "./src/screens/LoginScreen";
import { WebRegisterNotice } from "./src/screens/WebRegisterNotice";
import { KycPending } from "./src/screens/KycPending";
import { useBiometricLock, LockScreen } from "./src/components/BiometricLock";
import { MeScreen } from "./src/screens/MeScreen";
import { RewardsScreen } from "./src/screens/RewardsScreen";
import { ShiftsScreen } from "./src/screens/ShiftsScreen";
import { WorkScreen } from "./src/screens/WorkScreen";
import { NotificationsScreen } from "./src/screens/NotificationsScreen";
import { WorkSessionProvider } from "./src/WorkSessionContext";
import { stopVehicleTracking } from "./src/backgroundVehicleLocation";
import { clearShiftWidget } from "./src/widgets/shiftWidgetSync";
import { flushAuthStorage } from "./src/auth/secureStoreStorage";
import { WorkingMiniBar } from "./src/components/WorkingMiniBar";

const Stack = createNativeStackNavigator();

function AccountHome() {
  const navigation = useNavigation<any>();
  const active = useIsFocused();
  return <MeScreen active={active} onOpen={section => navigation.navigate("登録情報", { section })} />;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [driver, setDriver] = useState<StoredDriver | null>(null);
  // ハードゲート判定: null=確認中 / {complete=本登録, kycVerified=本承認}
  const [regError, setRegError] = useState(false);
  const [regState, setRegState] = useState<{ complete: boolean; kycVerified: boolean } | null>(null);
  // コールドスタートで既存セッションを復元したか（＝起動時に生体ロックを掛ける対象）。
  const [restoredSession, setRestoredSession] = useState(false);
  // 端末ローカルの生体ロック（毎日の起動＝LINE 的 FaceID）。生体設定のある端末のみ発動。
  const { locked, unlock } = useBiometricLock(!!driver, restoredSession);
  // 現在のルート名（稼働中ミニバーの表示判定: ホーム以外のスタック画面でのみ出す）。
  const navRef = useNavigationContainerRef<Record<string, object | undefined>>();
  const [routeName, setRouteName] = useState<string | undefined>(undefined);

  const fetchReg = () => {
    setRegState(null); setRegError(false);
    apiFetch<{ complete: boolean; kycVerified: boolean }>("/api/me/registration")
      .then((r) => setRegState({ complete: r.complete, kycVerified: r.kycVerified }))
      .catch(() => setRegError(true)); // 確認失敗を本承認済みとして扱わない
  };

  useEffect(() => {
    bootstrap(() => { void stopVehicleTracking(); clearShiftWidget(); setDriver(null); })
      .then(() => {
        const restored = getStoredDriver();
        setDriver(restored);
        setRestoredSession(!!restored); // 起動時にセッションがあれば生体ロック対象
        setReady(true);
      })
      .catch(() => setReady(true));
  }, []);

  const logout = () => {
    void revokeSession(getApiBaseUrl(), getToken())
      .then(async () => { await stopVehicleTracking(); clearAuth(); clearShiftWidget(); await flushAuthStorage(); })
      .then(() => setDriver(null))
      .catch(() => Alert.alert("ログアウトできませんでした", "通信または端末への保存に失敗しました。もう一度お試しください。"));
  };

  // ログイン後にゲート状態を取得。
  useEffect(() => {
    if (!driver) {
      setRegState(null);
      return;
    }
    fetchReg();
  }, [driver]);

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <StatusBar style="auto" />
      </View>
    );
  }

  // 未ログイン: ログイン（SMS）。参加申請・本登録は web 一本化。
  if (!driver) {
    return (
      <>
        <LoginScreen onLoggedIn={() => setDriver(getStoredDriver())} />
        <StatusBar style="auto" />
      </>
    );
  }

  // ログイン済み: 端末ローカルの生体ロック（生体設定のある端末のみ）。
  if (locked) {
    return <LockScreen onUnlock={unlock} />;
  }

  if (regError) return <View style={styles.center}>
    <Text>登録状況を確認できませんでした</Text>
    <Pressable onPress={fetchReg} style={{ padding: 16 }}><Text>もう一度確認する</Text></Pressable>
    <Pressable onPress={logout} style={{ padding: 16 }}><Text>ログインし直す</Text></Pressable>
  </View>;

  // ログイン後・ゲート状態確認中
  if (regState === null) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
        <StatusBar style="auto" />
      </View>
    );
  }

  // ①本登録が未完了 → web で本登録を促す案内（アプリ内 KYC は退役・web 一本化）。
  if (!regState.complete) {
    return (
      <SafeAreaProvider>
        <AuthContext.Provider value={{ driver, logout }}>
          <WebRegisterNotice onRefresh={fetchReg} />
        </AuthContext.Provider>
        <StatusBar style="auto" />
      </SafeAreaProvider>
    );
  }

  // ②本登録済・本承認前 → 本人確認待ち（アプリ本体は開かない）。
  if (!regState.kycVerified) {
    return (
      <SafeAreaProvider>
        <AuthContext.Provider value={{ driver, logout }}>
          <KycPending onRefresh={fetchReg} />
        </AuthContext.Provider>
        <StatusBar style="auto" />
      </SafeAreaProvider>
    );
  }

  // ③本承認済 → アプリ本体。運営・現場の画面は別アプリ「ハコ虎 Base」（apps/base）と Web に置く。
  return (
    <SafeAreaProvider>
      <AuthContext.Provider value={{ driver, logout }}>
        <WorkSessionProvider>
          <NavigationContainer
            ref={navRef}
            onReady={() => setRouteName(navRef.getCurrentRoute()?.name)}
            onStateChange={() => setRouteName(navRef.getCurrentRoute()?.name)}
          >
            {/* タブレスの1画面構成: ホーム（業務）を軸に、
                シフト・報酬・通知・マイページはカード/アイコンからスタック遷移で開く。 */}
            <Stack.Navigator screenOptions={{ headerBackTitle: "戻る" }}>
              <Stack.Screen name="ホーム" component={WorkScreen} options={{ headerShown: false }} />
              <Stack.Screen name="シフト" component={ShiftsScreen} />
              <Stack.Screen name="報酬" component={RewardsScreen} />
              <Stack.Screen name="通知" component={NotificationsScreen} />
              <Stack.Screen name="マイページ" component={AccountHome} />
              <Stack.Screen name="登録情報" options={({ route }: any) => ({ title: accountSectionTitles[route.params.section as keyof typeof accountSectionTitles], headerBackTitle: "マイページ" })}>{(props: any) => <AccountDetailScreen {...props} />}</Stack.Screen>
            </Stack.Navigator>
          </NavigationContainer>
          {/* 稼働中ミニバー（Spotify 型業務中モード）: ホーム以外で表示 */}
          {routeName !== undefined && routeName !== "ホーム" && (
            <WorkingMiniBar onPress={() => navRef.isReady() && navRef.navigate("ホーム")} />
          )}
        </WorkSessionProvider>
      </AuthContext.Provider>
      <StatusBar style="auto" />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "#f6f7f8" },
});
