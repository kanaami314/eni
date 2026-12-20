import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EniStore, daysBetween, parse, serialize } from "../src/core/index.js";
import { createMcpServer } from "../src/mcp/server.js";
import { createApp } from "../src/server/app.js";

let dir: string;
let store: EniStore;
// ローカル時刻の 2026-12-20 正午を「今日」にする
const NOW = new Date(2026, 11, 20, 12, 0, 0);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-schedule-"));
  store = await EniStore.open(dir, { autoCommit: false, now: () => NOW });
  await store.init("テスト");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("日付の保存", () => {
  it("開始日と期限を front matter に書いて読み戻せる", async () => {
    const t = (await store.create({ kind: "task", title: "画面を作る", start: "2026-12-18", due: "2026-12-24" })).value;
    const text = readFileSync(path.join(dir, ".eni/tasks/TASK-001.md"), "utf8");
    expect(text).toContain("start: 2026-12-18");
    expect(text).toContain("due: 2026-12-24");
    expect(await store.get(t.id)).toMatchObject({ start: "2026-12-18", due: "2026-12-24" });
    expect(parse(serialize(t))).toEqual(t);
  });

  it("手書きの 2026-1-5 や日時もそろえて読み、読めない日付は捨てる", () => {
    const a = parse("---\nid: TASK-009\nkind: task\ntitle: x\nstatus: todo\nstart: 2026-1-5\ndue: 2026-02-30\n---\n");
    expect(a.start).toBe("2026-01-05");
    expect(a.due).toBeUndefined();
    const b = parse("---\nid: TASK-010\nkind: task\ntitle: x\nstatus: todo\ndue: 2026-03-01T09:00:00Z\n---\n");
    expect(b.due).toBe("2026-03-01");
  });

  it("形式の違う日付、存在しない日付、開始日が期限より後のものは受け付けない", async () => {
    await expect(store.create({ kind: "task", title: "x", due: "12/24" })).rejects.toThrow();
    await expect(store.create({ kind: "task", title: "x", due: "2026-02-30" })).rejects.toThrow();
    await expect(store.create({ kind: "task", title: "x", start: "2026-12-25", due: "2026-12-24" })).rejects.toThrow(
      "開始日",
    );
    const t = (await store.create({ kind: "task", title: "x", due: "2026-12-24" })).value;
    await expect(store.update(t.id, { start: "2026-12-30" })).rejects.toThrow("開始日");
  });

  it("null で日付を消せる", async () => {
    const t = (await store.create({ kind: "task", title: "x", start: "2026-12-01", due: "2026-12-24" })).value;
    const u = (await store.update(t.id, { start: null, due: null })).value;
    expect(u.start).toBeUndefined();
    expect(u.due).toBeUndefined();
    expect(readFileSync(path.join(dir, ".eni/tasks/TASK-001.md"), "utf8")).not.toContain("due:");
  });

  it("マイルストーンは MS-001 として milestones/ に保存する", async () => {
    const m = (await store.create({ kind: "milestone", title: "β版を公開", due: "2027-01-15" })).value;
    expect(m.id).toBe("MS-001");
    expect(m.status).toBe("open");
    expect(readFileSync(path.join(dir, ".eni/milestones/MS-001.md"), "utf8")).toContain("due: 2027-01-15");
  });

  it("milestones/ がない古い .eni/ でもマイルストーンを作れる", async () => {
    rmSync(path.join(dir, ".eni/milestones"), { recursive: true });
    expect((await store.schedule()).milestones).toEqual([]);
    expect((await store.create({ kind: "milestone", title: "節目" })).value.id).toBe("MS-001");
  });
});

describe("スケジュール", () => {
  async function seed() {
    const ms = (await store.create({ kind: "milestone", title: "β版", due: "2026-12-31" })).value;
    await store.create({ kind: "task", title: "遅れている", due: "2026-12-18", links: [ms.id] });
    await store.create({ kind: "task", title: "今日まで", due: "2026-12-20" });
    await store.create({ kind: "task", title: "3日後", start: "2026-12-19", due: "2026-12-23", links: [ms.id] });
    await store.create({ kind: "task", title: "4日後", due: "2026-12-24" });
    await store.create({ kind: "task", title: "終わったもの", due: "2026-12-01", status: "done", links: [ms.id] });
    await store.create({ kind: "task", title: "日付なし" });
    await store.create({ kind: "task", title: "来月", start: "2027-01-05", due: "2027-01-10" });
    return ms;
  }

  it("期限切れと、3日以内に期限が来るものを分けて返す（終わったものは除く）", async () => {
    await seed();
    const s = await store.schedule();
    expect(s.today).toBe("2026-12-20");
    expect(s.overdue.map((a) => a.title)).toEqual(["遅れている"]);
    expect(s.overdue[0]).toMatchObject({ overdue: true, daysLeft: -2 });
    expect(s.soon.map((a) => a.title)).toEqual(["今日まで", "3日後"]);
    expect(s.unscheduled.map((a) => a.title)).toEqual(["日付なし"]);
    // 一覧画面の通知にも同じものが出る
    const o = await store.overview();
    expect(o.deadlines.overdue.map((a) => a.id)).toEqual(s.overdue.map((a) => a.id));
  });

  it("期間で絞り込み、開始日から期限までが期間にかかるものを返す", async () => {
    await seed();
    const dec = await store.schedule({ from: "2026-12-21", to: "2026-12-31" });
    expect(dec.items.map((a) => a.title)).toEqual(["3日後", "4日後"]);
    const jan = await store.schedule({ from: "2027-01-01", to: "2027-01-31" });
    expect(jan.items.map((a) => a.title)).toEqual(["来月"]);
    expect(jan.milestones).toEqual([]);
    await expect(store.schedule({ from: "1/1" })).rejects.toThrow();
  });

  it("マイルストーンにリンクしたタスクの進み具合を数える", async () => {
    const ms = await seed();
    const s = await store.schedule();
    expect(s.milestones).toHaveLength(1);
    expect(s.milestones[0]).toMatchObject({ id: ms.id, tasks: { total: 3, done: 1 }, daysLeft: 11, overdue: false });
    expect(s.items.find((a) => a.title === "3日後")?.milestone).toBe(ms.id);
  });

  it("期間内のタスクがリンクしているマイルストーンは、予定日が期間外でも返す", async () => {
    const ms = (await store.create({ kind: "milestone", title: "正式版", due: "2027-02-01" })).value;
    await store.create({ kind: "task", title: "準備", due: "2026-12-26", links: [ms.id] });
    await store.create({ kind: "milestone", title: "関係ない節目", due: "2027-03-01" });
    const dec = await store.schedule({ from: "2026-12-01", to: "2026-12-31" });
    expect(dec.milestones.map((m) => m.title)).toEqual(["正式版"]);
  });

  it("達成したマイルストーンは期限を過ぎても遅れにしない", async () => {
    await store.create({ kind: "milestone", title: "済んだ節目", due: "2026-12-01", status: "done" });
    const s = await store.schedule();
    expect(s.overdue).toEqual([]);
    expect(s.milestones[0]).toMatchObject({ closed: true, overdue: false });
  });

  it("優先度が同じなら、期限の近いタスクを次のタスクにする", async () => {
    await store.create({ kind: "task", title: "期限なし", priority: "must" });
    await store.create({ kind: "task", title: "遠い", priority: "must", due: "2027-02-01" });
    await store.create({ kind: "task", title: "近い", priority: "must", due: "2026-12-22" });
    await store.create({ kind: "task", title: "低い優先度で近い", priority: "could", due: "2026-12-21" });
    const n = await store.nextTask();
    expect(n?.task.title).toBe("近い");
    expect(n?.reason).toContain("2026-12-22");
  });

  it("日数の差を数える（月またぎ・うるう年）", () => {
    expect(daysBetween("2026-12-30", "2027-01-02")).toBe(3);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-12-20", "2026-12-18")).toBe(-2);
  });
});

describe("MCP と API からのスケジュール", () => {
  it("AI が期限付きのタスクとマイルストーンを作り、eni_schedule で確かめ、期限を変えられる", async () => {
    const server = createMcpServer(store);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(b);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toContain("eni_schedule");

    await client.callTool({ name: "eni_create", arguments: { kind: "milestone", title: "公開", due: "2026-12-28" } });
    await client.callTool({
      name: "eni_create",
      arguments: { kind: "task", title: "仕上げ", due: "2026-12-19", links: ["MS-001"] },
    });
    let r = await client.callTool({ name: "eni_schedule", arguments: {} });
    let s = JSON.parse((r as { content: { text: string }[] }).content[0].text);
    expect(s.overdue.map((x: { id: string }) => x.id)).toEqual(["TASK-001"]);
    expect(s.milestones[0].tasks).toEqual({ total: 1, done: 0 });

    await client.callTool({ name: "eni_update", arguments: { id: "TASK-001", due: "2026-12-26" } });
    r = await client.callTool({ name: "eni_schedule", arguments: { from: "2026-12-21", to: "2026-12-27" } });
    s = JSON.parse((r as { content: { text: string }[] }).content[0].text);
    expect(s.overdue).toEqual([]);
    expect(s.items.map((x: { id: string }) => x.id)).toEqual(["TASK-001"]);

    const bad = await client.callTool({ name: "eni_update", arguments: { id: "TASK-001", due: "来週" } });
    expect(bad.isError).toBe(true);
  });

  it("GET /api/schedule で期間を指定して取得でき、PATCH で期限を付け外しできる", async () => {
    const app = createApp(store);
    const created = await app.request("/api/artifacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "task", title: "API から", due: "2026-12-21" }),
    });
    expect(created.status).toBe(201);
    let res = await app.request("/api/schedule?from=2026-12-01&to=2026-12-31");
    expect(res.status).toBe(200);
    const s = (await res.json()) as { items: { id: string }[]; soon: { id: string }[] };
    expect(s.items.map((x) => x.id)).toEqual(["TASK-001"]);
    expect(s.soon.map((x) => x.id)).toEqual(["TASK-001"]);

    res = await app.request("/api/artifacts/TASK-001", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ due: null }),
    });
    expect(res.status).toBe(200);
    expect((await store.get("TASK-001")).due).toBeUndefined();

    res = await app.request("/api/schedule?from=xx");
    expect(res.status).toBe(400);
  });

  it("手で書いたファイルの日付もスケジュールに出る", async () => {
    writeFileSync(
      path.join(dir, ".eni/tasks/TASK-005.md"),
      "---\nid: TASK-005\nkind: task\ntitle: 手書き\nstatus: doing\ndue: 2026-12-22\nlinks: []\n---\n",
    );
    expect((await store.schedule()).soon.map((a) => a.id)).toEqual(["TASK-005"]);
  });
});
