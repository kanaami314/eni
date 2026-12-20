// build-exe.mjs で作った実行ファイルが、Node なしでも起動して Web UI を配信できるかを確かめる
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = path.join(pkgDir, "build/exe", process.platform === "win32" ? "eni.exe" : "eni");
if (!existsSync(exe)) throw new Error(`${exe} がありません。先に node scripts/build-exe.mjs を実行してください`);

const work = mkdtempSync(path.join(os.tmpdir(), "eni-exe-"));
const folder = path.join(work, "my-app");
// 設定ファイル（前回のフォルダ）を利用者のものと混ぜない
const env = { ...process.env, APPDATA: work, XDG_CONFIG_HOME: work };
delete env.ENI_ROOT;
const run = (args) => execFileSync(exe, args, { cwd: work, env, encoding: "utf8" });

try {
  console.log(`--version: ${run(["--version"]).trim()}`);
  execFileSync("git", ["init", "-q", folder]);

  const port = 40000 + Math.floor(Math.random() * 10000);
  // フォルダをドラッグしたときと同じ呼び出し方（引数がフォルダのパスだけ）
  const server = spawn(exe, [folder, "--no-open", "--port", String(port)], { cwd: work, env, stdio: ["ignore", "pipe", "inherit"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  try {
    const base = `http://127.0.0.1:${port}`;
    let html = "";
    for (let i = 0; i < 75 && !html; i++) {
      await new Promise((r) => setTimeout(r, 200));
      html = await fetch(`${base}/`).then((r) => (r.ok ? r.text() : ""), () => "");
    }
    if (!html.includes('<div id="root"')) throw new Error(`Web UI を返しませんでした\n${log}`);

    const meta = await fetch(`${base}/api/meta`).then((r) => r.json());
    if (!meta.initialized || path.resolve(meta.root) !== path.resolve(folder)) {
      throw new Error(`選んだフォルダが初期化されていません: ${JSON.stringify(meta)}`);
    }
    const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    if (asset) {
      const r = await fetch(base + asset);
      if (!r.ok || !r.headers.get("content-type")?.includes("javascript")) throw new Error(`${asset} を配信できません`);
    }
    // 別サイトからの書き込みは今までどおり拒否される
    const evil = await fetch(`${base}/api/artifacts`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ kind: "task", title: "x" }),
    });
    if (evil.status !== 403) throw new Error(`別サイトからの書き込みが ${evil.status} になりました`);

    // 2 回目の起動は、動いているエニを使い回してすぐ終わる
    const second = execFileSync(exe, [folder, "--no-open", "--port", String(port)], { cwd: work, env, encoding: "utf8", timeout: 20000 });
    if (!second.includes("もう起動しています")) throw new Error(`2 回目の起動で使い回しませんでした:\n${second}`);
    console.log("実行ファイルの確認: OK");
  } finally {
    // Windows では終わりきる前のプロセスが作業フォルダをつかんだままなので、終了を待ってから消す
    const exited = server.exitCode !== null ? Promise.resolve() : new Promise((r) => server.once("exit", r));
    server.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10000))]);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
