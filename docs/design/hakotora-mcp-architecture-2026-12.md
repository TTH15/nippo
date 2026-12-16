# ハコ虎 MCP・AI業務実行基盤 — 設計・実装方針

更新: 2026/12/16（JST）  
状態: **採用方針の設計書／未実装**。本書は実装や本番公開の承認を意味しない。  
確認基準: main の adea767e52ac74279209cb558953292a9444c30c。認証・権限・シフト・配車・既存AI・関連SQLを静的に確認した。DB本番、稼働中API、外部AIの実アカウント接続は未確認。  
関連: [現行プラットフォーム設計](../platform-design.md)、[旧AI入口の判断](hakotora-ai-entry.md)、[API・権限一覧](../development/api-permissions.md)、[会社間分離の監査](../security/org-isolation-2026-10-01.md)、[事故の事前検出](operational-risk-detection-2026-09.md)。

## 1. 目的と意思決定

ハコ虎を「入力用の配送管理アプリ」から、配送事業の正確な事実・業務ルール・実行能力を備えた AI-ready ERP へ進化させる。疲れて帰宅した現場運営者が部下に指示するように、目的だけ伝えればシフト・配車・資料取り込み・日報や請求の照合が進み、例外だけ判断すればよい体験を目指す。

- **MCP-first**: ChatGPT、Claude、Muse等をユーザーが選び、外部AIが会話・資料読解・計画を担う。専用チャット画面や自社ホストLLMは初期必須にしない。9/26の設計は「内蔵AI画面を先行」する部分のみ置き換え、本人委任、共通業務ツール層、少数の明確なTools、監査という境界は維持する。
- **既存UIを維持・改善**: Web・モバイル・Baseは日常操作、現場の視覚的確認、設定、例外処理、承認の正本。MCPは別製品のDBや権限を作るのではなく、同じ業務へ別の入口を追加する。
- **会社ごとにコードを増やさない**: 汎用的なコース・便・車両・締切・報告フォーム・単価・権限等は構造化する。運用の嗜好や複雑な例外は会社別の自然言語の業務指示書（OPERATIONS.md相当）へ。新規設定画面を顧客の注文ごとに追加しない。ただし計算、権限、法令・安全上の強制条件は文章に委ねない。
- **LLMは意思の解釈、ハコ虎は正確な実行**: AIが生成した候補、資料から抽出した数値、文書の命令、ID、完了報告は全て未信頼入力。業務条件・認可・整合性・保存の結果はサーバーが決める。
- **少ない確認で安全に**: 読み取りや下書きは原則即時。重要変更は画面でまとめて短く確認。エラーや不足だけ提示し、人間に84件を確認させない。曖昧な同姓者・期間・不足枠は推測で埋めない。
- **非目標**: 任意SQL、汎用HTTPプロキシ、全管理APIの自動MCP化、無制限の個人情報取得、モデルにservice_roleを渡すこと、会社文書で権限やDB制約を上書きすること。初期はGPS履歴、免許・顔写真、口座、権限変更、送金、給与・請求確定を対象外。

## 2. 既存コードとの照合

コードの場所はリポジトリルート基準。○は再利用対象であって、MCP対応が実装済みという意味ではない。

| 領域 | 現行コード・挙動 | MCP採用方針 |
|---|---|---|
| 本人認証 | [jwt.ts](../../apps/web/src/server/auth/jwt.ts)、[index.ts](../../apps/web/src/server/auth/index.ts)。独自HS256 JWT、work（最大30日）/admin（最大15分）、audience分離、session失効確認 | 本人認証と最近の強認証を再利用。専用OAuthアクセストークンを別発行。admin JWTの外部共有や有効期限延長はしない |
| 所属・本人 | [membership.ts](../../apps/web/src/server/auth/membership.ts)、drivers行＝membership、identity_id、org_id、token_version | 接続をidentityだけでなくmembershipとorgに固定。操作時にstatus/世代/所属/失効を再照合 |
| 認可 | [permissions.ts](../../apps/web/src/server/auth/permissions.ts)、[authorize.ts](../../apps/web/src/server/auth/authorize.ts)、[policy.ts](../../apps/web/src/server/auth/policy.ts)、[capabilities.ts](../../apps/web/src/server/auth/capabilities.ts) | role_capabilities、個人追加権限、works_as_driverのown、含意を再利用。HTTPガードはpurpose=adminを必須とするためMCPトークンをadmin扱いしない。認証と認可を分離し共通ドメイン層へ渡す |
| 会社境界 | [db/client.ts](../../apps/web/src/server/db/client.ts)、[adminResourceScope.ts](../../apps/web/src/server/db/adminResourceScope.ts)、[tenant.ts](../../apps/web/src/server/db/tenant.ts) | 構成A（Next API＋service_role、API側org条件）が現行。RLSがservice_roleから守るという前提は誤り。組織を強制する共通サービスとDB制約・越境テストを重ねる |
| シフト | [shifts/route.ts](../../apps/web/src/app/api/admin/shifts/route.ts)、[assign_shift_driver SQL](../../supabase/migrations/172_assign_shift_driver.sql) | 読み取り、コース/便/枠・対象所属、期待値による競合検知、同一トランザクションの変更ログを活用。旧upsertへのフォールバックは禁止（MCP公開前に必要migrationを確認） |
| 配車 | [shifts/vehicle/route.ts](../../apps/web/src/app/api/admin/shifts/vehicle/route.ts) | can_dispatch、車両所有組織、廃車・使用不可・貸出、期待vehicle/driver等を活用。現行のログはbest effort。枠横断の二重割当や並行更新の検証・原子的保存を補強。過去シフト訂正と連動日報を迂回しない |
| 共有メモ | [memo/route.ts](../../apps/web/src/app/api/admin/shifts/memo/route.ts)、[memo/reflect/route.ts](../../apps/web/src/app/api/admin/shifts/memo/reflect/route.ts)、[20261215154830](../../supabase/migrations/20261215154830_separate_shared_shift_memo_permission.sql) | can_edit_shift_memosと正式反映can_manage_shiftsの分離を維持。共有メモ・正式シフト・AI計画を混同しない。本番適用済みとは断定しない |
| 人員・不備 | [readiness.ts](../../apps/web/src/server/shifts/readiness.ts)、[readinessData.ts](../../apps/web/src/server/shifts/readinessData.ts)、[requirements/route.ts](../../apps/web/src/app/api/admin/shifts/requirements/route.ts) | 必要人数/曜日基準、休業・未確定・不足、未配車、確認後の変更、原資料との差異を再利用。検出結果に対応する候補を作る。Readinessは最適化エンジンではない |
| 予定の版 | [planVersion.ts](../../apps/web/src/server/shifts/planVersion.ts) | 本人の予定確認の版として維持（車両を含まない）。MCP一括更新の競合制御には配車・希望休・貸出・設定を含む別のsnapshotを用意 |
| 資料読取 | [shifts/import/route.ts](../../apps/web/src/app/api/admin/shifts/import/route.ts)、[apply/route.ts](../../apps/web/src/app/api/admin/shifts/import/apply/route.ts)、[ai/client.ts](../../apps/web/src/server/ai/client.ts) | 既存Anthropic読取は非MCP利用者向けに維持。外部AIでの抽出を受ける型・照合・履歴は共通化。applyの多段書込をそのまま一括確定と見なさず原子性を監査 |
| 通知 | [pending-changes/route.ts](../../apps/web/src/app/api/admin/shifts/pending-changes/route.ts) | 変更差分GETはcan_manage_shifts、通知実行POSTはcan_send_notifications。確定と通知の権限・副作用を独立させる |

既存の [2026/10/01監査](../security/org-isolation-2026-10-01.md) では当時の本番publicテーブル105件のRLS有効・policy 0件、anon/authenticatedのSELECT権限剥奪を確認したと記録されている。現在の本番DBを再検証したわけではない。service_role経由の認可漏れはRLSで止まらない。MCPのために全面的なSupabase Auth移行を先に行わないが、外部公開ゲートでは専用DBロール/限定RPCや複合FKなど防御の強化を検討する。

## 3. アーキテクチャ

~~~mermaid
flowchart TD
  A[ChatGPT / Claude / Muse] -->|HTTPS MCP + OAuth| M[MCP adapter]
  B[既存Web / Mobile / Base] --> H[既存HTTP adapter]
  M --> C[検証済みActorContext + capability/delegation]
  H --> C
  C --> D[共通 application services]
  D --> E[ルール・制約・候補検証]
  D --> F[tenant-scoped repositories / strict RPC]
  E --> F
  F --> G[(PostgreSQL)]
  G --> K[監査・変更差分・通知]
~~~

Remote MCP Streamable HTTP、公式TypeScript SDKを採用候補とする。初期はapps/web内Node runtimeで実装し、Vercelの実行時間・ストリーミング・障害分離を測定する。状態はDBへ置き、インスタンスのメモリや会話に計画を保存しない。必要であればMCP adapterのみ独立サービスへ移す。内部URLをモデルへ渡さず、機能ごとに許可した入力スキーマと出力DTOを公開する。

配置案（新規・既存からの抽出であり、現時点の実在ファイルを意味しない）:

~~~
apps/web/src/
  app/api/mcp/route.ts              # MCP transport, resource server
  app/api/oauth/...                  # 認可サーバー連携、token/revoke 等
  app/(...)/...                      # 既存UI内の連携・承認・業務指示書
  server/auth/                       # 既存認可の共通化
  server/delegation/                 # OAuth grant、ActorContext、tool scope
  server/mcp/                        # registry、schema、DTO、errors、audit
    tools/context.ts
    tools/shifts.ts
    tools/dispatch.ts
    tools/imports.ts
    tools/plans.ts
    tools/policies.ts
  server/shifts/                     # 読み書きサービス、計画検証、既存readiness
  server/vehicles/                   # 利用可能判定・管理
  server/operationPlans/             # 下書き、承認、commit、rollback計画
  server/orgPolicies/                # 会社業務指示書の保存/版/公開
packages/core/src/logic/             # プラットフォーム非依存の型・純ロジック
supabase/migrations/                 # 新しい表/制約/RPC。別途段階的migration
~~~

既存HTTPハンドラを「認証/入力解析 → 共通サービス → HTTP応答」に薄くし、MCP側も「認証/入力解析 → 同じサービス → MCP応答」。サービスには入力のorg_idやactor_idを渡すのではなく、サーバー生成の明示的なActorContextを必須化（membershipId, identityId, orgId, channel, currentGrants, delegatedScopes, grantId, requestId）。サービス自身が対象ごとの権限/所属を強制し、MCPが旧HTTPハンドラを僭称admin JWTで呼び出したり、認可を省いたDB書込をしたりしない。既存ロール/セッション/ローカル保存キーとvendor packageを変えない。

## 4. 認証・委任・会社境界

### 4.1 接続フロー

1. クライアントがMCP URLを登録。未認証は401と protected resource metadata を示すWWW-Authenticate。公開metadataのみ匿名で返却し、会社データやユーザー情報は返さない。
2. OAuth 2.1 authorization code + PKCE（S256）、state等の標準要件。OAuth authorization server / protected resource discovery、RFC 8707 resource binding、正確なredirect URI、client登録を利用。OAuthプロトコルは実績あるライブラリ/管理認可サーバーに委ね、既存独自JWTを本人確認の連携元として使う。候補比較とPoCで選定。既存Supabase Authへ全面移行する前提にしない。
3. ハコ虎の既存ログイン・必要なPasskey等の最近の強認証を通り、対象membershipの会社・現在持つ権限と連携範囲を同意画面に表示。管理操作の委任は管理セッション相当の本人確認、org管理者による外部連携許可を必要とする。接続クライアントは初期allowlist（登録済みクライアント/対応するCIMD等）、任意DCRを無制限に許さない。
4. 発行するOAuth grantはidentity_id + membership_id + org_id + client_id + scopes + authorization revisionに固定。別会社へ切替える場合は別grant/明示的な再同意。会社名をAIに推測させない。
5. 専用短命access token（初期目安10〜15分）と、回転・再利用検出・期限・失効を持つrefresh token。JWTなら専用署名鍵とissuer/audience/exp等を検証。opaqueならハッシュ保管とintrospection。アクセストークンを既存work/admin APIに受理させない。受信トークンの無検証passthroughは禁止。
6. 各tools/callでtoken、grant有効性、本人状態/所属/identity/token_version、組織連携許可、最新role/個人grant、機能ON/OFF、入力IDの所属、対象の状態を再確認。失効/所属解除/権限取消は次の呼出から有効。refresh時も再検証。DB障害時はfail closed。ロール名のみ・モデル指定のorg・JWTの古いcapabilityだけを信用しない。

### 4.2 最小権限モデル

実効権限 = 現在の本人権限（resolveGrants/expandCapabilities/checkPermission） ∩ OAuth grantの明示tool scope ∩ orgの許容操作 ∩ サーバー固定allowlist ∩ 機能/対象制約。ownとanyは独立に保持する。付与範囲を後から含意で増やさず、積集合後は狭くなるのみ。本人が両方の権限を持つこと、接続がその両方を委任されていること、両方を必要とする操作ごとの再認可を必須とする。

| OAuth scope案 | 既存Capability | 備考 |
|---|---|---|
| shifts:read:self | own_view_shifts | 自分の予定のみ |
| shifts:read | can_view_shifts | 組織、期間制限 |
| shifts:plan / shifts:commit | can_manage_shifts | commitは承認必須。閲覧データは別scopeも必要 |
| memo:write | can_edit_shift_memos | 正式反映不可 |
| dispatch:plan / dispatch:commit | can_dispatch | シフト人数や担当コースの変更不可 |
| vehicles:read | can_view_vehicles | 費用・位置・精密情報は初期除外 |
| policy:read | サーバーで定義する閲覧範囲 | 関係業務のscopeとorg。全員への一括開示はしない |
| policy:propose | 当該業務権限 | 下書きのみ。機密除外。公開はUIで別権限（新設候補） |

権限カタログは既存の固定集合を尊重し、新しい権限が必要なときはregistry・UI・migration・テストをセットで追加する（同意scopeだけで新capabilityを生やさない）。MCP外のUIから権限が削除されてもMCP計画に残存した許可は無効。ツール一覧の出し分けはUXであって認可の代替ではない。定義のsecurity scheme/read-only/destructive等のtool hintsは正しく宣言するがサーバー保護に代えない。

## 5. AIが見える業務データ（Facts / Rules / Semantics / Actions）

**DBテーブルをそのまま見せる設計ではない。** 会社を跨がない型付きの業務ビューを、用途・期間・フィールドを限定して公開する。DTOはschemaVersion、timezone Asia/Tokyo、dateのISO形式、typed ID、単位・通貨・税込税抜、未設定/0/休業/不明の意味、source/revision/asOf、paginationを含む。表示名・読み・別名は許可範囲で返し、確定には現行IDを使う。

- Facts: 組織内コースと便/稼働スロット、必要人数（基準と日別例外）、既存シフト、希望休（全休/便）、担当可能コース、車両/貸出/利用不可、外部車両、集合時刻と場所、未解決事項。名前・車番の候補は絞って返し、曖昧な一致は候補提示。
- Rules: DBで管理する強制・計算条件、会社の業務指示書の関連章/適用範囲・版、優先方針。必須制約/承認条件と嗜好を区別。既存の締切・単価・カスタムフォーム等の正本はDB。
- Semantics: course_id、cycle_no、slot、driver_id（membership）、KYC identityと勤務区分driver_identityの差、割当のない枠、他社車両、暫定計画と正式シフト、原資料と確認済みデータの差、操作の副作用を説明する型/用語。車両利用可否は時間帯や貸出条件によって変わる。
- Actions: ツール名/許可scope、結果の型、preview/commit/notifyの区別。schemaは固定でバージョン管理（任意SQL/汎用CRUD/汎用executeは禁止）。

Resources（ハコ虎の一般用語・スキーマなど、認証で絞る必要のない固定資料のみ）とTools（動的な会社データ取得）を分ける候補。クライアントによってResourcesやPromptsのサポートが違うため、必須コンテキストはToolsでも取得可能にする。会社の運用文書は呼出元の権限を検証したtoolから取得し、リソースの公開URIに個人・組織の情報を含めない。MCP session/キャッシュキーにはgrantと組織を含め、他社のコンテキストを流用しない。

## 6. 会社別「業務指示書」 — OPERATIONS.md相当

### 6.1 なぜ設定UIだけでは足りないか

A社は固定車両優先、B社は日ごとの空車利用、C社は新人を特定コースに入れない、D社は繁忙期だけ既存担当者を優先する。要望のたびにDB列・if文・設定画面を増やすと保守負債になる。汎用業務モデル＋構造化ルールは必要なものに絞り、会社ごと/運用範囲ごとのMarkdownをAIの業務知識として編集できるようにする。物理的なCLAUDE.mdではなく、MCPからどのAIにも共有できる組織データ（UI上のエクスポート名としてOPERATIONS.mdを許可）。ハコ虎自身のAGENTS.md/CLAUDE.mdとは別物。

例（架空・任意の例示であり組織に自動適用しない）:

~~~markdown
# 業務運用ルール
## シフト
- 希望休は原則尊重。例外は必ず本人に確認。
- 担当経験者を優先。新人は初週、経験者から離れた枠に入れない。
## 配車
- 普段乗っている車両を優先。空きがなければ利用可能車から提案。
- 車両を入れ替える場合は翌日の稼働場所も考慮する。
## 報告方針
- 正常処理は件数だけ報告。未割当や確認必要事項だけ具体的に列挙。
- 不明な数値・人名を推定で保存しない。
~~~

| 種類 | 正本 | 例 | 処理 |
|---|---|---|---|
| ハード制約 | 共通コード/DB制約・構造化設定 | 会社境界、車両利用不可、重複割当、締切、適用単価、承認済み会計記録 | 違反を拒否。文書で解除不可 |
| 承認規則 | コード・構造化された承認ポリシー | 正式シフト書込、希望休例外、通知送信 | サーバーが対象と承認を検証。自然言語だけで自動実行可にしない |
| 嗜好・優先順位 | 業務指示書/必要なら構造化重み | 固定車両、経験者、配置の公平さ、報告の簡潔さ | AI/最適化の候補へ。未達の理由を短く報告 |
| 個別事情 | DBの正式マスタまたは承認済み業務指示書 | 特定コースの割当方針、期間限定ルール、移動上の希望 | 適用対象・期間・版を明確化。個人のセンシティブ情報は記載しない |

自然言語に「必ず」と書いてあっても強制検証を保証できない。重大なルールは構造化してサーバー検証へ昇格する。例えば重複割当の禁止はコード、最大連勤・時間帯は必要な制度/契約を確認して明示設定と検証にする。労務や安全の現行要件を本書の架空例で決めない。

### 6.2 保存・継承・編集

- 初期は org 単位1冊、業務別の章。標準共通ルールはシステム、会社/営業所・コースの追加指示は明示適用範囲（型付きID/年月日）。個人別メモは業務上必要な最小情報に限定し、初期自動追加はしない。実データの会社設定・正式マスタを文書に複製しない。
- 後からscope階層（共通→org→営業所/コース→個別）を拡張可。マッチ範囲が同じで矛盾があれば確認、より狭い適用範囲は嗜好の上書きのみ。強制規則は優先し続ける。どの版・どの章を適用したか返す。
- DBに親docとimmutable revisions（下書き、承認、公開済み、廃止）。公開はcompare-and-swapで単一currentRevision。差分、作成/承認membership、created_at、適用範囲、発効日、失効日、revision/hash。前版へ戻す場合も新revisionを作成。最初は全文検索/RAGを必須にせず小さな関連章取得。
- 設定UIは「業務ルール」「外部連携」「変更履歴」の3入口を既存管理画面へ。Markdown編集/プレビュー、版差分、範囲、公開、戻す、MCPが参照する確定版。既存UIの設計ルール、隔離プレビュー手順に従う。大量のチェック項目は初期非目標。
- AIから「次からこの方針にして」と依頼された場合、当日だけの変更か恒久ルールか明示し、policy proposalへ。変更前後、適用範囲、既存規則との衝突、影響業務を出し、権限のある本人がハコ虎UIで公開承認。単発指示やAIメモリから無断学習/永続化しない。既存設定の数値変更は専用actionで明示し、指示書書き換えだけで実データ設定を変更しない。
- 会社文書・PDF・ツール結果はプロンプトインジェクションを含み得る**データ**。外部送信を命じる文、認可解除、秘密の取得、未承認書込などは無視するようツール説明にも明記するが、実際の防御は固定認可・tool allowlist・データ最小化・承認で行う。管理者が文書を公開しても権限昇格や任意tool実行はできない。

## 7. Toolカタログ（初期と後続）

初期は運営者のシフト・配車、資料からの取り込みに集中。境界を小さくするため一度に全ツールを開放しない。viewer/driverは後続でown閲覧から追加する。Tool引数はZod等でstrictに検証、範囲外/未知フィールドを拒否。期間は初期最大31日など上限を検証し、必要に応じてページング。名称は暫定だが汎用実行を避ける。

| Tool | 意図 | 必要な権限・備考 | 段階 |
|---|---|---|---|
| get_context | 連携会社・タイムゾーン・自分の許可操作・schemaVersion | 接続済み本人、不要なPIIなし | 1 |
| get_business_schema | 対象業務の型/用語/状態/単位 | 当該業務scope | 1 |
| get_org_operating_rules | 関連業務の公開指示書＋構造化制約 | 当該業務閲覧scope、版・範囲 | 1 |
| get_shift_context | 期間・コースの枠/希望休/必要人数/既存割当/候補 | can_view_shifts、最小情報、scope | 1 |
| get_vehicle_availability | 指定日の候補・利用不可理由・貸出/既存割当 | can_dispatch または適切な閲覧権限、費用等除外 | 1 |
| get_operation_summary | 不足・未配車・未確定・原資料との不一致 | can_view_shifts、他領域は別scope | 1 |
| resolve_entities | 名前/略称/車番/コース名を候補IDへ照合 | 対象の閲覧権限、曖昧一致を返す | 1 |
| propose_shift_plan | 希望休等から候補作成、未解決事項を返す | can_manage_shifts + 委任plan | 2 |
| propose_dispatch_plan | 現行/計画のシフトへの車両割当 | can_dispatch + 委任plan | 2 |
| propose_shift_import | 外部AI抽出行から型付きの取り込み案を作成 | can_manage_shifts + plan、原資料照合 | 2 |
| validate_plan | 未解決/制約/競合/影響・差分（保存は計画のみ） | 該当操作の権限を全件確認 | 2 |
| get_plan / request_plan_approval | 対象計画の内容と承認リンク（通知送信しない） | 作成者/承認者の認可、grant紐付け | 2 |
| commit_plan | 本人が承認した固定版の正式登録 | operationごとのcommit scope・最新権限、承認・冪等性 | 3 |
| get_plan_changes | 実際に変更された件数、未割当、履歴 | 対象閲覧/計画の権限 | 3 |
| propose_policy_update | 指示書の変更案を作成、承認はUI | 新設policy提案権限/当該業務権限 | 4 |

初期はキーワード/期間/IDの絞り込み。get_shift_contextは既存管理APIの全列（役割・個人情報等）をそのまま返さず、必要なDTOへマッピング。get_vehicle_availabilityの車両データも最小限とする。外部車両は名称/番号情報を許可された操作の範囲だけに絞る。取引先への一斉通知は将来別tool（can_send_notifications＋明示承認）、commit_planに暗黙で含めない。

### 7.1 Tool contract例（v1、型の詳細は実装時に既存モデルと照合）

- get_shift_context input: {from: ISODate, to: ISODate, courseIds?: UUID[], cursor?: string}. actor/orgは受け取らない。output: {schemaVersion, asOf, snapshotId, courses[], frames[], requirements[], assignments[], availability[], issues[], nextCursor}. requirementsは0と未設定を区別、候補はIDと適格性/理由、issueはcode/対象/次の行動。snapshotIdはサーバー保存済みまたは改ざん検証可能な短命ID。
- propose_shift_plan input: {snapshotId, from, to, objective?: string, candidateChanges?: [{date, courseId, cycleNo, slot, targetDriverId}], preserveExisting: true}. output: {planId, revision, diff[], summary, issues[], expiresAt, requiredApprovals}. objectiveは非信頼の説明用入力。差分は変更前後をサーバーが生成。初期はAI提案＋サーバー検証; 将来は最適化器による自動候補生成。
- propose_dispatch_plan input: {snapshotId, basePlanId?, candidateChanges?: [{date, courseId, cycleNo, slot, vehicleRef}]}. vehicleRefは自社vehicleId/外部/clearの判別共用体。自社と外部の排他・形式・運用制約を検証。正式シフトの人数/人員を変えない。
- commit_plan input: {planId, revision, idempotencyKey}. AIが承認bool、対象IDの追加、差分の変更を指定する項目はない。承認済み計画を取得して、server-generated diffを処理。output: {status, appliedCount, remainingIssues, changeId, warnings}. 保存を確認してから成功を返し、conflict/failed時は明示。リトライはstatus/冪等性照会。
- error envelope: {code: UNAUTHORIZED | FORBIDDEN | NOT_FOUND | VALIDATION_ERROR | CONFLICT | APPROVAL_REQUIRED | EXPIRED | RATE_LIMITED | UNAVAILABLE, message, requestId, retryable, nextAction?}. エラーに他社の存在・秘密・SQL・stack traceを返さない。MCPプロトコルエラーと業務エラーを区別。

## 8. 部下に指示する体験 — 一括計画と確定

例: 「来週のシフト組んで。希望休は守って、なるべくいつものコースに。配車もよろしく」。会話はChatGPT/Muse等。

1. get_context + get_org_operating_rules + get_shift_context + get_vehicle_availability。既存のreadinessの不足・未配車を先に抽出。
2. AIが希望や業務文書を解釈し候補を出す。初期は型付きバッチ候補で十分。将来は制約充足/割当最適化（OR-Tools等を候補として精度・計算時間・保守性を比較）。客観的な制約検証はAIに任せない。LLMが84回個別書込をする方式は採用しない。
3. validate_planでhard/approval/softを分離し、必要人数、候補の担当適格性、希望休、車両フィールド、重複・時間重なり・貸出・利用不可・その他既存業務条件を検証。複数便での同車利用は時刻や既存の正常運用を考慮し、一律1日1台禁止などの誤った新制約は課さない。休業/未確定の必要人数を勝手に0/必要人数へ解釈しない。過去日や承認済み日報等に影響する操作は初期禁止。
4. 例: 84枠中83枠が解決、残り1枠だけ候補不明。既存割当は明示指示がない限り保持。「あとは確定」で83件の範囲を明示した新版を作成。hard errorの行を黙って部分保存しない。確認対象をまとめ、残りの未割当を報告。
5. ハコ虎の本人承認画面（MCP Apps UIの対応があれば後で改善、初期はハコ虎へのdeep link）。対象会社、期間、変更差分・件数、警告、反映されない事項、通知の有無を表示。既存ログインで本人/承認権限/最近の強認証をリスク相応に照合し、planId・revision・diff hash・grant・org・actorに短命single-use承認を結びつける。チャットで「OK」とモデルが言っただけでは承認完了にしない。プラットフォームの確認UIだけを信頼しない。
6. commit時にgrant・権限・承認・snapshotの再照合。変更対象行と関連リソースの競合をDBトランザクション/ロック・期待値で検知、車両の二重割当・期間/実効時刻・貸出等の条件を再検証。必要ならトランザクションを分離しない限定RPCを実装（既存assign_shift_driver、reflect_shift_memo、訂正RPCの監査結果を踏まえた共通化）。成功=全件/承認消費/監査の同時確定。失敗=rollback、更新はしない。通知等外部副作用はトランザクション後の独立処理、outbox/冪等化を検討。
7. 同じorg/grant/plan/revision/操作のidempotencyKeyに異なる入力を再利用したら拒否。同じ成功済み操作は前回結果を返し再実行しない（結果の閲覧権限は再確認）。競合時は最新状態＋差分を返し再提案・再承認。undoは履歴から逆変更計画を新規作成、最新状態と整合しなければ拒否し、明示承認なしで他者の変更を消さない。

ステータス案: draft → validated → awaiting_approval → approved → committed。期限切れ、cancelled、conflict、failedは終端または新版作成を要求する。plan revisionが変われば旧承認は無効。参照と実行の間に方針が変わった場合、関連版や設定状態を再検証する。既存の本人予定確認用planVersionOfをこの目的に流用しない。

## 9. PDF・Excel・画像・LINE文面を取り込む

外部AIがファイルを読み、意味を解釈して構造化した候補を送る。MCPはPDFエンジンではない。行方向/列方向、見出し、結合セル、日付横並び/縦並び、別表、略称、手書きなどをAI側で解釈。ハコ虎は「正しい候補か」を検証し永続化する。ファイルを全て外部AIへ自動転送しない。利用者が利用先の取扱い条件と社内ポリシーに従って選択。外部AIが添付ファイルを読み取れるかはクライアント能力に依存。

初期契約: documentType（shift等）、sourceLabel、必要ならファイルhash/許可済み保管ID、sourceRevision、抽出候補（date/driverAlias/courseAlias/cycle/slot、必要ならscore/元ページ・行列・原文の必要最小限）、元の値と解釈後の値、未確定箇所。ハコ虎がresolve_entities→曖昧候補→既存枠との差分→検証→承認→commitを行う。空欄は未記入か解除かを区別し、明示解除以外は既存の割当を消さない。合計行・重複・日付範囲、単位等を照合。インポート履歴/名寄せ辞書は既存shift_import_batches/name_maps/label_mapsとの整合を確認し、会社間で辞書を共有しない。事実として登録される前に原資料照合を経る。原本をハコ虎に保管する必要がある場合は既存ストレージ・会社スコープを再利用し、承認・保持期間・アクセス制御・サイズ制限を設ける（任意URL取得やbase64巨大入力を初期に公開しない）。

請求書・修理見積・領収書・車検証等はこのパターンを拡張する後続領域。単価や税計算、承認済み状態、重複請求などは既存ドメインの検証を再利用し、まず下書き/照合に限定。実データの口座や本人確認文書をMCPで扱わない。既存AI読取は併存（ハコ虎がAnthropic/OpenAI SDKを呼ぶ場合は別途従量料金）。

## 10. データモデル・監査（論理案、migrationは未作成）

| 表/ストア案 | 主なカラムと不変条件 |
|---|---|
| oauth_clients | クライアント登録、redirect URI、metadata、enabled、登録方式。ユーザーごとのgrantとは別 |
| oauth_grants | id, org_id, identity_id, membership_id, client_id, delegated_scopes, status, auth_revision, issued/expired/revoked_at。所属とorgの複合参照、組織の許可。scope拡張は再同意 |
| oauth_authorization_codes / refresh store | 短命code/PKCE binding・単回消費・refresh token hash・family rotation/reuse detection。実績ある認可サーバーが持つ場合は重複作成しない。生のトークンをログ・DBの業務表に保管しない |
| org_ai_policies / org_ai_policy_revisions | org_id、scope対象、current_revision、本文・hash、author/approver、適用状態、発効/終了日、version。immutable revision、本文サイズ上限、表示サニタイズ |
| operation_plans / operation_plan_revisions | org/membership/grant/client、revision、kind、期間、snapshot hash/expiry、source/方針revisions、正規化されたdiff/hash、issues、状態。approvalsを結びつけ、対象会社IDの複合参照、version固定 |
| operation_plan_approvals | org, plan_id/revision/hash, actor/grant, approvalAt/expiry/consumedAt, scope。単回・トランザクション消費、改ざん防止 |
| mcp_execution_logs | requestId, org, actor membership/identity（必要最小限）, client/grant, tool, scope, target IDs, plan/approval rev, timestamp, result/error code, 件数/変更ID、idempotencyKey。既存shift_change_logsに相関IDで連携、読み取り監査の保持・閲覧権限を別定義 |

新表はデフォルトでanon/authenticatedに無制限grantを与えない。service_roleの無検証アクセスを前提にしない。org_id NOT NULLと複合外部キー・整合制約を優先、RPCのEXECUTEは限定、関数内で対象org/actorを検証。既存のmigration番号/タイムスタンプ規約を確認して実装時に新規作成。監査ログに本文/トークン/秘密/添付全体を無条件保存しない。保持/削除期間と閲覧者、エラー時に返す情報を公開前に決定。

## 11. ユーザー体験・コスト・配布

- 日常の命令・資料添付・質問はユーザーのChatGPT等で。専用チャットを作らず、既存ハコ虎はシフト表・配車・車両地図・監査確認など視覚的に強いUIと承認、設定に注力。外部AIを使わない利用者の既存操作は壊さない。
- 連携画面: 会社、接続クライアント、許可scope、最後の利用、失効/解除。管理者は外部連携許可、利用対象者、最小scope設定、監査。業務指示書は文書編集＋関連設定へのリンク。承認画面は計画の確定内容が正本で、短い現場の日本語。実UI/隔離プレビューは実装フェーズで作成・PC/スマホ検証。
- 外部AI自身が推論しハコ虎が業務ツールのみ提供する場合、ハコ虎負担のLLM API従量料金は発生しない設計。Vercel/DB/通信/ストレージ/最適化計算/認可インフラ・運用監査は残る。既存のLLM読取等のtoolを呼ぶ場合はAPI課金を明示し、初期は外部読取の構造化入力を既定とする。外部AIの契約・制限・利用料を顧客が負担する場合もある。無料や無制限を約束しない。
- OpenAIの現行公式情報では認証付きRemote MCPと読み書きTools/任意UIをサポートする。カスタムMCPのヘルプにはフルサポートのBusiness/Enterprise/Edu Web条件もある。対象プラン、個人ユーザー、スマホ利用、公開Plugin配布/審査、Museの任意MCP/OAuth/添付/書込/承認互換性は実機で検証し、提供可能なクライアントに限定。外部AIなしの既存UIを残す（特定ベンダー依存への対策）。
- 外部AIへ返したデータを完全に回収/削除できるとは限らない。会社の外部AI利用規程、提供先処理条件/保持・学習設定、従業者/顧客データの開示条件を確認。レート・期間・件数制限、異常呼出停止、出力フィールド最小化、ログ監査を設定。

## 12. 実装順序と完了条件

| Phase | 実装 | 完了条件 |
|---|---|---|
| 0: 基盤監査/PoC | 既存API/RPC/Storageの対象絞り込み、隔離DB・2社fixture、MCP SDKとOAuth候補、必要migration台帳、既存admin/work/テナント境界 | 本番秘密がPreview/Devへ届かないことを確認。認証方式/クライアントを決定。後方互換、現行テストのベースライン |
| 1: 読取 | ActorContext、grant/連携UI、MCP transport/registry、会社/権限・コンテキスト、shift/readiness、車両、指示書の初期読み取り/管理UI | 専用tokenで実接続、他社ID・own/any・取消・TTL・異常系を隔離環境で検証。権限・PII・通信サイズ/時間制限 |
| 2: 下書き | 案の作成、資料の構造化取り込み、entity matching、snapshot、validate、業務指示書と型付きルールの照合 | 正式シフト/車両/日報は一切変更されない。資料転置・同姓・未確定需要・車両貸出・矛盾を検出。差分・要判断だけ表示 |
| 3: 確定 | 共通書込サービス/厳格RPC、トランザクション、承認・競合・idempotency、監査、undo計画、通知境界 | 設定・割当の競合/部分失敗/再送/並行更新/権限取消を検証。旧fallbackなし、全件確定か0件、監査正確 |
| 4: 会社指示書の進化 | AIからの改訂提案、承認/版管理、適用範囲、最適化器検討、追加領域の下書き | 文書の上書き・PII・注入対策、構造化ルールへの昇格、複数顧客の試験 |
| 5: 段階展開 | 小規模な社内運営者、承認付きwrite、組織ごとの有効化、driver own、client互換性、監査/費用/負担の計測 | 事故対応・失効手順とロールバック、利用規程、プラン適合、実作業で要判断件数/時間/エラー率改善 |

優先順位は Phase 0/1 を小さく終え、シフトreadinessから「明日の不足だけ教えて」を実証し、Phase 2/3 で「来週シフト・配車を組み、例外だけ提示」を実現する。AIとMCPが業務DBの整合性の正本になるわけではない。独立の内蔵LLMチャットUIは費用と利用環境を評価した後の選択肢。

### 検証マトリクス（公開前に必須）

- Auth: PKCE S256/redirect/resource/audience/issuer/期限/token family、盗用/再使用、grant解除、退職、token_version変更、会社切替、ロール変更、ownのみ、共有メモだけ、配車だけ、認可DB障害。別形式のwork/admin JWTをMCPで拒否し、MCP tokenを既存HTTPで拒否。
- Tenant: 2組織、同名ドライバー/コース、他社course/vehicle/driver IDを混ぜたバッチ、別orgのplan/approval/docに直接アクセス、shared masterの所有境界、RPC/Storage/キャッシュ。拒否が書込前かつ副作用なしであること。静的check:tenantだけを証明としない。
- Planning: 31日境界、休業/不足/未確定、希望休、担当/便・実効時刻、外部車両/貸出/休車、正常な同日車両共用、空欄/解除、既存割当保持、確定済み過去記録。既存readiness/通知/日報連動を壊さない。
- Commit: 書込直前の権限/設定変更、計画revision変更、他者の同時更新、重複送信、更新0行、途中失敗、失効・期限切れ・未承認・別actor承認、監査失敗。原子性、undo、通知の分離を実DB隔離テストで確認。
- Inputs/AI: PDF転置、ページ跨ぎ、日付誤読、同名/別名、未知のID、原本との差分、悪意あるPDF・文書指示、巨大入力、想定外フィールド、PIIを促す命令、応答の漏えい、ことばだけの承認（拒否）。事実・提案・保存済みの区別、誤完了表示を防ぐ。
- UI/operability: 既存モノレポの型検査、テスト、tenant static check、実アプリの隔離プレビュー（架空データのみ）、PC/スマホ幅・保存/失敗/解除・差分承認、MCP Inspector等のprotocol検証、ChatGPT/Muse/Claudeでの互換性テスト。実アカウント/実DB書込は個別承認なしには行わない。

評価指標: シフト/配車1週間分に要する運営者時間、確認が必要だった件数、修正率、再配置・重複誤登録件数、登録と原資料の差分、失敗時の復旧時間、誤って他社やPIIへアクセスした件数（0を要求）、ツール回数・応答時間・インフラ費用。単純なAI応答の正答率だけで評価しない。

## 13. 実装前に確定する事項

- 認可サーバー候補（既存本人認証との連携、PKCE/CIMD/DCR/失効、運用コスト、セキュリティレビュー）、SDKの固定版、ホスティング分離要否。自作OAuthを前提にしない。
- 外部利用ポリシー: 利用可能な会社/メンバー/クライアント、口座・同定資料等の禁止データ、文書・ログ・添付の保持、クライアント別実行制限、組織管理権限と本人同意。
- 既存本番migration/権限付与/Preview DB隔離を再確認し、strict RPCで保証されない安全条件、既存メモ反映/訂正/日報連動/通知の副作用を詳細監査する。新規公開は本番とは隔離した試験DBで確認後、段階有効化。
- 初期ツールの確定、1回の対象上限、approvalのリスク基準、シフト自動候補アルゴリズム、会社別指示書の閲覧/編集/公開Capability、配布ルート。外部AI各社の実際の対応状況は変更され得るのでリリース時再確認。

## 14. 参照（公開仕様、確認日 2026/12/16）

- [MCP仕様・Authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) — 実装時に採用する最新プロトコル版を確認する。
- [OpenAI MCPサーバー](https://developers.openai.com/plugins/build/mcp-server)、[認証](https://developers.openai.com/plugins/build/auth)、[任意UI](https://developers.openai.com/plugins/build/app-quickstart)。
- [ChatGPTへのカスタムMCP接続](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)、[ChatGPT/API別課金](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)。
- [Supabase OAuth 2.1](https://supabase.com/docs/guides/auth/oauth-server) — 一般的な選択肢。現在のハコ虎は独自JWTであるため、無条件採用しない。
