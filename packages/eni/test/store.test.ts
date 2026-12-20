import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EniStore, extractAcceptanceCriteria, parse, parseGithubRemote, serialize } from "../src/core/index.js";
import { draftIssue } from "../src/core/github.js";

let dir: string;

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8" });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-test-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function freshStore(opts: { git?: boolean } = {}) {
  if (opts.git) {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "test");
  }
  const store = await EniStore.open(dir, { autoCommit: opts.git ?? false });
  await store.init("テスト");
  return store;
}

describe("front matter", () => {
  it("書き出した内容を読み戻すと同じになる", () => {
    const a = {
      id: "TASK-001",
      kind: "task" as const,
      title: "ログイン画面: 実装",
      status: "todo",
      priority: "must" as const,
      tags: ["ui"],
      links: ["REQ-001"],
      created: "2026-12-20T00:00:00.000Z",
      updated: "2026-12-20T00:00:00.000Z",
      body: "## 手順\n\n- やる",
    };
    expect(parse(serialize(a))).toEqual(a);
  });

  it("front matter のない手書きファイルも読める", () => {
    const a = parse("ただのメモ", "IDEA-009");
    expect(a.kind).toBe("idea");
    expect(a.body).toBe("ただのメモ");
  });
});

describe("EniStore", () => {
  it("init 前の書き込みは分かりやすく失敗する", async () => {
    const store = await EniStore.open(dir, { autoCommit: false });
    await expect(store.create({ kind: "idea", title: "x" })).rejects.toThrow("eni init");
  });

  it("ID を種類ごとに連番で振る", async () => {
    const store = await freshStore();
    const a = await store.create({ kind: "idea", title: "A" });
    const b = await store.create({ kind: "idea", title: "B" });
    const t = await store.create({ kind: "task", title: "T" });
    expect([a.value.id, b.value.id, t.value.id]).toEqual(["IDEA-001", "IDEA-002", "TASK-001"]);
    expect(a.value.status).toBe("memo");
    expect(t.value.status).toBe("todo");
  });

  it("不正な状態と存在しないリンクを拒否する", async () => {
    const store = await freshStore();
    await expect(store.create({ kind: "task", title: "x", status: "adopted" })).rejects.toThrow("状態");
    await expect(store.create({ kind: "task", title: "x", links: ["REQ-999"] })).rejects.toThrow("REQ-999");
  });

  it("更新でリンクを足し引きでき、自分へのリンクは拒否する", async () => {
    const store = await freshStore();
    await store.create({ kind: "requirement", title: "R1" });
    await store.create({ kind: "requirement", title: "R2" });
    const t = (await store.create({ kind: "task", title: "T", links: ["REQ-001"] })).value;
    const u = await store.update(t.id, { addLinks: ["REQ-002"], removeLinks: ["REQ-001"], status: "doing" });
    expect(u.value.links).toEqual(["REQ-002"]);
    expect(u.value.status).toBe("doing");
    await expect(store.update(t.id, { addLinks: [t.id] })).rejects.toThrow("自分自身");
  });

  it("一覧を種類・状態・キーワードで絞り込める", async () => {
    const store = await freshStore();
    await store.create({ kind: "idea", title: "音声メモ", body: "通勤中に使う" });
    await store.create({ kind: "idea", title: "ダークモード", status: "rejected" });
    await store.create({ kind: "task", title: "通勤対応" });
    expect((await store.list({ kind: "idea" })).length).toBe(2);
    expect((await store.list({ status: "rejected" })).map((a) => a.title)).toEqual(["ダークモード"]);
    expect((await store.list({ query: "通勤" })).map((a) => a.id)).toEqual(["IDEA-001", "TASK-001"]);
  });

  it("trace で根拠と影響範囲をたどれる", async () => {
    const store = await freshStore();
    await store.create({ kind: "idea", title: "I" });
    await store.create({ kind: "requirement", title: "R", links: ["IDEA-001"] });
    await store.create({ kind: "design", title: "D", links: ["REQ-001"] });
    await store.create({ kind: "task", title: "T", links: ["REQ-001", "ARCH-001"] });
    await store.create({ kind: "test", title: "E", links: ["REQ-001"] });
    const r = await store.trace("REQ-001");
    expect(r.upstream.map((n) => n.id)).toEqual(["IDEA-001"]);
    expect(r.downstream.map((n) => n.id).sort()).toEqual(["ARCH-001", "TASK-001", "TEST-001"]);
    const t = await store.trace("TASK-001");
    expect(t.upstream.map((n) => `${n.id}:${n.depth}`).sort()).toEqual(["ARCH-001:1", "IDEA-001:2", "REQ-001:1"]);
  });

  it("nextTask は Doing を優先し、なければ優先度順で背景も返す", async () => {
    const store = await freshStore();
    await store.create({ kind: "requirement", title: "R" });
    await store.create({ kind: "test", title: "E", links: ["REQ-001"] });
    await store.create({ kind: "task", title: "低", priority: "could", links: ["REQ-001"] });
    await store.create({ kind: "task", title: "高", priority: "must", links: ["REQ-001"] });
    let n = await store.nextTask();
    expect(n?.task.title).toBe("高");
    expect(n?.context.map((a) => a.id)).toEqual(["REQ-001"]);
    expect(n?.tests.map((a) => a.id)).toEqual(["TEST-001"]);
    await store.update("TASK-001", { status: "doing" });
    n = await store.nextTask();
    expect(n?.task.id).toBe("TASK-001");
  });

  it("アイデアから要件を作るとアイデアが採用になる", async () => {
    const store = await freshStore();
    await store.create({ kind: "idea", title: "音声メモ", body: "手がふさがっていても記録したい" });
    const r = await store.requirementFromIdea("IDEA-001");
    expect(r.value.links).toEqual(["IDEA-001"]);
    expect(r.value.body).toContain("手がふさがっていても記録したい");
    expect((await store.get("IDEA-001")).status).toBe("adopted");
  });

  it("受け入れ条件からテスト項目を作り、二度目は重複させない", async () => {
    const store = await freshStore();
    await store.create({
      kind: "requirement",
      title: "R",
      body: "## 目的\n\n- 対象外\n\n## 受け入れ条件\n\n- [ ] 1行で登録できる\n- 一覧に出る\n\n## やらないこと\n\n- 共有",
    });
    const first = await store.testsFromRequirement("REQ-001");
    expect(first.value.map((a) => a.title)).toEqual(["1行で登録できる", "一覧に出る"]);
    const second = await store.testsFromRequirement("REQ-001");
    expect(second.value).toEqual([]);
  });

  it("削除するとほかの成果物からのリンクも外れる", async () => {
    const store = await freshStore();
    await store.create({ kind: "requirement", title: "R" });
    await store.create({ kind: "task", title: "T", links: ["REQ-001"] });
    const r = await store.remove("REQ-001");
    expect(r.value.unlinked).toEqual(["TASK-001"]);
    expect((await store.get("TASK-001")).links).toEqual([]);
  });

  it("書き込みごとに .eni/ だけをコミットし、過去の状態に戻せる", async () => {
    const store = await freshStore({ git: true });
    writeFileSync(path.join(dir, "other.txt"), "利用者の作業中ファイル");
    git("add", "other.txt");
    const c = await store.create({ kind: "task", title: "最初のタイトル" });
    expect(c.git.committed).toBe(true);
    const firstHash = c.git.hash!;
    await store.update("TASK-001", { title: "変更後" });
    // 利用者がステージしていたファイルは巻き込まない
    expect(git("diff", "--cached", "--name-only").trim()).toBe("other.txt");
    const history = await store.history();
    expect(history[0].message).toContain("update TASK-001");
    expect(history.some((h) => h.message.startsWith("eni: init"))).toBe(true);
    const restored = await store.restore("TASK-001", firstHash);
    expect(restored.value.title).toBe("最初のタイトル");
    expect(readFileSync(path.join(dir, ".eni/tasks/TASK-001.md"), "utf8")).toContain("最初のタイトル");
  });
});

describe("ノート", () => {
  const scene = (texts: string[], extra: object[] = []) => ({
    elements: [
      ...texts.map((t, i) => ({ id: `t${i}`, type: "text", text: t, x: 0, y: i * 10 })),
      { id: "r", type: "rectangle", x: 0, y: 0 },
      { id: "gone", type: "text", text: "消した文字", isDeleted: true },
      ...extra,
    ],
    appState: { viewBackgroundColor: "#fff", scrollX: 120, selectedElementIds: { r: true } },
    files: {},
  });

  it("アイデアにつながるノートを作り、手描きを .excalidraw として保存できる", async () => {
    const store = await freshStore({ git: true });
    await store.create({ kind: "idea", title: "オフラインで使う" });
    const note = (await store.create({ kind: "note", title: "構想メモ", body: "まず書く", links: ["IDEA-001"] })).value;
    expect(note.id).toBe("NOTE-001");
    expect(note.status).toBe("active");
    expect(await store.getDrawing("NOTE-001")).toBeNull();

    const r = await store.saveDrawing("NOTE-001", scene(["同期", "キャッシュ"]));
    expect(r.git.committed).toBe(true);
    const file = JSON.parse(readFileSync(path.join(dir, ".eni/notes/NOTE-001.excalidraw"), "utf8"));
    expect(file.type).toBe("excalidraw");
    // 消した図形と、スクロール位置などの一時的な状態は残さない
    expect(file.elements.map((e: { id: string }) => e.id)).toEqual(["t0", "t1", "r"]);
    expect(file.appState).toEqual({ viewBackgroundColor: "#fff" });
    expect(git("log", "-1", "--name-only", "--pretty=%s")).toContain(".eni/notes/NOTE-001.excalidraw");

    // 同じ内容ならコミットしない
    expect((await store.saveDrawing("NOTE-001", scene(["同期", "キャッシュ"]))).git.committed).toBe(false);

    const read = await store.readNote("NOTE-001");
    expect(read.body).toBe("まず書く");
    expect(read.drawing).toEqual({ texts: ["同期", "キャッシュ"], elements: 3 });
    expect((await store.trace("IDEA-001")).downstream.map((n) => n.id)).toEqual(["NOTE-001"]);
  });

  it("手描きを保存するとノートの版が進み、古い版をもとにしたメモの保存は衝突になる", async () => {
    const store = await freshStore();
    const note = (await store.create({ kind: "note", title: "n" })).value;
    const r = await store.saveDrawing("NOTE-001", scene(["a"]));
    expect(r.value.updated > note.updated).toBe(true);
    await expect(store.update("NOTE-001", { body: "x", baseUpdated: note.updated })).rejects.toThrow("更新されています");
    expect((await store.update("NOTE-001", { body: "x", baseUpdated: r.value.updated })).value.body).toBe("x");
  });

  it("使っていない画像は残さず、形式の違う内容は保存しない", async () => {
    const store = await freshStore();
    await store.create({ kind: "note", title: "n" });
    const s = { ...scene([], [{ id: "img", type: "image", fileId: "f1" }]), files: { f1: { dataURL: "data:" }, f2: { dataURL: "data:" } } };
    await store.saveDrawing("NOTE-001", s);
    expect(Object.keys((await store.getDrawing("NOTE-001"))!.files)).toEqual(["f1"]);
    await expect(store.saveDrawing("NOTE-001", { elements: "x" })).rejects.toThrow("手描きの形式");
    await store.create({ kind: "idea", title: "i" });
    await expect(store.saveDrawing("IDEA-001", scene([]))).rejects.toThrow("ノートではありません");
    await expect(store.saveDrawing("NOTE-009", scene([]))).rejects.toThrow("見つかりません");
  });

  it("削除すると手描きも消え、過去に戻すと手描きも戻る", async () => {
    const store = await freshStore({ git: true });
    await store.create({ kind: "note", title: "n" });
    const first = await store.saveDrawing("NOTE-001", scene(["はじめ"]));
    await store.saveDrawing("NOTE-001", scene(["あと"]));
    await store.restore("NOTE-001", first.git.hash!);
    expect((await store.readNote("NOTE-001")).drawing?.texts).toEqual(["はじめ"]);

    await store.remove("NOTE-001");
    expect(existsSync(path.join(dir, ".eni/notes/NOTE-001.excalidraw"))).toBe(false);
    expect(git("status", "--porcelain")).toBe("");
  });
});

describe("補助関数", () => {
  it("受け入れ条件の見出しは英語でも拾う", () => {
    expect(extractAcceptanceCriteria("### Acceptance criteria\n1. works\n2) fast")).toEqual(["works", "fast"]);
  });

  it("GitHub の remote URL を owner/name にする", () => {
    expect(parseGithubRemote("git@github.com:kanaami314/eni.git")).toBe("kanaami314/eni");
    expect(parseGithubRemote("https://github.com/kanaami314/eni")).toBe("kanaami314/eni");
    expect(parseGithubRemote("https://gitlab.com/a/b")).toBeNull();
  });

  it("issue の下書きに関連 ID と出典が入る", async () => {
    const store = await freshStore();
    await store.saveConfig({ githubRepo: "kanaami314/eni" });
    await store.create({ kind: "requirement", title: "R" });
    const imp = (await store.create({ kind: "improvement", title: "遅い", body: "一覧が重い", links: ["REQ-001"] }))
      .value;
    const d = await draftIssue(store, imp);
    expect(d.repo).toBe("kanaami314/eni");
    expect(d.body).toContain("- REQ-001");
    expect(d.body).toContain("IMP-001");
  });
});

describe("同時編集の衝突検知（楽観ロック）", () => {
  it("baseUpdated が最新と同じなら更新できる", async () => {
    const store = await freshStore();
    const a = (await store.create({ kind: "idea", title: "音声メモ" })).value;
    const r = await store.update(a.id, { body: "画面から", baseUpdated: a.updated });
    expect(r.value.body).toBe("画面から");
  });

  it("編集を始めたあとに別の誰かが保存していたら conflict にし、上書きしない", async () => {
    const store = await freshStore();
    const a = (await store.create({ kind: "idea", title: "音声メモ" })).value;
    await store.update(a.id, { body: "AI が先に書いた" });
    await expect(store.update(a.id, { body: "画面で書いた", baseUpdated: a.updated })).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await store.get(a.id)).body).toBe("AI が先に書いた");
  });

  it("baseUpdated を渡さなければ、これまでどおり後から保存した方が反映される", async () => {
    const store = await freshStore();
    const a = (await store.create({ kind: "idea", title: "音声メモ" })).value;
    await store.update(a.id, { body: "1回目" });
    expect((await store.update(a.id, { body: "2回目" })).value.body).toBe("2回目");
  });

  it("同じミリ秒に続けて保存しても updated は必ず変わる", async () => {
    const fixed = new Date("2026-12-20T00:00:00.000Z");
    const store = await EniStore.open(dir, { autoCommit: false, now: () => fixed });
    await store.init("テスト");
    const a = (await store.create({ kind: "idea", title: "音声メモ" })).value;
    const b = (await store.update(a.id, { body: "1回目" })).value;
    expect(b.updated).not.toBe(a.updated);
    await expect(store.update(a.id, { body: "2回目", baseUpdated: a.updated })).rejects.toMatchObject({
      code: "conflict",
    });
  });
});
