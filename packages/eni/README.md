# eni-cli（エニ）

企画から実装、保守運用までを伴走する開発支援ツールです。

アイデア・要件・設計・タスク・テスト・改善メモを、リポジトリ内の `.eni/` に Markdown で保存し、成果物どうしをリンクでつなぎます。人は Web UI から、生成 AI は MCP から同じデータを読み書きし、変更はすべて自動で Git にコミットされます。

## 使いかた

Node.js 20 以上が必要です。管理したいリポジトリで実行します。

```bash
npx eni-cli init      # .eni/ を作る
npx eni-cli serve     # Web UI を起動 → http://127.0.0.1:4000
```

毎回 `npx` を打たない場合は `npm install -g eni-cli` で `eni` コマンドが入ります。

### AI から使う（MCP）

Claude Code の場合:

```bash
claude mcp add eni -- npx -y eni-cli mcp --root .
```

そのあと「エニの次のタスクをやって」と頼むと、`eni_next_task` でタスクと背景（要件・設計）を読んで実装し、終わったらタスクを Done にします。

作業手順のプロンプトも使えます: `/mcp__eni__next_task`（次のタスクに取り組む）、`/mcp__eni__breakdown REQ-001`（要件をタスクとテストに分解する）、`/mcp__eni__change_impact REQ-001 変えたいこと`（変更の影響を調べて反映する）。

### コマンド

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

詳しくは [GitHub のリポジトリ](https://github.com/kanaami314/eni) を見てください。

## ライセンス

MIT
