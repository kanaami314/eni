import { simpleGit, type SimpleGit } from "simple-git";

export interface CommitResult {
  committed: boolean;
  hash?: string;
  /** コミットできなかった理由（書き込み自体は成功している） */
  warning?: string;
}

export interface HistoryEntry {
  hash: string;
  date: string;
  message: string;
  author: string;
  files: string[];
}

/**
 * .eni/ の変更を Git に記録する。
 * 利用者が別途ステージしている変更を巻き込まないよう、常にパスを指定してコミットする。
 */
export class GitRecorder {
  private git: SimpleGit;
  private repoChecked?: Promise<boolean>;

  constructor(private readonly root: string) {
    this.git = simpleGit({ baseDir: root });
  }

  isRepo(): Promise<boolean> {
    this.repoChecked ??= this.git
      .revparse(["--is-inside-work-tree"])
      .then((r) => r.trim() === "true")
      .catch(() => false);
    return this.repoChecked;
  }

  async commit(paths: string[], message: string): Promise<CommitResult> {
    if (!(await this.isRepo())) return { committed: false, warning: "Git リポジトリではないため記録していません" };
    try {
      await this.git.raw(["add", "-A", "--", ...paths]);
      const staged = await this.git.raw(["diff", "--cached", "--name-only", "--", ...paths]);
      if (!staged.trim()) return { committed: false };
      await this.git.raw(["commit", "--no-verify", "-m", message, "--", ...paths]);
      const hash = (await this.git.revparse(["--short", "HEAD"])).trim();
      return { committed: true, hash };
    } catch (e) {
      return { committed: false, warning: `Git コミットに失敗しました: ${(e as Error).message.split("\n")[0]}` };
    }
  }

  /** .eni/ に関するコミット履歴（新しい順） */
  async history(pathspec: string, limit = 30): Promise<HistoryEntry[]> {
    if (!(await this.isRepo())) return [];
    try {
      const sep = "\u001f";
      const out = await this.git.raw([
        "log",
        `-n${limit}`,
        `--pretty=format:%x1e%h${sep}%aI${sep}%an${sep}%s`,
        "--name-only",
        "--",
        pathspec,
      ]);
      return out
        .split("\u001e")
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
          const [head, ...files] = chunk.split("\n");
          const [hash, date, author, message] = head.split(sep);
          return { hash, date, author, message, files: files.map((f) => f.trim()).filter(Boolean) };
        });
    } catch {
      return [];
    }
  }

  /** 指定コミット時点のファイル内容。存在しなければ null */
  async show(commit: string, path: string): Promise<string | null> {
    if (!/^[0-9a-f]{4,40}$/i.test(commit)) return null;
    try {
      return await this.git.raw(["show", `${commit}:${path}`]);
    } catch {
      return null;
    }
  }
}
