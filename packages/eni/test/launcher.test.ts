import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chooseFolderCommand,
  decidePort,
  decideRoot,
  dirWebSource,
  mapWebSource,
  launcherConfigPath,
  openUrlCommand,
  readLauncherConfig,
  writeLauncherConfig,
} from "../src/core/index.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "eni-launcher-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("decideRoot", () => {
  it("ドラッグしたフォルダを最優先する", () => {
    const r = decideRoot({ explicit: dir, last: tmpdir() });
    expect(r).toEqual({ root: path.resolve(dir), source: "explicit" });
  });

  it("起動したフォルダは .eni/ があるときだけ使う", () => {
    expect(decideRoot({ cwd: dir }).root).toBeUndefined();
    mkdirSync(path.join(dir, ".eni"));
    expect(decideRoot({ cwd: dir })).toEqual({ root: path.resolve(dir), source: "cwd" });
  });

  it("前回のフォルダを使い、消えていればフォルダ選択に回す", () => {
    expect(decideRoot({ last: dir })).toEqual({ root: path.resolve(dir), source: "last" });
    expect(decideRoot({ last: path.join(dir, "なし") }).root).toBeUndefined();
  });

  it("選び直しのときは前回のフォルダを使わない", () => {
    expect(decideRoot({ last: dir, choose: true }).root).toBeUndefined();
  });
});

describe("設定ファイル", () => {
  it("Windows は APPDATA に置く", () => {
    expect(launcherConfigPath({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "win32")).toContain(path.join("eni", "launcher.json"));
  });

  it("読み書きでき、壊れていても空として扱う", () => {
    const file = path.join(dir, "sub", "launcher.json");
    expect(readLauncherConfig(file)).toEqual({});
    writeLauncherConfig({ lastRoot: "C:\\work\\アプリ" }, file);
    expect(readLauncherConfig(file)).toEqual({ lastRoot: "C:\\work\\アプリ" });
  });
});

describe("decidePort", () => {
  let busy: Server | undefined;
  const sockets: Socket[] = [];
  afterEach(() => {
    for (const s of sockets) s.destroy();
    return new Promise<void>((r) => (busy ? busy.close(() => r()) : r()));
  });

  it("使われているポートを飛ばす", async () => {
    busy = createServer((s) => sockets.push(s));
    const port = await new Promise<number>((r) => busy!.listen(0, "127.0.0.1", () => r((busy!.address() as { port: number }).port)));
    const d = await decidePort(dir, port, 5);
    expect(d.reuse).toBe(false);
    expect(d.port).toBeGreaterThan(port);
  });
});

describe("コマンド", () => {
  it("フォルダ選択の初期値の引用符を逃がす", () => {
    const c = chooseFolderCommand("C:\\it's");
    expect(c.cmd).toBe("powershell.exe");
    expect(c.args.at(-1)).toContain("'C:\\it''s'");
  });

  it("OS ごとにブラウザを開くコマンドを変える", () => {
    expect(openUrlCommand("http://127.0.0.1:4000", "win32").cmd).toBe("rundll32.exe");
    expect(openUrlCommand("http://127.0.0.1:4000", "darwin").cmd).toBe("open");
  });
});

describe("Web UI の読み出し元", () => {
  it("フォルダの外は読まない", async () => {
    const { writeFileSync } = await import("node:fs");
    const web = path.join(dir, "web");
    mkdirSync(path.join(web, "assets"), { recursive: true });
    writeFileSync(path.join(web, "index.html"), "<html>");
    writeFileSync(path.join(web, "assets", "a.js"), "js");
    writeFileSync(path.join(dir, "secret.txt"), "秘密");
    const src = dirWebSource(web)!;
    expect(Buffer.from((await src.read("/assets/a.js"))!).toString()).toBe("js");
    expect(await src.read("/../secret.txt")).toBeUndefined();
    expect(await src.read("/%2e%2e/secret.txt")).toBeUndefined();
    expect(await src.read("/assets")).toBeUndefined();
  });

  it("同梱ファイルから読み、/ は index.html にする", async () => {
    const files: Record<string, string> = { "index.html": "<html>", "assets/a.js": "js" };
    const src = mapWebSource((n) => (n in files ? new TextEncoder().encode(files[n]) : undefined));
    expect(new TextDecoder().decode(await src.read("/"))).toBe("<html>");
    expect(new TextDecoder().decode(await src.read("/assets/../assets/a.js"))).toBe("js");
    expect(await src.read("/../../etc/passwd")).toBeUndefined();
  });
});
