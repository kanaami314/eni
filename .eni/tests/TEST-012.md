---
id: TEST-012
kind: test
title: 改善メモから issue を作り、URL がメモに残る
status: pass
links:
  - REQ-004
created: 2026-12-19T21:58:12.037Z
updated: 2026-12-20T04:23:45.654Z
---

## 確認手順

1. 改善メモを1件作る
2. 「issue にする」を押す

## 期待結果

改善メモから issue を作り、URL がメモに残る

## メモ

`packages/eni/test/github.test.ts` で、GitHub API（トークン）と gh CLI の両方の経路を差し替えて確認した。issue の URL と「issue化済み」がメモに残ること、ラベル起因の 422 でラベルなしに作り直すこと、失敗時にメモが変わらないこと、二重に作らないことを確認済み。
