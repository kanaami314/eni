# エニ（eni）

企画から実装、保守運用までを伴走する開発支援ツールです。

アイデア・要件・設計・タスク・テスト・改善メモを、リポジトリ内の `.eni/` に Markdown で保存し、成果物どうしをリンクでつなぎます。人は Web UI から、生成 AI は MCP から同じデータを読み書きし、変更はすべて自動で Git にコミットされます。

```
アイデア ─→ 要件 ─→ 設計 ─→ タスク ─→ テスト ─→ 改善
   ↑                                              │
   └──────────── 改善が次のアイデアへ ─────────────┘
```

## できること

| 工程 | できること |
| --- | --- |
| アイデア | 1行で登録し、状態（メモ／検討中／採用／却下）で育てる。採用したら要件のたたき台を自動で作る |
| 要件 | ユーザーストーリーと受け入れ条件を Markdown で書く。タスクとテストの進み具合が見える |
| 設計 | Mermaid の構成図を書いて画面で見る |
| タスク | カンバン（Todo／Doing／Done）。要件で絞り込み、優先度（Must／Should／Could）で次のタスクを決める |
| テスト | 要件の「受け入れ条件」からテスト項目を洗い出し、OK／NG を記録する |
| 改善 | 使いながら気づいたことを溜め、GitHub issue にする |
| スケジュール | タスクに開始日と期限、節目にマイルストーン（MS-001）を付け、カレンダーとタイムラインで見る。期限切れ・期限間近は画面とブラウザ通知で知らせる |
| ノート | メモ帳のように書き、Excalidraw で絵や概念図を描いてアイデアを膨らませる。アイデアとつなげられ、AI も図の中の文字まで読める |
| 全工程 | リンクをたどって根拠と影響範囲を見る。Git の履歴から、成果物ごとに過去の内容へ戻す |

## ターミナルを使わずに始める（Windows）

Node.js などのインストールは不要です。

1. [eni-windows-x64.zip](https://github.com/kanaami314/eni/releases/download/latest-windows/eni-windows-x64.zip) をダウンロードして展開します
2. 中の `eni.exe` をダブルクリックします（初回に「Windows によって PC が保護されました」と出たら、「詳細情報」→「実行」）
3. 初回だけ、管理するフォルダを選ぶ画面が出ます。`.eni/` がなければ作ります
4. いつものブラウザでエニの画面が開きます。黒いウィンドウを閉じると止まります

別のフォルダを開くときは、そのフォルダを `eni.exe` にドラッグするか、同梱の「フォルダを選び直す.cmd」をダブルクリックします。zip は main に変更が入るたびに自動で作り直されます（[Releases](https://github.com/kanaami314/eni/releases/tag/latest-windows)）。

自分で作るときは、`npm run build` のあと `npm run build:exe -w packages/eni` で `packages/eni/build/exe/` に実行ファイルができます（動かした Node と同じ OS 用）。

## はじめかた

Node.js 20 以上が必要です。管理したいリポジトリで次を実行します。

```bash
cd ~/work/my-app      # 管理したいリポジトリ
npx eni-cli init      # .eni/ を作る
npx eni-cli serve     # → http://127.0.0.1:4000 を開く
```

`--root` でフォルダを指定することもできます（例: `npx eni-cli serve --root ~/work/my-app`）。
`npm install -g eni-cli` でインストールすると、`eni` コマンドとして使えます（`eni` という npm パッケージ名は別に存在するため、パッケージ名は `eni-cli` です）。

`eni serve` は既定で `127.0.0.1` だけで待ち受け、`localhost` / `127.0.0.1` / `::1` 以外の Host と、別サイトからの書き込みを 403 で拒否します。別の端末から開くときは `--host 0.0.0.0` に加えて、そのときのホスト名を `ENI_ALLOWED_HOSTS=my-pc.local` のように（カンマ区切りで）指定してください。

### AI から使う（MCP）

Claude Code の場合、管理したいリポジトリで次を実行します。

```bash
claude mcp add eni -- npx -y eni-cli mcp --root .
```

そのあと Claude Code に「エニの次のタスクをやって」と頼むと、`eni_next_task` でタスクと背景（要件・設計）を読み、実装し、終わったらタスクを Done にします。
Claude Desktop など他の MCP クライアントでも、コマンド `npx -y eni-cli mcp --root <対象のパス>` を登録すれば使えます。

このリポジトリ自身にも `.mcp.json` が入っているので、ここで Claude Code を開くとエニの開発をエニで管理できます（先に `npm install && npm run build` が必要です）。

#### MCP ツール

| ツール | 内容 |
| --- | --- |
| `eni_overview` | 件数、最近の更新、次のタスク |
| `eni_list` / `eni_get` | 一覧（種類・状態・キーワードで絞り込み）／1件と前後のリンク |
| `eni_create` / `eni_create_many` / `eni_update` / `eni_delete` | 作成・まとめて作成・更新・削除 |
| `eni_next_task` | 次のタスクと、その背景（要件・設計・アイデアの本文）と関連テスト |
| `eni_trace` | 根拠（upstream）と影響範囲（downstream） |
| `eni_schedule` | 期限切れ・期限間近、期間内の予定、マイルストーンと進み具合、日付のないタスク |
| `eni_requirement_from_idea` | アイデアから要件のたたき台を作る |
| `eni_tests_from_requirement` | 受け入れ条件からテスト項目を作る |
| `eni_issue_from_improvement` | 改善メモから GitHub issue を作る（`dryRun` で下書き確認） |
| `eni_history` / `eni_restore` | 変更履歴／過去の内容に戻す |

#### MCP プロンプト（作業手順）

よく使う作業の手順を、その時点の成果物の中身つきで渡すプロンプトです。Claude Code ではスラッシュコマンドとして使えます。

| プロンプト | Claude Code での呼び方 | 内容 |
| --- | --- | --- |
| `next_task` | `/mcp__eni__next_task [taskId]` | 次のタスク（または指定したタスク）を、背景の要件・設計と関連テストつきで渡し、Doing → 実装 → Done → テスト結果の記録まで進めさせる |
| `breakdown` | `/mcp__eni__breakdown REQ-001` | 要件を 30分〜半日のタスクに分け、受け入れ条件からテスト項目を作らせる |
| `change_impact` | `/mcp__eni__change_impact REQ-001 変えたいこと` | リンクをたどって影響を受ける設計・タスク・テストを洗い出し、更新させる |

プロンプトに対応していない AI ツールでは、`eni prompt next_task` などで同じ文面を表示して貼り付けられます。

### CLI

```
eni init [--name <名前>]     .eni/ を作る
eni serve [--port 4000]      Web UI と API を起動する
eni mcp                      MCP サーバーを stdio で起動する
eni add <種類> <タイトル>     成果物を作る（idea, requirement, design, task, test, improvement）
eni list [<種類>]             一覧
eni next                     次に取り組むタスク
eni prompt <名前> [引数...]   AI に渡す作業手順を表示する（next_task, breakdown, change_impact）
共通: --root <フォルダ>  --no-commit
```

## データの形

成果物は1件1ファイルです。手で編集しても構いません。

```
.eni/
  config.yaml
  ideas/IDEA-001.md
  requirements/REQ-001.md
  design/ARCH-001.md
  tasks/TASK-001.md
  tests/TEST-001.md
  improvements/IMP-001.md
  notes/NOTE-001.md           # ノートの本文
  notes/NOTE-001.excalidraw   # ノートの手描き（Excalidraw 形式。excalidraw.com でも開ける）
```

```markdown
---
id: TASK-003
kind: task
title: ログイン画面のバリデーションを実装する
status: doing
priority: must
links:
  - REQ-001
  - ARCH-001
created: 2026-12-20T00:00:00.000Z
updated: 2026-12-20T00:00:00.000Z
---

本文（Markdown）
```

リンクは下流から上流へ張ります（タスク → 要件、テスト → 要件、要件 → アイデア、設計 → 要件）。

- 書き込みのたびに `.eni/` の変更だけをコミットします。作業中の別の変更は巻き込みません
- issue 作成には `GITHUB_TOKEN`（または `GH_TOKEN`）か、ログイン済みの `gh` CLI を使います。リポジトリは `git remote origin` から決めます（`.eni/config.yaml` の `githubRepo` で上書き可）

## 開発

```bash
npm install
npm run build        # packages/eni（tsc）と packages/web（Vite）をビルド
npm test             # vitest
npm run serve        # このリポジトリ自身の .eni/ を開く
npm run dev          # UI の開発サーバー（別ターミナルで npm run serve を動かしておく）
```

```
packages/
  eni/   コア（.eni/ の読み書き・リンク・Git）、MCP サーバー、HTTP API、CLI
  web/   Web UI（React + Vite + Mermaid）
```

### npm への公開

```bash
npm run build
npm run smoke -w packages/eni    # tarball を空のフォルダに入れて eni コマンドを試す
npm publish -w packages/eni      # prepack で Web UI（packages/web/dist）と LICENSE を同梱する
```

バージョンは `packages/eni/package.json` の `version` が CLI と MCP サーバーにそのまま使われます。

開発の進め方とバックログは、このリポジトリの `.eni/` で管理しています（`npm run serve` で見られます）。

## ライセンス

[MIT](LICENSE)
