---
id: ARCH-001
kind: design
title: 全体構成
status: current
links:
  - REQ-001
  - REQ-002
  - REQ-003
created: 2026-12-19T21:58:11.943Z
updated: 2026-12-19T21:58:11.943Z
---

人もAIも、同じリポジトリ内のデータを読み書きする。

```mermaid
flowchart TB
  human[あなた<br/>ブラウザ・CLI] --> web[Web UI / CLI]
  ai[AIエージェント<br/>Claude Code など] -->|MCP| mcp[MCPサーバー]
  web --> core
  mcp --> core
  subgraph core[エニ コア]
    direction LR
    idea[アイデア] --> req[要件] --> design[設計] --> task[タスク] --> test[テスト] --> imp[改善]
    imp -.-> idea
  end
  core -->|保存・読込| data[(.eni/ Markdown + YAML)]
  data -->|自動コミット| git[Git]
  core -->|issue化| gh[GitHub]
```

## 決めたこと

- データベースは持たず、.eni/ のファイルを唯一の正とする
- AI の頭脳はエニに内蔵せず、MCP クライアント（Claude Code など）に任せる
- 書き込みのたびに .eni/ だけを Git にコミットする
- packages/eni（core・mcp・server・cli）と packages/web（UI）の2パッケージ構成
