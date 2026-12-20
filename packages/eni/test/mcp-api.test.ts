import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EniStore, allowedHostsFor } from "../src/core/index.js";
import { createMcpServer } from "../src/mcp/server.js";
import { createApp } from "../src/server/app.js";

let dir: string;
let store: EniStore;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-mcp-"));
  store = await EniStore.open(dir, { autoCommit: false });
  await store.init("テスト");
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

function text(r: unknown): string {
  return ((r as { content: { text: string }[] }).content[0]).text;
}

describe("MCP サーバー", () => {
  it("全工程のツールを公開する", async () => {
    const client = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "eni_overview",
        "eni_list",
        "eni_get",
        "eni_create",
        "eni_create_many",
        "eni_update",
        "eni_next_task",
        "eni_trace",
        "eni_requirement_from_idea",
        "eni_tests_from_requirement",
        "eni_issue_from_improvement",
        "eni_history",
        "eni_restore",
      ]),
    );
  });

  it("AI が要件をタスクに分解し、次のタスクを取って完了にできる", async () => {
    const client = await connect();
    await client.callTool({ name: "eni_create", arguments: { kind: "requirement", title: "ログイン" } });
    const many = await client.callTool({
      name: "eni_create_many",
      arguments: {
        items: [
          { kind: "task", title: "画面を作る", links: ["REQ-001"], priority: "must" },
          { kind: "task", title: "API を作る", links: ["REQ-001"] },
        ],
      },
    });
    expect(text(many)).toContain("2 件");
    const next = JSON.parse(text(await client.callTool({ name: "eni_next_task", arguments: {} })));
    expect(next.task.id).toBe("TASK-001");
    expect(next.context[0].id).toBe("REQ-001");
    await client.callTool({ name: "eni_update", arguments: { id: "TASK-001", status: "done" } });
    expect((await store.get("TASK-001")).status).toBe("done");
  });

  it("誤った入力はエラーとして返す（例外で落ちない）", async () => {
    const client = await connect();
    const r = await client.callTool({ name: "eni_update", arguments: { id: "TASK-404", status: "done" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("TASK-404");
  });
});

describe("HTTP API", () => {
  it("作成・取得・更新・一覧ができ、エラーは適切なステータスを返す", async () => {
    const app = createApp(store);
    const post = await app.request("/api/artifacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "idea", title: "音声メモ" }),
    });
    expect(post.status).toBe(201);
    expect((await post.json()).value.id).toBe("IDEA-001");

    const patch = await app.request("/api/artifacts/IDEA-001", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "considering" }),
    });
    expect((await patch.json()).value.status).toBe("considering");

    const list = await (await app.request("/api/artifacts?kind=idea")).json();
    expect(list).toHaveLength(1);

    expect((await app.request("/api/artifacts/IDEA-999")).status).toBe(404);
    const bad = await app.request("/api/artifacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "idea", title: "" }),
    });
    expect(bad.status).toBe(400);
  });

  it("アイデア → 要件 → テスト項目の流れを API で回せる", async () => {
    const app = createApp(store);
    await store.create({ kind: "idea", title: "音声メモ" });
    const req = await (await app.request("/api/ideas/IDEA-001/requirement", { method: "POST" })).json();
    await store.update(req.value.id, { body: "## 受け入れ条件\n\n- 録音できる\n- 文字起こしされる" });
    const tests = await (await app.request(`/api/requirements/${req.value.id}/tests`, { method: "POST" })).json();
    expect(tests.value.map((t: { title: string }) => t.title)).toEqual(["録音できる", "文字起こしされる"]);
    const trace = await (await app.request("/api/artifacts/REQ-001/trace")).json();
    expect(trace.upstream[0].id).toBe("IDEA-001");
    expect(trace.downstream).toHaveLength(2);
  });
});

describe("ノートの手描き", () => {
  it("API で手描きを保存・取得でき、AI は eni_get で図の中の文字を読める", async () => {
    const app = createApp(store);
    await store.create({ kind: "note", title: "構想" });
    const empty = await app.request("/api/notes/NOTE-001/drawing");
    expect(await empty.json()).toEqual({ drawing: null });
    const put = await app.request("/api/notes/NOTE-001/drawing", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ elements: [{ id: "a", type: "text", text: "中心の考え", x: 0, y: 0 }] }),
    });
    expect(put.status).toBe(200);
    const got = (await (await app.request("/api/notes/NOTE-001/drawing")).json()) as { drawing: { elements: unknown[] } };
    expect(got.drawing.elements).toHaveLength(1);
    expect((await app.request("/api/notes/NOTE-001/drawing", { method: "PUT", body: "{}" })).status).toBe(400);

    const client = await connect();
    const r = JSON.parse(text(await client.callTool({ name: "eni_get", arguments: { id: "NOTE-001" } })));
    expect(r.drawing.texts).toEqual(["中心の考え"]);
  });
});

describe("HTTP API の他サイト対策", () => {
  const body = JSON.stringify({ kind: "idea", title: "攻撃" });

  it("別サイトの Origin からの書き込みは 403 で拒否し、成果物を作らない", async () => {
    const app = createApp(store);
    const res = await app.request("/api/artifacts", {
      method: "POST",
      headers: { "Content-Type": "text/plain", Host: "127.0.0.1:4000", Origin: "https://evil.example" },
      body,
    });
    expect(res.status).toBe(403);
    expect(await store.list({ kind: "idea" })).toHaveLength(0);
  });

  it("Origin がなくても Sec-Fetch-Site が cross-site なら拒否する", async () => {
    const app = createApp(store);
    const res = await app.request("/api/artifacts/IDEA-001", {
      method: "DELETE",
      headers: { Host: "localhost:4000", "Sec-Fetch-Site": "cross-site" },
    });
    expect(res.status).toBe(403);
  });

  it("許可していない Host（DNS リバインディング）は読み取りも拒否する", async () => {
    const app = createApp(store);
    const res = await app.request("/api/meta", { headers: { Host: "evil.example:4000" } });
    expect(res.status).toBe(403);
  });

  it("同じオリジンの画面や、Origin を付けない CLI・curl からは使える", async () => {
    const app = createApp(store);
    const same = await app.request("/api/artifacts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:5173",
        Origin: "http://localhost:5173",
        "Sec-Fetch-Site": "same-origin",
      },
      body: JSON.stringify({ kind: "idea", title: "画面から" }),
    });
    expect(same.status).toBe(201);
    const cli = await app.request("/api/artifacts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Host: "[::1]:4000" },
      body: JSON.stringify({ kind: "idea", title: "curl から" }),
    });
    expect(cli.status).toBe(201);
  });

  it("allowedHosts で追加したホスト名は受け付ける", async () => {
    const app = createApp(store, { allowedHosts: allowedHostsFor("0.0.0.0", ["eni.local"]) });
    expect((await app.request("/api/meta", { headers: { Host: "eni.local:4000" } })).status).toBe(200);
    expect((await app.request("/api/meta", { headers: { Host: "0.0.0.0:4000" } })).status).toBe(403);
  });
});

describe("同時編集の衝突（API・MCP）", () => {
  it("API は古い baseUpdated での更新を 409 で断る", async () => {
    const app = createApp(store);
    const a = (await store.create({ kind: "idea", title: "音声メモ" })).value;
    await store.update(a.id, { body: "AI が先に書いた" });
    const res = await app.request(`/api/artifacts/${a.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "画面で書いた", baseUpdated: a.updated }),
    });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("conflict");
  });

  it("MCP の eni_update も baseUpdated を受け取り、衝突をエラーとして返す", async () => {
    const client = await connect();
    const a = (await store.create({ kind: "idea", title: "音声メモ" })).value;
    await store.update(a.id, { body: "画面で先に書いた" });
    const r = await client.callTool({
      name: "eni_update",
      arguments: { id: a.id, body: "AI が書いた", baseUpdated: a.updated },
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("更新されています");
    expect((await store.get(a.id)).body).toBe("画面で先に書いた");
  });
});
