---
id: TASK-009
kind: task
title: Claude Code 用の作業手順を MCP プロンプトとして提供する
status: done
priority: should
links:
  - REQ-002
created: 2026-12-19T21:58:11.949Z
updated: 2026-12-20T02:27:04.141Z
---

## やったこと

- MCP プロンプトを3つ追加（Claude Code ではスラッシュコマンドになる）
  - `next_task [taskId]`：タスク・背景（要件・設計・アイデア）・関連テストを埋め込み、Doing → 実装 → Done → テスト記録 → 改善メモ → 報告の手順を渡す
  - `breakdown <requirementId>`：要件・設計・既存タスクを示し、タスク分解とテスト項目の作成を頼む
  - `change_impact <id> [change]`：trace の下流を段ごとに示し、影響の洗い出しと更新を頼む
- 文面は `core/prompts.ts` で組み立て、MCP と CLI（`eni prompt`）から呼ぶ
- `store.taskContext(id)` を追加（指定したタスクの背景を取る）
- テスト: `test/prompts.test.ts`、stdio 経由でも動作を確認
