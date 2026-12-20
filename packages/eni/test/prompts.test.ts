import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EniStore, buildPrompt } from "../src/core/index.js";
import { createMcpServer } from "../src/mcp/server.js";

let dir: string;
let store: EniStore;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-prompt-"));
  store = await EniStore.open(dir, { autoCommit: false });
  await store.init("テスト");
  await store.create({ kind: "idea", title: "会員機能" });
  await store.create({
    kind: "requirement",
    title: "ログインできる",
    links: ["IDEA-001"],
    body: "## 受け入れ条件\n\n- メールとパスワードでログインできる\n",
  });
  await store.create({ kind: "design", title: "認証の構成", links: ["REQ-001"], body: "```mermaid\nflowchart LR\n a-->b\n```" });
  await store.create({ kind: "task", title: "ログイン画面を作る", links: ["REQ-001", "ARCH-001"], priority: "must" });
  await store.create({ kind: "test", title: "メールとパスワードでログインできる", links: ["REQ-001"] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function connect() {
  const server = createMcpServer(store);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(b);
  return client;
}

describe("作業手順のプロンプト", () => {
  it("MCP のプロンプトとして公開する", async () => {
    const client = await connect();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(["next_task", "breakdown", "change_impact"]);
    const breakdown = prompts.find((p) => p.name === "breakdown")!;
    expect(breakdown.arguments).toEqual([expect.objectContaining({ name: "requirementId", required: true })]);
  });

  it("next_task はタスクの背景とテスト、手順を埋め込む", async () => {
    const client = await connect();
    const r = await client.getPrompt({ name: "next_task", arguments: {} });
    const text = (r.messages[0].content as { text: string }).text;
    expect(r.messages[0].role).toBe("user");
    expect(text).toContain("TASK-001 ログイン画面を作る");
    expect(text).toContain("REQ-001 ログインできる");
    expect(text).toContain("メールとパスワードでログインできる"); // 要件本文
    expect(text).toContain("ARCH-001");
    expect(text).toContain("IDEA-001");
    expect(text).toContain("TEST-001");
    expect(text).toContain("eni_update で TASK-001 の状態を doing にする");
  });

  it("next_task は作業中のタスクなら doing にする手順を省き、ID 指定も受け付ける", async () => {
    await store.create({ kind: "task", title: "API を作る", links: ["REQ-001"] });
    await store.update("TASK-001", { status: "doing" });
    const doing = await buildPrompt(store, "next_task", {});
    expect(doing).toContain("TASK-001");
    expect(doing).not.toContain("doing にする");
    const picked = await buildPrompt(store, "next_task", { taskId: "TASK-002" });
    expect(picked).toContain("TASK-002 API を作る");
    expect(picked).toContain("指定されたタスク");
  });

  it("タスクがなければ要件から分解するよう促す", async () => {
    await store.update("TASK-001", { status: "done" });
    const text = await buildPrompt(store, "next_task", {});
    expect(text).toContain("取り組めるタスク");
    expect(text).toContain("REQ-001");
    expect(text).toContain("eni_create_many");
  });

  it("breakdown は要件・設計・既存タスクを示す", async () => {
    const text = await buildPrompt(store, "breakdown", { requirementId: "REQ-001" });
    expect(text).toContain("## 要件");
    expect(text).toContain("ARCH-001 認証の構成");
    expect(text).toContain("TASK-001 ログイン画面を作る");
    expect(text).toContain('eni_tests_from_requirement（requirementId: "REQ-001"）');
  });

  it("change_impact は下流を段ごとに示す", async () => {
    const text = await buildPrompt(store, "change_impact", { id: "REQ-001", change: "SSO も使えるようにする" });
    expect(text).toContain("SSO も使えるようにする");
    expect(text).toContain("IDEA-001"); // 根拠
    expect(text).toContain("### 直接リンクしているもの");
    expect(text).toMatch(/TASK-001[\s\S]*TEST-001|TEST-001[\s\S]*TASK-001/);
  });

  it("誤った引数はエラーを返す", async () => {
    const client = await connect();
    await expect(client.getPrompt({ name: "breakdown", arguments: { requirementId: "TASK-001" } })).rejects.toThrow(
      "要件ではありません",
    );
    await expect(client.getPrompt({ name: "breakdown", arguments: { requirementId: "xyz" } })).rejects.toThrow(
      "形式が正しくありません",
    );
    await expect(client.getPrompt({ name: "next_task", arguments: { taskId: "REQ-001" } })).rejects.toThrow(
      "タスクではありません",
    );
  });
});
