import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EniStore } from "../src/core/index.js";

let dir: string;
let store: EniStore;
const NOW = new Date(2026, 11, 20, 12, 0, 0);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-home-"));
  store = await EniStore.open(dir, { autoCommit: false, now: () => NOW });
  await store.init("テスト");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ホーム画面の全体像（overview）", () => {
  it("作業中のタスクと、未実施・NG のテストを返す（NG が先）", async () => {
    await store.create({ kind: "task", title: "作業中B", status: "doing" });
    await store.create({ kind: "task", title: "まだ", status: "todo" });
    await store.create({ kind: "task", title: "作業中A", status: "doing" });
    await store.create({ kind: "task", title: "済み", status: "done" });
    await store.create({ kind: "test", title: "未実施" });
    await store.create({ kind: "test", title: "OK", status: "pass" });
    await store.create({ kind: "test", title: "NG", status: "fail" });
    const o = await store.overview();
    expect(o.doing.map((a) => a.title)).toEqual(["作業中B", "作業中A"]);
    expect(o.testsToCheck.map((a) => [a.title, a.status])).toEqual([
      ["NG", "fail"],
      ["未実施", "todo"],
    ]);
  });

  it("達成していないマイルストーンを予定日の近い順に、タスクの進み具合つきで返す", async () => {
    const late = (await store.create({ kind: "milestone", title: "正式版", due: "2027-02-01" })).value;
    const soon = (await store.create({ kind: "milestone", title: "β版", due: "2026-12-31" })).value;
    await store.create({ kind: "milestone", title: "済んだ節目", status: "done" });
    await store.create({ kind: "task", title: "a", links: [soon.id], status: "done" });
    await store.create({ kind: "task", title: "b", links: [soon.id] });
    const o = await store.overview();
    expect(o.milestones.map((m) => m.id)).toEqual([soon.id, late.id]);
    expect(o.milestones[0]).toMatchObject({ tasks: { total: 2, done: 1 }, daysLeft: 11 });
    expect(o.milestones[1].tasks).toEqual({ total: 0, done: 0 });
  });

  it("何もないときは空の一覧を返す", async () => {
    const o = await store.overview();
    expect(o).toMatchObject({ doing: [], testsToCheck: [], milestones: [] });
  });
});
