// npm パッケージに Web UI と LICENSE を同梱するための準備（prepack で実行）
import { cpSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDist = path.resolve(pkgDir, "../web/dist");
const dest = path.join(pkgDir, "web");

if (!existsSync(path.join(webDist, "index.html"))) {
  console.error("packages/web/dist がありません。先にリポジトリのルートで `npm run build` を実行してください");
  process.exit(1);
}
if (!existsSync(path.join(pkgDir, "dist/cli/index.js"))) {
  console.error("packages/eni/dist がありません。先にリポジトリのルートで `npm run build` を実行してください");
  process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
cpSync(webDist, dest, { recursive: true });
cpSync(path.resolve(pkgDir, "../../LICENSE"), path.join(pkgDir, "LICENSE"));
console.log(`Web UI を同梱しました: ${path.relative(process.cwd(), dest) || dest}`);
