# ハコ虎 Base（現場運営用アプリ）

iPad 推奨・スマホでも使う、**現場の事実を登録・確認する**ためのアプリ。ドライバー用の「ハコ虎」（`apps/mobile`）とは**別のアプリ**で、bundleId も別。

最初の機能は「車両と鍵の受渡し」。画面は `src/`、端末と通信の実装は `src/device/` にある。サーバー側は本番未適用で、実機ではまだ動かしていない。設計と段階は [設計書](../../docs/design/hakotora-base-design-2026-12.md) を参照。

## プレビュー

```bash
npm run preview:base
```

http://127.0.0.1:3213/preview/admin/base を開く。状態・端末の幅・圏外・5分放置を上の操作で切り替える。入力はページを開き直すと元に戻る。カメラ・QR・パスキー・電話は代用品。コードを変えたら起動し直す。

## 分担の原則

> その場で起きた事実を記録・確認するのが Base、事実から金額や条件を決めるのが Web、自分の業務を進めるのが「ハコ虎」。

金銭処理（請求・報酬確定・控除・振込・単価や契約条件の変更・会社設定・権限管理）は Base に持ち込まない。到達できないことはアプリの画面ではなく**サーバー側の capability** で保証する。

## 現在地

`apps/base` は workspace と依存ロックへ取り込み済みで、ルートの `npm run typecheck` と App CI の対象。
内部配布はまだ始めていない。

次に必要なもの:

- 本番への適用（設計書 §11 の順序）と、iPad・iPhone での確認（B5）
- `eas init`（このリポジトリはまだ未実施。`app.json` に `extra.eas.projectId` が無い）

## 決まっていないこと

`app.json` / `eas.json` の値は**内部配布を始めるまで変更してよい**。いまは次の既定値を置いてある。

| 項目 | 既定値 | 備考 |
|---|---|---|
| bundleId / package | `jp.hakotora.base` | 「ハコ虎」は `jp.hakotora.app`。別 ID なので同じ端末に両方入れられ、ログインも別々になる |
| 表示名 / slug | `ハコ虎 Base` / `hakotora-base` | |
| scheme | `hakotora-base` | |
| orientation | `default` | iPad の横向き・分割表示のため。「ハコ虎」は `portrait` 固定のまま |
| iOS deploymentTarget | 16.4 | `apps/mobile` と同じ |

共有 iPad の利用者切替、EAS プロジェクトの分け方、プレビューの作り方は設計書で決めた。残る確認事項は設計書の §12。

## 構成

- `src/model/` — 持ち主・今日の一覧・入力手順の計算。React に依存しない。テストは `test/`
- `src/platform.ts` — 端末と通信の差し替え口。プレビューの実装は `scripts/base-preview/`
- `src/device/` — 実機の実装。プレビューに混ざらないよう、読み込むのは `App.tsx` だけ
- `src/components/VehiclePlate.tsx` と `plate-assets/`、撮影ガイドの線画は `apps/mobile` からの写し。字形は `scripts/prepare-mobile-plate-glyphs.mjs` が両方へ書き出す

以下は `apps/mobile` と同じ配管を写してある（これが無いと `@repo/core` を解決できない）。

- `metro.config.js` — workspace root の監視、node_modules の2段解決、`unstable_enablePackageExports`、NativeWind
- `babel.config.js` — `jsxImportSource: "nativewind"`
- `tsconfig.json` — `@repo/core/*` を `packages/core/src/**` へ直結
- `tailwind.config.js` / `global.css` — NativeWind（v4・Tailwind v3）
- `types/safe-area-classname.d.ts` — safe-area-context 5.x の `className` 型拡張

ネイティブプロジェクト（`ios/` `android/`）はコミットしない（CNG＝prebuild で生成）。


## SDK58の検証（2026/11/02）

Expo58.0.22 / RN0.88.1 / React19.3.0へ更新。ReactはWeb/Mobileと同じ実体を使う。`node scripts/check-native-dependencies.mjs`、新規checkoutの `node scripts/verify-native-build.mjs base ios` / `base android` で検証する。iOSはXcode27の署名なし実機向けRelease、AndroidはDebug APK。本番API・認証・ストアには接続しない。
