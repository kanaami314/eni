// npm pack した tarball を空のフォルダに入れ、`eni` コマンドが動くかを確かめる
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(path.join(os.tmpdir(), "eni-smoke-"));
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

try {
  run("npm", ["pack", "--pack-destination", work], pkgDir);
  const tgz = readdirSync(work).find((f) => f.endsWith(".tgz"));
  if (!tgz) throw new Error("tarball ができませんでした");

  const app = path.join(work, "app");
  run("mkdir", ["-p", app]);
  writeFileSync(path.join(app, "package.json"), '{"name":"smoke","private":true}\n');
  run("npm", ["install", "--no-audit", "--no-fund", path.join(work, tgz)], app);
  run("git", ["init", "-q"], app);

  const eni = path.join(app, "node_modules/.bin/eni");
  const version = run(eni, ["--version"], app).trim();
  console.log(`eni --version: ${version}`);
  run(eni, ["init", "--name", "smoke"], app);
  run(eni, ["add", "task", "動作確認"], app);
  const list = run(eni, ["list"], app);
  if (!list.includes("TASK-001")) throw new Error(`eni list に TASK-001 がありません:\n${list}`);

  // serve が同梱の Web UI を配信できるか
  const port = 40000 + Math.floor(Math.random() * 10000);
  const server = spawn(eni, ["serve", "--port", String(port)], { cwd: app, stdio: ["ignore", "pipe", "inherit"] });
  try {
    let html = "";
    for (let i = 0; i < 50 && !html; i++) {
      await new Promise((r) => setTimeout(r, 200));
      html = await fetch(`http://127.0.0.1:${port}/`).then((r) => (r.ok ? r.text() : ""), () => "");
    }
    if (!html.includes("<div id=\"root\"")) throw new Error("serve が Web UI を返しませんでした");
    const items = await fetch(`http://127.0.0.1:${port}/api/artifacts`).then((r) => r.json());
    console.log(`serve: Web UI と API が応答しました（${JSON.stringify(items).length} bytes）`);
  } finally {
    server.kill();
  }
  console.log("スモークテスト成功");
} finally {
  rmSync(work, { recursive: true, force: true });
}
