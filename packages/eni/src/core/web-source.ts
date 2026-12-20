/**
 * Web UI のファイルの読み出し元。フォルダから読む場合と、
 * eni.exe に同梱したファイルから読む場合を同じ形で扱う。
 */
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

export interface WebSource {
  /** "/assets/app.js" のようなパスのファイルを返す。なければ undefined */
  read(pathname: string): Promise<Uint8Array | undefined>;
}

/** "/a/../b" などを正規化し、外に出るパスは undefined にする。先頭の "/" は外す */
export function normalizeWebPath(pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  const n = path.posix.normalize(`/${decoded.replace(/\\/g, "/")}`);
  if (n.includes("\0")) return undefined;
  return n.slice(1);
}

/** フォルダから読む */
export function dirWebSource(dir: string): WebSource | undefined {
  const root = path.resolve(dir);
  if (!existsSync(path.join(root, "index.html"))) return undefined;
  return {
    async read(pathname) {
      const rel = normalizeWebPath(pathname);
      if (rel === undefined) return undefined;
      const file = path.resolve(root, rel || "index.html");
      if (file !== root && !file.startsWith(root + path.sep)) return undefined;
      try {
        if (!statSync(file).isFile()) return undefined;
        return await readFile(file);
      } catch {
        return undefined;
      }
    },
  };
}

/** 名前（"index.html" や "assets/app.js"）→ 中身 の対応から読む */
export function mapWebSource(get: (name: string) => Uint8Array | undefined): WebSource {
  return {
    async read(pathname) {
      const rel = normalizeWebPath(pathname);
      if (rel === undefined) return undefined;
      return get(rel || "index.html");
    },
  };
}
