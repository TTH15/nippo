import { useState } from "react";
import { Image, Text, View } from "react-native";
import logo from "../../assets/logo-primary.png";
import { AppIcon } from "../components/AppIcon";
import { Button, Confirm, Notice, PersonChip } from "../components/ui";
import { BaseError } from "../model/types";
import { useBase } from "../store";

function useSignIn() {
  const { signIn, operator } = useBase();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return { busy, error, async start() {
    setBusy(true); setError("");
    try {
      const result = await signIn();
      if (result === "other") setError(`${operator?.name}さんではありません`);
      if (result === "cancelled") setError("ログインできませんでした");
    } catch (e) {
      const kind = e instanceof BaseError ? e.kind : "failed";
      setError(kind === "forbidden" ? "Base を使う権限がありません" : kind === "offline" ? "電波がありません" : "ログインできませんでした");
    }
    setBusy(false);
  } };
}

export function LoginScreen() {
  const { busy, error, start } = useSignIn();
  return <View className="flex-1 items-center justify-center gap-8 bg-white p-8">
    <View className="items-center gap-1"><Image source={logo} accessibilityLabel="ハコ虎" resizeMode="contain" style={{ width: 220, height: 146 }} /><Text className="text-[20px] font-bold text-brand-800">Base</Text></View>
    <View className="w-full gap-3" style={{ maxWidth: 320 }}>
      {!!error && <Notice tone="red" text={error} />}
      <Button kind="primary" icon="fingerprint" label="パスキーでログイン" busy={busy} onPress={() => void start()} />
    </View>
  </View>;
}

export function LockScreen() {
  const { operator, drafts, signOut } = useBase();
  const { busy, error, start } = useSignIn();
  const [leaving, setLeaving] = useState(false);
  const count = Object.keys(drafts).length;
  return <View className="flex-1 items-center justify-center gap-8 bg-brand-50 p-8">
    <View className="items-center gap-4"><AppIcon name="lock" size={28} color="#7c848f" /><PersonChip name={operator?.name ?? ""} /></View>
    <View className="w-full gap-3" style={{ maxWidth: 320 }}>
      {!!error && <Notice tone="red" text={error} />}
      <Button kind="primary" icon="fingerprint" label="再開する" busy={busy} onPress={() => void start()} />
      <Button label="交代する" onPress={() => count ? setLeaving(true) : signOut()} />
    </View>
    <Confirm visible={leaving} title="交代しますか" detail={`入力中の受渡し${count}件は消えます。`} action="交代する" onConfirm={signOut} onClose={() => setLeaving(false)} />
  </View>;
}
