import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/mcp/server.js";

const pkgDir = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"));

describe("npm パッケージ", () => {
  it("バージョンは package.json から読む", () => {
    expect(VERSION).toBe(pkg.version);
  });

  it("eni コマンドと同梱の Web UI を配布物に含める", () => {
    expect(pkg.private).toBeUndefined();
    expect(pkg.bin).toEqual({ eni: "dist/cli/index.js" });
    expect(pkg.files).toEqual(expect.arrayContaining(["dist", "web", "README.md", "LICENSE"]));
    expect(pkg.scripts.prepack).toContain("copy-web");
    expect(existsSync(path.join(pkgDir, "README.md"))).toBe(true);
  });

  it("CLI の入口は node で直接実行できる", () => {
    const src = readFileSync(path.join(pkgDir, "src/cli/index.ts"), "utf8");
    expect(src.startsWith("#!/usr/bin/env node")).toBe(true);
  });
});
