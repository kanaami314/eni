# エニ（eni）の開発ガイド

このリポジトリは、エニ自身の開発をエニで管理しています（`.eni/`）。

## 作業の流れ

1. `eni_next_task`（MCP）で次のタスクと背景の要件・設計を読む（`/mcp__eni__next_task` プロンプトなら手順ごと受け取れる）。MCP サーバーは `packages/eni/dist` を使うので、つながらないときは `npm install && npm run build` をしてから再接続する。それでも使えないときは `.eni/tasks/` を直接読むか `npm run -s eni -- prompt next_task` を使う
2. 着手したらタスクを `doing` にする
3. 実装し、`npm run build && npm test` を通す
4. 終わったらタスクを `done` にし、関係するテスト項目（`.eni/tests/`）を確認して `pass` / `fail` にする
5. 気づいた改善点は `eni_create` で `improvement` として残す

`.eni/` への書き込みはエニが自動でコミットするので、手で `git add .eni` する必要はありません。

## 構成

- `packages/eni/src/core` — `.eni/` の読み書き、リンク、trace、Git 記録、issue 作成（UI と MCP の共通部分）
- `packages/eni/src/mcp` — MCP サーバー（stdio）
- `packages/eni/src/server` — Web UI 向け HTTP API（Hono）
- `packages/eni/src/cli` — `eni` コマンド
- `packages/web` — Web UI（React + Vite）

## 決まりごと

- 画面・メッセージ・コメントは日本語
- 新しい処理は core に置き、MCP と API はそれを呼ぶだけにする
- 振る舞いを変えたら `packages/eni/test` にテストを足す
- コミットは Conventional Commits（`feat:` `fix:` `docs:` など）、ブランチから PR で main に入れる
