---
id: TASK-013
kind: task
title: UI と AI の同時編集を楽観ロックで検知する
status: done
priority: should
links:
  - REQ-001
  - IMP-002
created: 2026-12-20T04:26:02.285Z
updated: 2026-12-20T04:26:02.285Z
---

update に baseUpdated を渡すと、編集を始めたあとに別の誰かが保存していた場合は上書きせず conflict（API は 409）にする。

- Web UI は保存時に baseUpdated を送り、衝突したら書きかけを残したまま「最新を読み込む／上書きする」を選べる
- MCP の eni_update も baseUpdated を受け取る
- updated は同じミリ秒の保存でも必ず進む
