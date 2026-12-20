import { execFile, spawn } from "node:child_process";
import { serve } from "@hono/node-server";
import {
  EniStore,
  allowedHostsFor,
  chooseFolderCommand,
  decidePort,
  decideRoot,
  launcherConfigPath,
  openUrlCommand,
  readLauncherConfig,
  writeLauncherConfig,
  type WebSource,
} from "../core/index.js";
import { createApp } from "../server/app.js";

export interface StartOptions {
  /** --root や、eni.exe にドラッグしたフォルダ */
  explicit?: string;
  /** 前回のフォルダを使わず選び直す */
  choose?: boolean;
  /** 最初に試すポート */
  port?: number;
  /** ブラウザを開かない */
  noOpen?: boolean;
  noCommit?: boolean;
  web?: WebSource;
}

/** Windows のフォルダ選択ダイアログを出し、選んだパスを返す（キャンセルなら undefined） */
function chooseFolder(initial?: string): Promise<string | undefined> {
  const { cmd, args } = chooseFolderCommand(initial);
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, encoding: "utf8" }, (err, stdout) => {
      if (err) return reject(new Error(`フォルダ選択の画面を出せませんでした: ${err.message}`));
      resolve(stdout.trim() || undefined);
    });
  });
}

function openUrl(url: string): void {
  const { cmd, args } = openUrlCommand(url);
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => console.log(`ブラウザで ${url} を開いてください`));
    child.unref();
  } catch {
    console.log(`ブラウザで ${url} を開いてください`);
  }
}

/**
 * ターミナルを使わずに起動するための入口（eni start / eni.exe のダブルクリック）。
 * 開くフォルダを決め（初回は選んでもらう）、.eni/ がなければ作り、Web UI を起動してブラウザで開く。
 */
export async function runStart(opts: StartOptions): Promise<void> {
  const configFile = launcherConfigPath();
  const config = readLauncherConfig(configFile);
  const decided = decideRoot({
    explicit: opts.explicit,
    choose: opts.choose,
    env: process.env.ENI_ROOT,
    cwd: process.cwd(),
    last: config.lastRoot,
  });
  let root = decided.root;
  if (!root) {
    if (process.platform !== "win32") {
      root = process.cwd();
    } else {
      console.log("エニで管理するフォルダを選んでください（別のウィンドウが開きます）");
      root = await chooseFolder(config.lastRoot);
      if (!root) {
        console.log("フォルダが選ばれなかったため終了します");
        return;
      }
    }
  }

  const store = await EniStore.open(root, opts.noCommit ? { autoCommit: false } : {});
  if (!(await store.isInitialized())) {
    const r = await store.init();
    console.log(`.eni/ を作りました: ${store.dir}`);
    if (r.git.warning) console.log(`（${r.git.warning}。変更の履歴を残すには、このフォルダを Git リポジトリにしてください）`);
  }
  writeLauncherConfig({ ...config, lastRoot: root }, configFile);

  const { port, reuse } = await decidePort(root, opts.port ?? 4000);
  const url = `http://127.0.0.1:${port}`;
  if (reuse) {
    console.log(`このフォルダのエニはもう起動しています: ${url}`);
    if (!opts.noOpen) openUrl(url);
    return;
  }

  const hostname = "127.0.0.1";
  const app = createApp(store, { web: opts.web, allowedHosts: allowedHostsFor(hostname) });
  serve({ fetch: app.fetch, port, hostname }, () => {
    console.log(`エニを起動しました: ${url}`);
    console.log(`対象のフォルダ: ${root}`);
    console.log("");
    console.log("このウィンドウを閉じると、エニは止まります。");
    console.log("別のフォルダを開くときは、そのフォルダを eni.exe にドラッグしてください。");
    if (!opts.noOpen) openUrl(url);
  });
}
