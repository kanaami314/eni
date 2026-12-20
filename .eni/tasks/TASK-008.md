---
id: TASK-008
kind: task
title: npm パッケージとして公開し npx eni で使えるようにする
status: doing
priority: should
links:
  - IDEA-001
created: 2026-12-19T21:58:11.947Z
updated: 2026-12-20T02:24:15.968Z
---

## やったこと

- パッケージ名を `eni-cli` にした（`eni` は npm で別パッケージが使用済み）。インストール後のコマンド名は `eni`
- `prepack` で `packages/web/dist` と LICENSE を `packages/eni/` に同梱し、`npx eni-cli serve` で Web UI が出るようにした
- CLI と MCP サーバーのバージョンを `package.json` から読むようにした
- `npm run smoke -w packages/eni`：tarball を空のフォルダに入れて `init` / `add` / `list` / `serve` を試す（CI でも実行）

## 残り

- `npm publish -w packages/eni`（npm のログインが必要なため人が行う）
