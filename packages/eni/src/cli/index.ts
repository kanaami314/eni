#!/usr/bin/env node
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import {
  EniStore,
  KINDS,
  KIND_INFO,
  PROMPTS,
  allowedHostsFor,
  buildPrompt,
  dirWebSource,
  isDirectory,
  mapWebSource,
  type Kind,
  type WebSource,
} from "../core/index.js";
import { runMcpStdio, VERSION } from "../mcp/server.js";
import { createApp } from "../server/app.js";
import { runStart } from "./start.js";

const HELP = `エニ ${VERSION} — 企画から保守運用まで伴走する開発支援ツール

使い方:
  eni init [--name <プロジェクト名>]   .eni/ を作る
  eni start [--choose] [--no-open]    フォルダを選んで Web UI を起動し、ブラウザで開く（eni.exe のダブルクリックと同じ）
  eni serve [--port 4000]             Web UI と API を起動する
  eni mcp                             MCP サーバーを stdio で起動する（AI から使う）
  eni add <種類> <タイトル>            成果物を作る（種類: ${KINDS.join(", ")}）
  eni list [<種類>]                    成果物を一覧する
  eni next                            次に取り組むタスクを表示する
  eni prompt <名前> [引数...]          AI に渡す作業手順を表示する（名前: ${PROMPTS.map((p) => p.name).join(", ")}）

共通オプション:
  --root <フォルダ>   対象のリポジトリ（既定: 環境変数 ENI_ROOT、なければ現在のフォルダ）
  --no-commit         Git に自動コミットしない
`;

interface SeaModule {
  isSea(): boolean;
  getAsset(key: string): ArrayBuffer;
}

/** eni.exe（Node の Single Executable Application）として動いていれば node:sea を返す */
async function seaModule(): Promise<SeaModule | undefined> {
  try {
    const sea = (await import("node:sea")) as unknown as SeaModule;
    return sea.isSea() ? sea : undefined;
  } catch {
    return undefined;
  }
}

function webDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.ENI_WEB_DIR,
    path.resolve(here, "../../web"), // npm パッケージとして配布する場合
    path.resolve(here, "../../../web/dist"), // このリポジトリから動かす場合
  ].filter(Boolean) as string[];
  return candidates.find((d) => existsSync(path.join(d, "index.html")));
}

/** Web UI の読み出し元。eni.exe では同梱したファイル、それ以外はフォルダから読む */
function webSource(sea: SeaModule | undefined): WebSource | undefined {
  if (process.env.ENI_WEB_DIR || !sea) {
    const dir = webDir();
    return dir ? dirWebSource(dir) : undefined;
  }
  return mapWebSource((name) => {
    try {
      return new Uint8Array(sea.getAsset(`web/${name}`));
    } catch {
      return undefined;
    }
  });
}

const COMMANDS = ["init", "start", "serve", "mcp", "add", "list", "next", "prompt"];

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: "string" },
      port: { type: "string" },
      host: { type: "string" },
      choose: { type: "boolean" },
      "no-open": { type: "boolean" },
      name: { type: "string" },
      "no-commit": { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  const sea = await seaModule();
  // eni.exe をダブルクリックしたとき（引数なし）や、フォルダをドラッグしたときは start として動く
  let [command, ...rest] = positionals;
  let dropped: string | undefined;
  if (sea && command && !COMMANDS.includes(command) && isDirectory(command)) {
    dropped = command;
    command = "start";
  }
  if (sea && !command && !values.help && !values.version) command = "start";
  if (values.version) return void console.log(VERSION);
  if (values.help || !command) return void console.log(HELP);

  if (command === "start") {
    return runStart({
      explicit: dropped ?? values.root,
      choose: values.choose,
      port: values.port ? Number(values.port) : undefined,
      noOpen: values["no-open"],
      noCommit: values["no-commit"],
      web: webSource(sea),
    });
  }

  const root = path.resolve(values.root ?? process.env.ENI_ROOT ?? process.cwd());
  const store = await EniStore.open(root, values["no-commit"] ? { autoCommit: false } : {});

  switch (command) {
    case "init": {
      const already = await store.isInitialized();
      const r = await store.init(values.name);
      console.log(already ? `既に初期化されています: ${store.dir}` : `.eni/ を作りました: ${store.dir}`);
      if (r.git.warning) console.log(r.git.warning);
      return;
    }
    case "serve": {
      const port = Number(values.port ?? process.env.PORT ?? 4000);
      const hostname = values.host ?? "127.0.0.1";
      const web = webSource(sea);
      const extra = (process.env.ENI_ALLOWED_HOSTS ?? "").split(",");
      const app = createApp(store, { web, allowedHosts: allowedHostsFor(hostname, extra) });
      serve({ fetch: app.fetch, port, hostname }, (info) => {
        console.log(`エニを起動しました: http://${hostname === "0.0.0.0" ? "localhost" : hostname}:${info.port}`);
        console.log(`対象: ${root}`);
        if (hostname === "0.0.0.0" || hostname === "::") {
          console.log("他の端末から開く場合は、そのときのホスト名を ENI_ALLOWED_HOSTS（カンマ区切り）に指定してください");
        }
        if (!web) console.log("Web UI が見つかりません。`npm run build` を実行してください（API のみ提供中）");
      });
      return;
    }
    case "mcp": {
      // stdout は MCP の通信に使うため、ログは stderr に出す
      if (!(await store.isInitialized())) console.error(`警告: ${root} に .eni/ がありません。先に \`eni init\` を実行してください`);
      await runMcpStdio(store);
      return;
    }
    case "add": {
      const [kind, ...titleParts] = rest;
      if (!KINDS.includes(kind as Kind) || !titleParts.length) {
        throw new Error(`使い方: eni add <${KINDS.join("|")}> <タイトル>`);
      }
      const r = await store.create({ kind: kind as Kind, title: titleParts.join(" ") });
      console.log(`${r.value.id} ${r.value.title}`);
      return;
    }
    case "list": {
      const kind = rest[0] as Kind | undefined;
      if (kind && !KINDS.includes(kind)) throw new Error(`種類は ${KINDS.join(", ")} のいずれかです`);
      for (const a of await store.list({ kind })) {
        const label = KIND_INFO[a.kind].statusLabels[a.status] ?? a.status;
        console.log(`${a.id.padEnd(9)} [${label}] ${a.title}${a.links.length ? `  → ${a.links.join(", ")}` : ""}`);
      }
      return;
    }
    case "next": {
      const n = await store.nextTask();
      if (!n) return void console.log("取り組めるタスクがありません");
      console.log(`${n.task.id} ${n.task.title}（${n.reason}）`);
      for (const c of n.context) console.log(`  背景: ${c.id} ${c.title}`);
      for (const t of n.tests) console.log(`  テスト: ${t.id} ${t.title}`);
      return;
    }
    case "prompt": {
      const [name, ...args] = rest;
      const def = PROMPTS.find((p) => p.name === name);
      if (!def) {
        console.log("使い方: eni prompt <名前> [引数...]\n");
        for (const p of PROMPTS) {
          const usage = p.args.map((a) => (a.required ? `<${a.name}>` : `[${a.name}]`)).join(" ");
          console.log(`  ${`${p.name} ${usage}`.padEnd(36)}${p.title}`);
        }
        if (name) process.exitCode = 1;
        return;
      }
      // 最後の引数には残りをまとめて渡す（例: eni prompt change_impact REQ-002 SSO にも対応する）
      const last = def.args.length - 1;
      const values = Object.fromEntries(
        def.args.map((a, i) => [a.name, i === last ? args.slice(i).join(" ") || undefined : args[i]]),
      );
      console.log(await buildPrompt(store, name, values));
      return;
    }
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch(async (e) => {
  console.error(`エラー: ${(e as Error).message}`);
  // eni.exe をダブルクリックしたときは、メッセージを読めるようウィンドウをすぐには閉じない
  if ((await seaModule()) && process.stdin.isTTY) {
    console.error("\nEnter キーを押すと閉じます");
    process.stdin.resume();
    process.stdin.once("data", () => process.exit(1));
    return;
  }
  process.exit(1);
});
