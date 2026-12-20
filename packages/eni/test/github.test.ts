import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// gh CLI と git の呼び出しを差し替える（実際の GitHub には送らない）
const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (orig) => ({
  ...(await orig<typeof import("node:child_process")>()),
  execFile: execFileMock,
}));

const { EniStore } = await import("../src/core/index.js");
const { issueFromImprovement } = await import("../src/core/github.js");

let dir: string;
let store: InstanceType<typeof EniStore>;
const REPO = "kanaami314/eni";
const ISSUE_URL = "https://github.com/kanaami314/eni/issues/42";

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-gh-"));
  store = await EniStore.open(dir, { autoCommit: false });
  await store.init("テスト");
  vi.stubEnv("GITHUB_TOKEN", "");
  vi.stubEnv("GH_TOKEN", "");
  execFileMock.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function improvement() {
  const r = await store.create({ kind: "improvement", title: "衝突を検知したい", body: "後勝ちになる", links: [], tags: ["ux"] });
  return r.value.id;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("改善メモから GitHub issue を作る", () => {
  it("トークンがあれば API で作り、URL と「issue化済み」をメモに残す", async () => {
    const id = await improvement();
    const fetchMock = vi.fn(async () => jsonResponse(201, { html_url: ISSUE_URL }));
    vi.stubGlobal("fetch", fetchMock);

    const r = await issueFromImprovement(store, id, { repo: REPO, token: "t0ken" });

    expect(r.url).toBe(ISSUE_URL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.github.com/repos/${REPO}/issues`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t0ken");
    const sent = JSON.parse(init.body as string);
    expect(sent.title).toBe("衝突を検知したい");
    expect(sent.labels).toEqual(["eni", "ux"]);
    expect(sent.body).toContain(id);

    const saved = await store.get(id);
    expect(saved.issue).toBe(ISSUE_URL);
    expect(saved.status).toBe("issued");
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("ラベルが原因で 422 になったら、ラベルなしで作り直す", async () => {
    const id = await improvement();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(422, { message: "Validation Failed" }))
      .mockResolvedValueOnce(jsonResponse(201, { html_url: ISSUE_URL }));
    vi.stubGlobal("fetch", fetchMock);

    const r = await issueFromImprovement(store, id, { repo: REPO, token: "t0ken" });

    expect(r.url).toBe(ISSUE_URL);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retry = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(retry.labels).toBeUndefined();
  });

  it("API がエラーを返したら external エラーになり、メモは変わらない", async () => {
    const id = await improvement();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Bad credentials", { status: 401 })));

    await expect(issueFromImprovement(store, id, { repo: REPO, token: "bad" })).rejects.toMatchObject({
      code: "external",
    });
    const saved = await store.get(id);
    expect(saved.issue).toBeUndefined();
    expect(saved.status).toBe("open");
  });

  it("環境変数 GITHUB_TOKEN をトークンとして使う", async () => {
    const id = await improvement();
    vi.stubEnv("GITHUB_TOKEN", "from-env");
    const fetchMock = vi.fn(async () => jsonResponse(201, { html_url: ISSUE_URL }));
    vi.stubGlobal("fetch", fetchMock);

    await issueFromImprovement(store, id, { repo: REPO });
    const init = fetchMock.mock.calls[0][1] as unknown as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer from-env");
  });

  it("トークンがなければ gh CLI で作り、出力の最後の URL を記録する", async () => {
    const id = await improvement();
    execFileMock.mockImplementation((_cmd, _args, cb) => cb(null, { stdout: `Creating issue\n${ISSUE_URL}\n`, stderr: "" }));
    vi.stubGlobal("fetch", vi.fn());

    const r = await issueFromImprovement(store, id, { repo: REPO });

    expect(r.url).toBe(ISSUE_URL);
    const [cmd, args] = execFileMock.mock.calls[0];
    expect(cmd).toBe("gh");
    expect(args).toEqual(expect.arrayContaining(["issue", "create", "--repo", REPO, "--title", "衝突を検知したい"]));
    expect((await store.get(id)).issue).toBe(ISSUE_URL);
  });

  it("gh CLI も使えなければ、設定方法を案内するエラーになる", async () => {
    const id = await improvement();
    execFileMock.mockImplementation((_cmd, _args, cb) => cb(new Error("gh: command not found")));

    await expect(issueFromImprovement(store, id, { repo: REPO })).rejects.toThrow(/gh auth login/);
    expect((await store.get(id)).status).toBe("open");
  });

  it("dryRun では送らず、下書きだけを返す", async () => {
    const id = await improvement();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const r = await issueFromImprovement(store, id, { repo: REPO, token: "t0ken", dryRun: true });

    expect(r.draft.repo).toBe(REPO);
    expect(r.url).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await store.get(id)).status).toBe("open");
  });

  it("issue 化済みのメモからは二度作らない", async () => {
    const id = await improvement();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(201, { html_url: ISSUE_URL })));
    await issueFromImprovement(store, id, { repo: REPO, token: "t0ken" });

    await expect(issueFromImprovement(store, id, { repo: REPO, token: "t0ken" })).rejects.toMatchObject({
      code: "conflict",
    });
  });
});
