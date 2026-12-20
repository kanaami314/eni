import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import {
  type EniStore,
  EniError,
  KINDS,
  KIND_INFO,
  PRIORITIES,
  allowedHostsFor,
  checkLocalRequest,
  createInputSchema,
  issueFromImprovement,
  kindSchema,
  updateInputSchema,
} from "../core/index.js";

const STATUS: Record<EniError["code"], ContentfulStatusCode> = {
  not_found: 404,
  invalid: 400,
  conflict: 409,
  not_initialized: 409,
  external: 502,
  forbidden: 403,
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

export interface AppOptions {
  /** ビルド済み Web UI のフォルダ。なければ API だけを提供する */
  webDir?: string;
  /** 受け付けるホスト名。既定はループバック（localhost, 127.0.0.1, ::1）のみ */
  allowedHosts?: string[];
}

/** Web UI 向けの HTTP API（と UI の配信）を作る */
export function createApp(store: EniStore, options: AppOptions = {}): Hono {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof EniError) return c.json({ error: err.message, code: err.code }, STATUS[err.code]);
    if (err instanceof z.ZodError) {
      return c.json({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    }
    console.error(err);
    return c.json({ error: (err as Error).message }, 500);
  });

  const api = new Hono();
  const allowedHosts = options.allowedHosts ?? allowedHostsFor();

  // 他サイトからの書き込み（CSRF）と DNS リバインディングを防ぐ
  api.use("*", async (c, next) => {
    const result = checkLocalRequest(
      {
        method: c.req.method,
        host: c.req.header("host") ?? new URL(c.req.url).host,
        origin: c.req.header("origin"),
        fetchSite: c.req.header("sec-fetch-site"),
      },
      allowedHosts,
    );
    if (!result.ok) return c.json({ error: result.reason, code: "forbidden" }, 403);
    await next();
  });

  api.get("/meta", async (c) =>
    c.json({
      name: store.settings.name,
      root: store.root,
      initialized: await store.isInitialized(),
      kinds: Object.fromEntries(KINDS.map((k) => [k, KIND_INFO[k]])),
      priorities: PRIORITIES,
    }),
  );

  api.post("/init", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    return c.json(await store.init(body.name));
  });

  api.get("/overview", async (c) => c.json(await store.overview()));

  api.get("/artifacts", async (c) => {
    const q = c.req.query();
    return c.json(
      await store.list({
        kind: q.kind ? kindSchema.parse(q.kind) : undefined,
        status: q.status || undefined,
        query: q.q || undefined,
        tag: q.tag || undefined,
      }),
    );
  });

  api.post("/artifacts", async (c) => c.json(await store.create(createInputSchema.parse(await c.req.json())), 201));

  api.get("/artifacts/:id", async (c) => c.json(await store.get(c.req.param("id"))));

  api.patch("/artifacts/:id", async (c) =>
    c.json(await store.update(c.req.param("id"), updateInputSchema.parse(await c.req.json()))),
  );

  api.delete("/artifacts/:id", async (c) => c.json(await store.remove(c.req.param("id"))));

  api.get("/artifacts/:id/trace", async (c) => c.json(await store.trace(c.req.param("id"))));

  api.get("/next-task", async (c) => c.json(await store.nextTask()));

  api.post("/ideas/:id/requirement", async (c) => c.json(await store.requirementFromIdea(c.req.param("id")), 201));

  api.post("/requirements/:id/tests", async (c) =>
    c.json(await store.testsFromRequirement(c.req.param("id")), 201),
  );

  api.post("/improvements/:id/issue", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dryRun?: boolean };
    return c.json(await issueFromImprovement(store, c.req.param("id"), { dryRun: body.dryRun }));
  });

  api.get("/history", async (c) => c.json(await store.history(Number(c.req.query("limit") ?? 50))));

  api.post("/artifacts/:id/restore", async (c) => {
    const { commit } = z.object({ commit: z.string() }).parse(await c.req.json());
    return c.json(await store.restore(c.req.param("id"), commit));
  });

  app.route("/api", api);
  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  const webDir = options.webDir;
  if (webDir && existsSync(path.join(webDir, "index.html"))) {
    const root = path.resolve(webDir);
    app.get("*", async (c) => {
      const rel = decodeURIComponent(new URL(c.req.url).pathname);
      let file = path.resolve(root, `.${rel}`);
      if (!file.startsWith(root + path.sep) || !existsSync(file) || rel === "/") file = path.join(root, "index.html");
      const ext = path.extname(file);
      const data = await readFile(file);
      return c.body(data, 200, {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
      });
    });
  } else {
    app.get("/", (c) =>
      c.text("エニ API は動いています。Web UI を使うには `npm run build` で packages/web をビルドしてください。"),
    );
  }

  return app;
}
