---
id: TASK-012
kind: task
title: Windows 用の eni.exe（Node 同梱）を Releases で配布する
status: done
links:
  - IMP-007
created: 2026-12-20T04:03:22.092Z
updated: 2026-12-20T04:05:00.000Z
---

利用者が選んだ B案（いつものブラウザのタブで開く）。Node.js の Single Executable Application で、Node と Web UI を同梱した eni.exe を作る。

- `eni start`（eni.exe のダブルクリック）：前回のフォルダ → なければ Windows のフォルダ選択画面。`.eni/` がなければ作り、空いているポートで起動して既定のブラウザで開く。同じフォルダのエニが動いていれば使い回す
- フォルダを eni.exe にドラッグすると、そのフォルダで起動する
- `npm run build:exe -w packages/eni` で作り、`smoke:exe` で確認する。CI は Ubuntu と Windows で両方確かめる
- main に入るたびに GitHub Actions が Releases の `latest-windows` に eni-windows-x64.zip を置き直す
- ローカル API の Origin / Host チェックはそのまま（127.0.0.1 だけで待ち受ける）
