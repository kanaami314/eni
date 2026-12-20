// Node.js を同梱した 1 ファイルの実行ファイル（Windows では eni.exe）を作る。
// Node の Single Executable Application（SEA）を使う。先に `npm run build`（ルート）で Web UI を作っておくこと。
//
//   node scripts/build-exe.mjs          → build/exe/eni（Windows では eni.exe）
//
// 出来上がる実行ファイルは、このスクリプトを動かした Node と同じ OS・バージョン用になる。
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDist = path.resolve(pkgDir, "../web/dist");
const out = path.join(pkgDir, "build/exe");
const isWin = process.platform === "win32";
const exe = path.join(out, isWin ? "eni.exe" : "eni");
const { version } = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"));

if (!existsSync(path.join(webDist, "index.html"))) {
  throw new Error(`Web UI がありません: ${webDist}（先にルートで npm run build を実行してください）`);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 1. 依存ごと 1 つの CommonJS ファイルにまとめる（SEA は CommonJS しか読めない）
const bundle = path.join(out, "eni.cjs");
await build({
  entryPoints: [path.join(pkgDir, "src/cli/index.ts")],
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: `node${process.versions.node.split(".")[0]}`,
  define: {
    __ENI_VERSION__: JSON.stringify(version),
    "import.meta.url": "__eni_import_meta_url",
  },
  banner: { js: 'const __eni_import_meta_url = require("node:url").pathToFileURL(__filename).href;' },
  logLevel: "warning",
});

// 2. Web UI のファイルを assets として登録する（キーは web/<パス>）
const assets = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else assets[`web/${path.relative(webDist, p).split(path.sep).join("/")}`] = p;
  }
};
walk(webDist);

const blob = path.join(out, "sea-prep.blob");
const seaConfig = path.join(out, "sea-config.json");
writeFileSync(
  seaConfig,
  JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false, assets }, null, 2),
);
execFileSync(process.execPath, ["--experimental-sea-config", seaConfig], { stdio: "inherit" });

// 3. いま動いている node をコピーし、blob を埋め込む
copyFileSync(process.execPath, exe);
if (process.platform === "darwin") execFileSync("codesign", ["--remove-signature", exe]);
const postject = path.join(path.dirname(fileURLToPath(import.meta.resolve("postject"))), "cli.js");
execFileSync(
  process.execPath,
  [
    postject,
    exe,
    "NODE_SEA_BLOB",
    blob,
    "--sentinel-fuse",
    "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    ...(process.platform === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : []),
  ],
  { stdio: "inherit" },
);
if (process.platform === "darwin") execFileSync("codesign", ["--sign", "-", exe]);

console.log(`作成しました: ${exe}（${Object.keys(assets).length} 個の Web UI ファイルを同梱）`);
