# 外部AI連携（MCP）の基盤

Claude / ChatGPT などのAIアプリから、本人の権限の範囲でハコ虎の業務データを**読み取る**ための入口。全体設計は `docs/design/hakotora-mcp-architecture-2026-12.md`（設計書のPR）。この文書は実装済みの範囲と運用手順を扱う。

## できること

| ツール | 内容 | 必要な範囲 |
| --- | --- | --- |
| `get_context` | 接続中の会社、使える範囲、今日の日付 | なし |
| `get_business_schema` | 用語・状態・不備の種類の意味 | なし |
| `get_shift_context` | 正式シフト、必要人数、希望休、担当できるコース（31日まで） | `shifts:read` |
| `get_operation_summary` | 当日以降の人員不足・未配車・未確定・未確認 | `shifts:read` |
| `get_vehicle_availability` | 指定日の空き・割当・貸出・使用停止 | `vehicles:read` |
| `resolve_entities` | 名前からIDの候補。部分一致は確定しない | 対象に応じた範囲 |

書き込み、通知送信、口座・免許・金額・位置・日報・個人の連絡先は対象外。業務指示書（`get_org_operating_rules`）も未実装。

## 仕組み

- 認可: `oidc-provider`。入口は `/api/oauth/*`（`src/pages/api/oauth/[...path].ts`。Nodeのreq/resが必要なためここだけPages Router）。PKCE必須、アクセストークン10分、更新用トークン30日で毎回交換、接続は最長90日。
- 通信: 公式SDK。入口は `/api/mcp`。管理画面・ドライバー画面のJWTは通らず、逆に連携トークンでは既存APIを使えない。
- 実効範囲: トークンの範囲 ∩ 許可した範囲 ∩ 本人の現在の権限。会社はDBの接続から決まり、ツールの引数では指定できない。
- 呼び出しのたびに、接続の失効・期限、会社の許可、所属、`token_version` を照合する。照合できないときは503で止める。
- 保存: トークンのIDはハッシュ、本文は暗号化。操作記録 `mcp_audit_logs` に引数と応答の本文は残さない。
- 上限: 1接続あたり毎分60回（まとめ送りは不可）、1人10接続（超えた分は長く使っていないものから解除）、ログイン前の許可開始は送信元ごとに毎分20回。
- 自動で受け入れる連携先は `claude.ai` と `chatgpt.com` の `/oauth/` 配下にある公開クライアント情報だけ。動的登録（DCR）は開けていない。

`src/pages/` があるとNextの型では `usePathname()` / `useSearchParams()` が null を含む。新しい画面でも `?? ""` / `?.` を付ける。

## 環境変数

| 変数 | 内容 |
| --- | --- |
| `MCP_ENABLED` | `1` のときだけ入口とメニューが出る。ビルド時にも読むため、変更後は再デプロイする |
| `MCP_PUBLIC_ORIGIN` | 公開URLの起点（`https://…`、末尾の `/` なし） |
| `MCP_OAUTH_SECRET` | 専用の乱数32文字以上。`JWT_SECRET` と同じ値は起動しない |
| `MCP_CLIENT_HOSTS` | 任意。受け入れる連携先ホスト（カンマ区切り） |
| `MCP_OAUTH_CLIENTS` | 任意。事前登録するクライアントのJSON。検証用 |

`MCP_OAUTH_SECRET` を変えると、保存済みのトークンは復号できず全接続が使えなくなる。

## 有効にする手順

1. `supabase/migrations/20261216090000_mcp_foundation.sql` を適用する。表と関数の追加だけで、既存の表は変えない。
2. 環境変数を設定してデプロイする。
3. 会社設定の管理者が「設定 > 外部連携」で有効にする（直前の本人確認が必要）。
4. AIアプリのコネクタ追加で、画面に出る接続先URLを登録し、許可画面で範囲を選ぶ。
5. `get_context` の会社名、シフト1日分を画面と照合する。

## 止めるとき

| 状況 | 操作 | 効果 |
| --- | --- | --- |
| 1つの接続だけ | 外部連携の「解除」 | 次の呼び出しから使えない |
| 会社全体 | 外部連携を停止 | 全接続を失効。再開後は接続し直す |
| 全社 | `MCP_ENABLED` を外して再デプロイ | 入口がすべて404 |
| 鍵の漏えい | `MCP_OAUTH_SECRET` を変更して再デプロイ | 全トークンが無効 |

退職・所属変更・権限変更（`token_version` の更新）でも使えなくなる。

## 検証

```bash
npm run build
node scripts/tests/mcp-foundation-e2e.mjs
```

使い捨てのPostgres / PostgRESTと架空の2社だけを使い、実データには接続しない。`--live-clients` を付けると、Claude / Claude Code / ChatGPT が公開しているクライアント情報を取得し、許可コードの発行まで確認する。画面は `docs/development/preview-workflow.md` の `external-connections` と `mcp-connect`。

## まだ確認していないこと

- 実際のClaude / ChatGPTアカウントからの接続。ChatGPTは署名付き認証（`private_key_jwt`）でのトークン交換も未確認。
- Vercel上での動作と、本番のデータ量での応答時間。
- 許可URLを他人に踏ませる手口は、連携先アプリが開始した本人を確認しているかにも左右される。許可画面には会社名と連携先ホストを必ず表示する。
