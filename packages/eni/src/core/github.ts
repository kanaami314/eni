import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { EniStore, WriteResult } from "./store.js";
import { type Artifact, EniError, KIND_INFO } from "./types.js";

const run = promisify(execFile);

export interface IssueOptions {
  /** owner/name。未指定なら設定 → git remote origin の順で決める */
  repo?: string;
  /** 未指定なら GITHUB_TOKEN / GH_TOKEN、それもなければ gh CLI を使う */
  token?: string;
  /** 送らずに内容だけ返す */
  dryRun?: boolean;
}

export interface IssueDraft {
  repo: string;
  title: string;
  body: string;
  labels: string[];
}

/** git remote の URL から owner/name を取り出す */
export function parseGithubRemote(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

export async function resolveRepo(store: EniStore, explicit?: string): Promise<string> {
  const repo = explicit ?? store.settings.githubRepo;
  if (repo) return repo;
  try {
    const { stdout } = await run("git", ["remote", "get-url", "origin"], { cwd: store.root });
    const parsed = parseGithubRemote(stdout);
    if (parsed) return parsed;
  } catch {
    // remote がない
  }
  throw new EniError(
    "issue を作る GitHub リポジトリが分かりません。.eni/config.yaml に githubRepo: owner/name を書いてください",
    "invalid",
  );
}

export async function draftIssue(store: EniStore, imp: Artifact, repo?: string): Promise<IssueDraft> {
  const related = imp.links.length ? `\n\n## 関連\n\n${imp.links.map((l) => `- ${l}`).join("\n")}` : "";
  const body = `${imp.body.trim() || "（詳細なし）"}${related}\n\n---\nエニの改善メモ ${imp.id} から作成`;
  return {
    repo: await resolveRepo(store, repo),
    title: imp.title,
    body,
    labels: ["eni", ...imp.tags],
  };
}

/** 改善メモを GitHub issue にし、URL をメモに記録して「issue化済み」にする */
export async function issueFromImprovement(
  store: EniStore,
  id: string,
  options: IssueOptions = {},
): Promise<WriteResult<Artifact> & { draft: IssueDraft; url?: string }> {
  const imp = await store.get(id);
  if (imp.kind !== "improvement") throw new EniError(`${id} は${KIND_INFO.improvement.label}ではありません`);
  if (imp.issue) throw new EniError(`${id} は既に issue 化されています: ${imp.issue}`, "conflict");
  const draft = await draftIssue(store, imp, options.repo);
  if (options.dryRun) return { value: imp, git: { committed: false }, draft };

  const url = await createIssue(draft, options.token ?? process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN);
  const updated = await store.update(id, { issue: url, status: "issued" });
  return { ...updated, draft, url };
}

async function createIssue(draft: IssueDraft, token?: string): Promise<string> {
  if (token) {
    const res = await fetch(`https://api.github.com/repos/${draft.repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "eni",
      },
      // ラベルが存在しないと 422 になるため、まずラベル付きで試し、だめならラベルなしで作る
      body: JSON.stringify({ title: draft.title, body: draft.body, labels: draft.labels }),
    });
    if (res.ok) return ((await res.json()) as { html_url: string }).html_url;
    if (res.status === 422) {
      const retry = await fetch(`https://api.github.com/repos/${draft.repo}/issues`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "eni",
        },
        body: JSON.stringify({ title: draft.title, body: draft.body }),
      });
      if (retry.ok) return ((await retry.json()) as { html_url: string }).html_url;
    }
    throw new EniError(`GitHub API がエラーを返しました（${res.status}）: ${await res.text()}`, "external");
  }
  try {
    const { stdout } = await run("gh", [
      "issue",
      "create",
      "--repo",
      draft.repo,
      "--title",
      draft.title,
      "--body",
      draft.body,
    ]);
    const url = stdout.trim().split("\n").pop() ?? "";
    if (!/^https:\/\//.test(url)) throw new Error(stdout);
    return url;
  } catch (e) {
    throw new EniError(
      `issue を作れませんでした。GITHUB_TOKEN を設定するか、gh auth login を済ませてください（${(e as Error).message.split("\n")[0]}）`,
      "external",
    );
  }
}
