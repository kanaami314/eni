/**
 * ターミナルを使わずにエニを起動するための部品（eni start / eni.exe のダブルクリック）。
 * どのフォルダを開くか、どのポートを使うか、画面をどう開くかを決める。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

export interface LauncherConfig {
  /** 前回開いたフォルダ */
  lastRoot?: string;
}

/** 設定ファイルの場所（Windows は %APPDATA%\eni、それ以外は ~/.config/eni） */
export function launcherConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
): string {
  const base =
    platform === "win32"
      ? (env.APPDATA ?? path.join(home, "AppData", "Roaming"))
      : (env.XDG_CONFIG_HOME ?? path.join(home, ".config"));
  return path.join(base, "eni", "launcher.json");
}

export function readLauncherConfig(file: string = launcherConfigPath()): LauncherConfig {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as LauncherConfig;
    return typeof v === "object" && v ? v : {};
  } catch {
    return {};
  }
}

export function writeLauncherConfig(config: LauncherConfig, file: string = launcherConfigPath()): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

export function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export interface RootCandidates {
  /** --root や、exe にドラッグしたフォルダ */
  explicit?: string;
  /** 環境変数 ENI_ROOT */
  env?: string;
  /** 起動したフォルダ（.eni/ があるときだけ使う） */
  cwd?: string;
  /** 前回開いたフォルダ */
  last?: string;
  /** フォルダを選び直す */
  choose?: boolean;
}

export type RootDecision = { root: string; source: "explicit" | "env" | "cwd" | "last" } | { root: undefined };

/** 開くフォルダを決める。決められないとき（root: undefined）はフォルダ選択の画面を出す */
export function decideRoot(c: RootCandidates, isDir: (p: string) => boolean = isDirectory): RootDecision {
  if (c.explicit && isDir(c.explicit)) return { root: path.resolve(c.explicit), source: "explicit" };
  if (c.choose) return { root: undefined };
  if (c.env && isDir(c.env)) return { root: path.resolve(c.env), source: "env" };
  if (c.cwd && existsSync(path.join(c.cwd, ".eni"))) return { root: path.resolve(c.cwd), source: "cwd" };
  if (c.last && isDir(c.last)) return { root: path.resolve(c.last), source: "last" };
  return { root: undefined };
}

/** ポートが空いているか */
export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
}

/** そのポートで、同じフォルダを開いたエニがもう動いているか */
export async function isEniRunning(port: number, root: string, host = "127.0.0.1"): Promise<boolean> {
  try {
    const res = await fetch(`http://${host}:${port}/api/meta`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const meta = (await res.json()) as { root?: string };
    return typeof meta.root === "string" && samePath(meta.root, root);
  } catch {
    return false;
  }
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

export type PortDecision = { port: number; reuse: boolean };

/** 使うポートを決める。同じフォルダのエニが動いていればそれを使い（reuse）、なければ空いているポートを探す */
export async function decidePort(root: string, start = 4000, tries = 20): Promise<PortDecision> {
  for (let port = start; port < start + tries; port++) {
    if (await isPortFree(port)) return { port, reuse: false };
    if (await isEniRunning(port, root)) return { port, reuse: true };
  }
  throw new Error(`${start}〜${start + tries - 1} 番のポートがすべて使われています`);
}

export interface Command {
  cmd: string;
  args: string[];
}

/** Windows のフォルダ選択ダイアログを出す PowerShell。選んだパスを UTF-8 で 1 行出力する */
export function chooseFolderCommand(initial?: string): Command {
  const quoted = (initial ?? "").replace(/'/g, "''");
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$d.Description = 'エニで管理するフォルダを選んでください'",
    "$d.ShowNewFolderButton = $true",
    quoted ? `$d.SelectedPath = '${quoted}'` : "",
    "$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true}",
    "if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }",
  ]
    .filter(Boolean)
    .join("; ");
  return { cmd: "powershell.exe", args: ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script] };
}

/** 既定のブラウザで URL を開くコマンド */
export function openUrlCommand(url: string, platform: NodeJS.Platform = process.platform): Command {
  if (platform === "win32") return { cmd: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] };
  if (platform === "darwin") return { cmd: "open", args: [url] };
  return { cmd: "xdg-open", args: [url] };
}
