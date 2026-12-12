# 計画書：Studio の鍵（セキュリティ点検 5章 S-1〜S-6）

- 作成：2026-12-13　札「Studio の鍵」（司令塔「AppHarborの司令塔（1回目）」から）
- 元：`_司令塔/報告/セキュリティ点検.md` 5章（点検 2026-12-12、Studio `94200b6`・SDK `c0b7d7a`・本体 `73291d78`）
- **本番 DB は変えない。** S-7・S-8 は本体の別ファイル（`lib/github/client.ts`・`app/platform/apps/studio/actions.ts`）なので、この札では扱わない（申し送り）

## 0. とりさんの答え（2026-12-13、司令塔経由。4問とも「おすすめ」）

| 問い | 決まったこと |
|---|---|
| 1 置き場（Storage）の扱い | 社内（`trust: internal`）のカートリッジは**警告どまり**、社外はエラー。Studio の移行（Stage 2→3）は置き場づくりの文を**実行せずに飛ばす** |
| 2 大画面テスト v0.1.12 が不合格 | 大画面テストのリポジトリで版を **v0.1.14**（v0.1.13 の印は既に別の中身＝v0.1.12 と同じものに付いていたので、動かさず一つ先へ） に上げてタグを付け、登録簿をそれに向ける |
| 3 誰でも開ける Vercel の Studio | とりさんが Vercel で **Deployment Protection** を入れる（手順は 6章）。コードでも Vercel 上の危ない操作を断る |
| 4 本体の SDK の版上げ | この札の本体 PR に含める（`package.json`・`package-lock.json` の SDK の行） |

## 1. 調べて分かった事実（実測・2026-12-13）

- 手元の Studio の移行先（`STUDIO_CLOUD_SUPABASE_DB_URL`）は **GridTask の Supabase**（本番 AppHarbor ではない）。同じ箱に蔵・セッション台帳がある
- Studio が外の DB に入るときは全部 service_role のキー（`lib/sdk-mock/supabase-real.ts`）。anon・authenticated の権限を消しても Studio は壊れない
- **Vercel の Studio（`app-harbor-studio.vercel.app`）は誰でも開ける。** `/api/studio/health`・`/api/cartridges`・`/api/db/tables` がログイン無しで 200（読むだけで確認）。DB の行き先は `studio-cloud`
- 本番の登録簿が指す **daigamen-test v0.1.12 は今の検査（v0.5.2）でもエラー19件**（`dataAccess` 未記入なのに getAdminSupabase を使用）。main（`b4e90a3`）は合格。違いは manifest の1行だけ
- 本体の main は branch protection を読めない（GitHub 無料プランの非公開リポ）。検査が「マージの必須条件」かは確かめられない
- 本体の中に直接置いた古いカートリッジ（minesweeper・patrol-navi・space-invaders・typingdash・yokoshoot、`mode: local`）は `dataAccess` 未記入で、今の検査でも新しい検査でも落ちる。登録簿から取るものではないのでビルド前の検査の対象外（参考）

## 2. 直すこと（リポジトリごと）

### 2-1. SDK（`appharbor-sdk`）v0.5.3 → **v0.6.0**

`kit/validate.mjs` を3つに分ける：`kit/imports.mjs`（S-3）・`kit/schema-sql.mjs`（S-5）・`kit/validate.mjs`（まとめ役）。

**S-3：import 先の一覧方式**（全カートリッジ）
- コメントを除いて、`import … from` / `import '…'` / `export … from` / `import()` / `require()` の読み込み先を全部集める（文字列の中の「import」は拾わない）
- 許すのは：SDK の入口（`@/sdk` `@/sdk/client` `@appharbor/sdk` `…/client` `…/types`）、カートリッジのフォルダの中への相対 import、ホストが同梱するパッケージ（react・react-dom・next・lucide-react・clsx・tailwind-merge・class-variance-authority・xlsx・recharts・@base-ui/react ＋ ホストが `allowedPackages` で足すもの）、Node 標準のうち安全なもの（crypto・path・url・util・buffer・events・querystring・zlib・stream・string_decoder・assert・test）
- エラーにするもの：一覧に無い先・`import()`/`require()` の引数が文字列でない・フォルダの外への相対 import・`@supabase/*` の直接 import（`import type` は可）・`@/` で始まるホストの内部
- **scoped（マスターキー禁止）だけ**：`getAdminSupabase` という名前がコードに出たらエラー（別名 import も）、SDK の名前空間 import（`import * as` / `export *` / `import()` / `require()`）はエラー、`process.env` を読んだらエラー（`NODE_ENV` は可）

**S-5：schema.sql を文ごとに判定**
- `'…'` `$$…$$` とコメントを考えて文に分け、種類と相手を判定する
- 許す文：自分の頭（prefix）の付いた表・索引・決まり（policy）・トリガー・関数・ビュー・型の CREATE/ALTER/DROP、自分の表への GRANT/REVOKE・INSERT/UPDATE/DELETE、COMMENT、自分の表の realtime 追加
- エラー：自分の頭以外への ALTER/DROP/GRANT/POLICY/INSERT・RLS を外す・持ち主の変更・SECURITY DEFINER・頭の無い関数名（ホストの関数の上書き）・anon/public への GRANT・スキーマ単位の GRANT・`CREATE EXTENSION`・`ALTER DEFAULT PRIVILEGES`・`SELECT …`・中身を検査できない DO ブロック・`security_invoker` の無いビュー・それ以外の一覧に無い文
- **Storage の置き場づくり**（`storage.buckets` への INSERT・`storage.objects` の決まり・それだけの DO ブロック）：`trust: 'internal'` は警告、それ以外はエラー
- 新しいオプション：`trust`（省略時は `'external'`＝厳しい側）・`allowedPackages`
- `classifySchemaSql()` を外に出す（Studio の移行が使う）
- prompts/cartridge-author.md の import 規約の表を新しい一覧に合わせる。README に「検査の限界」（fetch で外へ送る等は静的には見ない。根本は scoped を物理的に仕切ること）

### 2-2. Studio（`AppHarborStudio`）v0.1.0 → **v0.2.0**

**S-1：studio スキーマの鍵を開け直さない**（本体の `20260726220900_lockdown_studio_schema.sql` と揃える）
- `lib/sdk-mock/db-base-supabase.sql`：anon・authenticated への GRANT を消す。service_role だけに付ける。anon・authenticated から REVOKE、studio の全表で RLS を有効、既定の権限も anon・authenticated から外す
- `lib/sdk-mock/cloud-supabase-setup.ts`：判定を「service_role に USAGE があるか」に。anon・authenticated に権限が残っていたら「開いている」として閉じる（REVOKE）。自動 GRANT を anon に付ける処理は消す
- `app/api/cartridges/[appId]/migrate/route.ts`：3b の再付与を service_role だけに

**S-2：移行は検査してから、studio スキーマの中だけ**
- 実行前に `lintCartridge`（SDK の検査、`trust: 'internal'`）。エラーがあれば移行しない
- schema.sql は `classifySchemaSql()` で文ごとに判定し、1つのトランザクションの中で `SET LOCAL search_path TO studio, extensions`（public を外す）にしてから、**自分の表の中だけの文**を1つずつ実行。置き場づくり（Storage）の文は実行せずに「飛ばした」と返す
- `public.` を明示した文があれば移行しない（search_path を変えても public に当たるため）
- schema.sql の適用は1つのトランザクションで、失敗したら全部巻き戻す（今は途中まで当たったまま残る）

**S-5（Studio 側）**：`install-to-appharbor`（本体へ PR を作る）も、検査にエラーがあれば作らない

**S-6：ふだんは手元の PC からだけ**
- `dev:raw` を `-H 127.0.0.1` に。`start`（3100）も `-H 127.0.0.1`
- スマホ実機テストは `npm run dev:lan`（supervisor に `--lan`）で起動したときだけ `0.0.0.0` で開く。起動ごとに合い言葉（乱数）を作り、子プロセスの環境変数 `STUDIO_LAN_KEY` と `.studio-lan-key`（gitignore）に置く。画面のスマホ QR は合い言葉入りの URL（`?k=…`）を出す。初回に `?k=` で来たら cookie にして URL から消す
- LAN モード中は**全部の要求に合い言葉**（cookie か `x-studio-key` 見出し）を求める。Next.js の proxy では相手の IP が取れず、Host 見出しは偽れるため。PC のブラウザ用に、起動時に合い言葉入りの URL を表示する。MCP（`mcp/http.mjs`）は `.studio-lan-key` を読んで見出しで送る
- ふだん（LAN でない）は Host 見出しが `localhost`・`127.0.0.1`・`[::1]` 以外なら断る（DNS rebinding よけ）
- **全 API**：`Origin` 見出しが自分と違う・`Sec-Fetch-Site` が `same-origin`/`none` 以外なら断る（悪いサイトを開いただけで叩かれるのを防ぐ）
- **危ない API**（ファイル・git・プロセス・外の DB・GitHub・任意 SQL）：Vercel 上（`VERCEL=1`）では一律に断る。対象：`cartridges/new`・`[appId]/{delete,push,migrate(POST),install-to-appharbor,reset,seed,type-check,claude-md(POST),db-source(POST),stage4-check(POST),check-updates}`・`db/query`・`fs/open`・`fs/pick-folder`・`mount`・`studio/{clean-start,data-reset,prod-server(POST),restart-dev,sample-seed}`
- 判定は `proxy.ts` に1か所でまとめ、純粋な関数（`lib/studio-guard.ts`）にして vitest で試す
- `@appharbor/sdk` を v0.6.0 に。`lib/cartridge-lint.ts` は `trust: 'internal'`（Studio のカートリッジは全部とりさんの作）

### 2-3. 本体（`appharbor`）v1.1.5 → **v1.1.6**（「他社の穴」#201・#202 が main に入った後に載せ直す）

触るのは S-4 の3ファイル＋登録簿＋説明の docs＋ `package.json`/`package-lock.json`（SDK の行と、本体の決まりによる `version` の行）。

**S-4**
- `cartridges-registry.yaml`：installed の全項目に `commit:`（40桁）を併記。冒頭の説明に「trust 未指定は external」「commit 必須」を書く。daigamen-test を v0.1.14 に
- `scripts/fetch-cartridges.js`（ビルド前）：
  - installed なのに `commit:` が無い／取ってきた中身のコミットが一致しない → **ビルド失敗**
  - 取ってきたカートリッジを SDK の検査にかけ、エラーがあれば**ビルド失敗**（`trust` 未指定は external。external で `privileged` もエラー）
  - 取得の失敗：CI・Vercel 上ではビルド失敗（今は黙って抜けたまま公開される）。手元の `npm run dev` では警告
  - `execSync` の文字列組み立てをやめ、引数で渡す（D-4：登録簿の値が命令に入る・トークン入り URL が記録に出る、も同時に塞ぐ。id・ref・repo の形も確かめる）
- `scripts/ci-check-cartridge-registry.mjs`：`trust` 未指定は external。非公開リポでトークンが無いスキップは**失敗**。`commit:` 必須・タグの中身と一致を確かめる。`commit` の変更も「変更あり」に数える
- `.github/workflows/cartridge-registry-check.yml`：検査スクリプトは **main 側（base）のもの**を動かす（PR が自分で検査を書き換えて通すのを防ぐ）。SDK を v0.6.0 に。スクリプト・ワークフロー自身の変更でも動かす
- docs：`docs/plan-cartridge-pipeline-redesign.md` に追記（commit 併記・ビルド前検査・external 既定）

### 2-4. 大画面テスト（`daigamen-test`）

- `manifest.json` の version を 0.1.14 にして main へコミット、`v0.1.14` のタグを打つ（本番は変わらない。本体の登録簿が main に入ったときに使われる）

## 3. 出す順（足す側が先）

1. **SDK** PR → マージ → タグ `v0.6.0`（消費側は `#v0.6.0`）
2. **Studio** PR（SDK v0.6.0 を使う）→ マージ → タグ `v0.2.0`
3. **大画面テスト** v0.1.14 のタグ（PR なし。1コミット＋タグ）
4. **本体** PR（#201・#202 の後の main に載せ直す）→ マージ＝本番のビルドが新しい検査で動く → タグ `v1.1.6`

マージはどれも司令塔の「答え：マージして」の後。

## 4. 既存のカートリッジは落ちないか（新しい検査 v0.6.0 で実測）

対象：全 cart-* の origin/main・cartridge-template・登録簿が指すタグ。社内扱い（`trust: internal`）。

| カートリッジ | 結果 | 中身 |
|---|---|---|
| daigamen-test（main） | 合格 | 警告2 |
| daily-log | 合格 | 警告2 |
| degree-360-feedback | 合格 | 警告8 |
| info-sender | 合格 | 警告1 |
| material-discrepancy-checker（main・v0.1.0・v0.1.1） | 合格 | 警告4（うち **Storage の置き場づくり 2件**） |
| monopoly | 合格 | 警告2 |
| **patrol-navi（main）** | **不合格（2件）** | ①関数 `set_corrective_updated_at` に頭（`patrol_`）が無い ②本体の `apps` 表への INSERT。ほかに Storage の警告3件 |
| vehicle-equipment | 合格 | 警告2 |
| versus-space-invaders | 合格 | 警告4 |
| cartridge-template（scoped） | 合格 | 0 |
| **daigamen-test v0.1.12（登録簿の今の指し先）** | **不合格（21件）** | 今の検査でも不合格。v0.1.14 で解消（エラー0・警告2） |

- patrol-navi は登録簿では `mode: local`（本体に直接置いた写し）なので、**本体のビルド前の検査には掛からない**。Studio の検査画面と移行・本体への PR 作成では止まる。直すかは司令塔が決める（直し方の案：関数名を `patrol_set_corrective_updated_at` に、`apps` への INSERT を消す）
- わざと悪く書いた見本（報告書の「すり抜け」の書き方 10 種と危ない SQL 15 種）は全部止まり、正しい書き方（`import type`・`NODE_ENV`・文字列の中の import）は止まらないことを確認した

## 5. 仮の決め（決め手が無いので、おすすめで進めたもの）

- SDK の検査の `trust` 省略時は **external**（厳しい側）。Studio は `internal` を明示して呼ぶ
- import の一覧にない npm パッケージは**エラー**（今のプロンプトでは「警告」と書いていた）。今のカートリッジで一覧外を使うものは無い
- LAN モードでは PC からの要求にも合い言葉を求める（Host 見出しを偽れるため）
- 本体のビルド前の検査で、**取得の失敗**は CI・Vercel では失敗、手元では警告
- 本体の検査ワークフローは main 側のスクリプトを動かす
- 本体の `version` は決まりどおり patch を上げる（1.1.6）
- Studio の版は 0.1.0 → 0.2.0（初めてタグを打つ）

## 6. とりさんの手作業：Vercel の Studio にログインを必須にする

1. https://vercel.com を開き、プロジェクト **app-harbor-studio** を選ぶ
2. 上の **Settings** → 左の **Deployment Protection**
3. **Vercel Authentication** を **On** にし、対象を **All Deployments**（本番の URL も含む）にする → **Save**
   - 「Standard Protection」だと本番の URL（app-harbor-studio.vercel.app）が守られないので、必ず本番も含む設定にする
4. 確かめ方：ログインしていないブラウザ（シークレットウィンドウ）で https://app-harbor-studio.vercel.app を開き、Vercel のログイン画面が出れば完了

※ プランによっては「本番も含む」設定が有料のことがある。選べなければ、プロジェクトを **Pause（一時停止）** するのが代わりの手（Settings → General の下の方）。

## 7. 申し送り（この札ではやらない）

- S-7（main への直接コミットの道）・S-8（古い指示文）：本体の別ファイル
- 本体の CI で、PR に入る `supabase/migrations/*.sql` そのものも同じ schema 検査にかける（S-5 の後半）
- Storage の置き場を本体側（migration）で作る形に移し、カートリッジの schema.sql から外す（資材チェッカー・巡視ナビ）
- scoped のカートリッジにマスターキーが物理的に届かない仕切り（S-3 の根本）
- 本体に直接置いた古いカートリッジ5つの `dataAccess` 記入
