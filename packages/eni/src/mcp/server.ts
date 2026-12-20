import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  type EniStore,
  EniError,
  KINDS,
  KIND_INFO,
  PRIORITIES,
  ID_PATTERN,
  PROMPTS,
  buildPrompt,
  issueFromImprovement,
  summarize,
} from "../core/index.js";

// src/mcp と dist/mcp のどちらから読んでも packages/eni/package.json を指す
/** eni.exe ではビルド時に埋め込む（同梱しない package.json を読まずに済むように） */
declare const __ENI_VERSION__: string | undefined;
export const VERSION: string =
  typeof __ENI_VERSION__ === "string" ? __ENI_VERSION__ : createRequire(import.meta.url)("../../package.json").version;

const kindDoc = KINDS.map(
  (k) => `${k}（${KIND_INFO[k].label}, ${KIND_INFO[k].prefix}-001, 状態: ${KIND_INFO[k].statuses.join("/")}）`,
).join("、");

const INSTRUCTIONS = `エニは開発の企画から保守運用までの成果物を、リポジトリの .eni/ に Markdown で管理するツールです。
成果物の種類: ${kindDoc}。
ノート（NOTE）はアイデア出しのメモ帳で、本文に加えて手描きの図（Excalidraw）を持てます。eni_get で図の中の文字も読めます。
成果物は links でつながります（タスク → 要件、テスト → 要件、要件 → アイデア、設計 → 要件 のように、下流から上流へリンクします）。
作業を始めるときは eni_overview と eni_next_task で状況と背景をつかみ、実装が終わったら eni_update でタスクを done にしてください。
大きなタスクは eni_create で小さなタスク（30分〜半日）に分け、元の要件にリンクしてください。
タスクには start（開始日）と due（期限）を YYYY-MM-DD で付けられます。節目の日付は milestone（マイルストーン）として作り、タスクからリンクします。期限の状況は eni_schedule で確かめてください。
本文を書き換えるときは、eni_get で読んだ updated を eni_update の baseUpdated に渡すと、人が画面で同時に編集した内容を上書きせずに済みます。
書き込みはすべて自動で Git にコミットされるので、eni_history と eni_restore で戻せます。
作業手順はプロンプトとしても用意しています: ${PROMPTS.map((p) => `${p.name}（${p.title}）`).join("、")}。`;

const idArg = z.string().regex(ID_PATTERN).describe("成果物の ID（例: TASK-003）");
const idList = z.array(z.string().regex(ID_PATTERN));
const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(data: unknown, note?: string): ToolResult {
  const json = JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text: note ? `${note}\n\n${json}` : json }] };
}

function fail(e: unknown): ToolResult {
  const message =
    e instanceof EniError
      ? e.message
      : e instanceof z.ZodError
        ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        : (e as Error).message;
  return { content: [{ type: "text", text: `エラー: ${message}` }], isError: true };
}

function gitNote(git: { committed: boolean; hash?: string; warning?: string }): string | undefined {
  if (git.committed) return `Git にコミットしました（${git.hash}）`;
  return git.warning;
}

/** エニの全工程を MCP ツールとして公開するサーバーを作る */
export function createMcpServer(store: EniStore): McpServer {
  const server = new McpServer({ name: "eni", version: VERSION }, { instructions: INSTRUCTIONS });

  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>,
    readOnly = false,
  ) =>
    server.registerTool(
      name,
      { description, inputSchema, annotations: { readOnlyHint: readOnly } },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (async (args: any) => {
        try {
          return await handler(args);
        } catch (e) {
          return fail(e);
        }
      }) as never,
    );

  tool(
    "eni_overview",
    "プロジェクトの全体像: 種類ごと・状態ごとの件数、最近更新された成果物、次に取り組むタスク、期限の近いもの、作業中のタスク、確かめていないテスト、マイルストーンの進み具合。作業の最初に呼ぶ",
    {},
    async () => ok(await store.overview()),
    true,
  );

  tool(
    "eni_list",
    "成果物を一覧する（本文なし）。種類・状態・キーワード・タグで絞り込める",
    {
      kind: z.enum(KINDS).optional().describe("種類"),
      status: z.string().optional().describe("状態（例: todo）"),
      query: z.string().optional().describe("タイトル・本文・タグの部分一致"),
      tag: z.string().optional(),
    },
    async (args) => ok(await store.list(args)),
    true,
  );

  tool(
    "eni_get",
    "成果物を1件、本文とリンク先の概要つきで取得する。ノートなら手描きの図の中の文字（drawing.texts）も返す",
    { id: idArg },
    async ({ id }) => {
      // ノートは手描きの中の文字も一緒に返す
      const a = id.startsWith("NOTE-") ? await store.readNote(id) : await store.get(id);
      const trace = await store.trace(id, 1);
      return ok({ ...a, linkedTo: trace.upstream, linkedFrom: trace.downstream });
    },
    true,
  );

  tool(
    "eni_create",
    "成果物を作る。タスクやテストは links で要件にリンクする。ID は自動で振られる",
    {
      kind: z.enum(KINDS),
      title: z.string().min(1),
      body: z.string().optional().describe("Markdown 本文。設計なら ```mermaid の図を入れる"),
      status: z.string().optional().describe("省略時はその種類の最初の状態"),
      priority: z.enum(PRIORITIES).optional(),
      tags: z.array(z.string()).optional(),
      links: idList.optional().describe("リンク先（上流）の ID。マイルストーンに入れるタスクは MS-001 にもリンクする"),
      start: dateArg.optional().describe("開始日（YYYY-MM-DD）"),
      due: dateArg.optional().describe("期限。マイルストーンでは予定日（YYYY-MM-DD）"),
    },
    async (args) => {
      const r = await store.create(args);
      return ok(r.value, `${r.value.id} を作りました。${gitNote(r.git) ?? ""}`);
    },
  );

  tool(
    "eni_create_many",
    "成果物をまとめて作る（例: 要件を複数のタスクに分解する）",
    {
      items: z
        .array(
          z.object({
            kind: z.enum(KINDS),
            title: z.string().min(1),
            body: z.string().optional(),
            status: z.string().optional(),
            priority: z.enum(PRIORITIES).optional(),
            tags: z.array(z.string()).optional(),
            links: idList.optional(),
            start: dateArg.optional(),
            due: dateArg.optional(),
          }),
        )
        .min(1)
        .max(50),
    },
    async ({ items }) => {
      const created = [];
      for (const item of items) created.push(summarize((await store.create(item)).value));
      return ok(created, `${created.length} 件作りました。`);
    },
  );

  tool(
    "eni_update",
    "成果物を更新する。指定した項目だけが変わる。状態の変更（例: タスクを done に）もこれで行う",
    {
      id: idArg,
      title: z.string().min(1).optional(),
      body: z.string().optional().describe("本文を丸ごと置き換える"),
      status: z.string().optional(),
      priority: z.enum(PRIORITIES).nullable().optional(),
      tags: z.array(z.string()).optional(),
      addLinks: idList.optional(),
      removeLinks: idList.optional(),
      start: dateArg.nullable().optional().describe("開始日。null で消す"),
      due: dateArg.nullable().optional().describe("期限。null で消す"),
      baseUpdated: z
        .string()
        .optional()
        .describe(
          "eni_get で読んだときの updated。本文などを書き換えるときに渡すと、その間に人が画面で保存していた場合に上書きせずエラーにする",
        ),
    },
    async ({ id, ...patch }) => {
      const r = await store.update(id, patch);
      return ok(r.value, `${id} を更新しました。${gitNote(r.git) ?? ""}`);
    },
  );

  tool(
    "eni_delete",
    "成果物を削除する。ほかの成果物からのリンクも外れる（Git 履歴から戻せる）",
    { id: idArg },
    async ({ id }) => {
      const r = await store.remove(id);
      return ok(r.value, `${id} を削除しました。${gitNote(r.git) ?? ""}`);
    },
  );

  tool(
    "eni_next_task",
    "次に取り組むタスクと、その背景（要件・設計・アイデアの本文）と関連テストを返す。実装を始める前に呼ぶ",
    {},
    async () => {
      const n = await store.nextTask();
      return n ? ok(n) : ok(null, "取り組めるタスクがありません。要件から eni_create でタスクを作ってください。");
    },
    true,
  );

  tool(
    "eni_schedule",
    "スケジュール: 期限切れ・期限間近（3日以内）の成果物、期間内の予定（開始日・期限）、マイルストーンと進み具合、日付のないタスク。「今週の期限は？」などに使う",
    {
      from: dateArg.optional().describe("この日以降にかかるものだけ（YYYY-MM-DD）"),
      to: dateArg.optional().describe("この日以前にかかるものだけ（YYYY-MM-DD）"),
    },
    async (args) => ok(await store.schedule(args)),
    true,
  );

  tool(
    "eni_trace",
    "リンクをたどり、根拠（upstream）と変更の影響範囲（downstream）を返す。要件を変えるときに呼ぶ",
    { id: idArg },
    async ({ id }) => ok(await store.trace(id)),
    true,
  );

  tool(
    "eni_requirement_from_idea",
    "アイデアから要件のたたき台（目的・対象ユーザー・ストーリー・受け入れ条件）を作り、アイデアを採用にする",
    { ideaId: idArg },
    async ({ ideaId }) => {
      const r = await store.requirementFromIdea(ideaId);
      return ok(r.value, `${r.value.id} を作りました。本文のテンプレートを埋めてください。`);
    },
  );

  tool(
    "eni_tests_from_requirement",
    "要件本文の「## 受け入れ条件」の箇条書きから、テスト項目を作る（既にあるものは作らない）",
    { requirementId: idArg },
    async ({ requirementId }) => {
      const r = await store.testsFromRequirement(requirementId);
      return ok(r.value.map(summarize), `${r.value.length} 件のテスト項目を作りました。`);
    },
  );

  tool(
    "eni_issue_from_improvement",
    "改善メモを GitHub issue にし、URL を記録する。dryRun で送る前の内容を確認できる",
    { id: idArg, dryRun: z.boolean().optional() },
    async ({ id, dryRun }) => {
      const r = await issueFromImprovement(store, id, { dryRun });
      return dryRun ? ok(r.draft, "送信前の内容です。") : ok(r.value, `issue を作りました: ${r.url}`);
    },
  );

  tool(
    "eni_history",
    ".eni/ の変更履歴（Git コミット）を新しい順に返す",
    { limit: z.number().int().min(1).max(200).optional() },
    async ({ limit }) => ok(await store.history(limit)),
    true,
  );

  tool(
    "eni_restore",
    "成果物を過去のコミット時点の内容に戻す（戻したこと自体も新しいコミットになる）",
    { id: idArg, commit: z.string().regex(/^[0-9a-f]{4,40}$/i).describe("eni_history のハッシュ") },
    async ({ id, commit }) => {
      const r = await store.restore(id, commit);
      return ok(r.value, `${id} を ${commit} の時点に戻しました。${gitNote(r.git) ?? ""}`);
    },
  );

  // 作業手順のプロンプト（Claude Code では /mcp__eni__next_task のようなスラッシュコマンドになる）
  for (const p of PROMPTS) {
    const argsSchema = Object.fromEntries(
      p.args.map((a) => [a.name, a.required ? z.string().describe(a.description) : z.string().optional().describe(a.description)]),
    );
    server.registerPrompt(
      p.name,
      { title: p.title, description: p.description, argsSchema },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (async (args: Record<string, string | undefined>) => {
        try {
          const text = await buildPrompt(store, p.name, args ?? {});
          return { description: p.title, messages: [{ role: "user", content: { type: "text", text } }] };
        } catch (e) {
          const code = e instanceof EniError && e.code !== "invalid" && e.code !== "not_found" ? ErrorCode.InternalError : ErrorCode.InvalidParams;
          throw new McpError(code, `エラー: ${(e as Error).message}`);
        }
      }) as never,
    );
  }

  return server;
}

export async function runMcpStdio(store: EniStore): Promise<void> {
  const server = createMcpServer(store);
  await server.connect(new StdioServerTransport());
}
