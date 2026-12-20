import { z } from "zod";

/** 成果物の種類（開発の6工程 + スケジュールの節目 + 工程をまたいで考えを広げるノート） */
export const KINDS = ["idea", "requirement", "design", "task", "test", "improvement", "milestone", "note"] as const;
export type Kind = (typeof KINDS)[number];

export interface KindInfo {
  /** ID の接頭辞（例: TASK-001） */
  prefix: string;
  /** .eni/ 配下のフォルダ名 */
  dir: string;
  /** 画面表示用の名前 */
  label: string;
  /** 取りうる状態。先頭が既定値 */
  statuses: readonly string[];
  /** 状態の表示名 */
  statusLabels: Record<string, string>;
  /** 終わった扱いの状態（期限を過ぎても「遅れ」にしない） */
  closed: readonly string[];
}

export const KIND_INFO: Record<Kind, KindInfo> = {
  idea: {
    prefix: "IDEA",
    dir: "ideas",
    label: "アイデア",
    statuses: ["memo", "considering", "adopted", "rejected"],
    statusLabels: { memo: "メモ", considering: "検討中", adopted: "採用", rejected: "却下" },
    closed: ["adopted", "rejected"],
  },
  requirement: {
    prefix: "REQ",
    dir: "requirements",
    label: "要件",
    statuses: ["draft", "agreed", "done"],
    statusLabels: { draft: "下書き", agreed: "合意済み", done: "完了" },
    closed: ["done"],
  },
  design: {
    prefix: "ARCH",
    dir: "design",
    label: "設計",
    statuses: ["draft", "current", "obsolete"],
    statusLabels: { draft: "下書き", current: "最新", obsolete: "廃止" },
    closed: ["current", "obsolete"],
  },
  task: {
    prefix: "TASK",
    dir: "tasks",
    label: "タスク",
    statuses: ["todo", "doing", "done"],
    statusLabels: { todo: "Todo", doing: "Doing", done: "Done" },
    closed: ["done"],
  },
  test: {
    prefix: "TEST",
    dir: "tests",
    label: "テスト",
    statuses: ["todo", "pass", "fail"],
    statusLabels: { todo: "未実施", pass: "OK", fail: "NG" },
    closed: ["pass"],
  },
  improvement: {
    prefix: "IMP",
    dir: "improvements",
    label: "改善",
    statuses: ["open", "issued", "done", "wontfix"],
    statusLabels: { open: "未対応", issued: "issue化済み", done: "対応済み", wontfix: "対応しない" },
    closed: ["done", "wontfix"],
  },
  milestone: {
    prefix: "MS",
    dir: "milestones",
    label: "マイルストーン",
    statuses: ["open", "done"],
    statusLabels: { open: "予定", done: "達成" },
    closed: ["done"],
  },
  note: {
    prefix: "NOTE",
    dir: "notes",
    label: "ノート",
    statuses: ["active", "archived"],
    statusLabels: { active: "使用中", archived: "しまった" },
    closed: ["archived"],
  },
};

/** 開発の工程（マイルストーンとノートを除く）。画面の「糸」に並べる順 */
export const STAGES = KINDS.filter((k) => k !== "milestone" && k !== "note");

export const PRIORITIES = ["must", "should", "could"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const ID_PATTERN = /^(IDEA|REQ|ARCH|TASK|TEST|IMP|MS|NOTE)-(\d{3,})$/;

/** 成果物1件。ファイルの front matter と本文に対応する */
export interface Artifact {
  id: string;
  kind: Kind;
  title: string;
  status: string;
  priority?: Priority;
  tags: string[];
  /** 関連する成果物の ID（例: タスク → 要件） */
  links: string[];
  /** 改善を issue 化したときの URL */
  issue?: string;
  /** 開始日（YYYY-MM-DD） */
  start?: string;
  /** 期限。マイルストーンでは予定日（YYYY-MM-DD） */
  due?: string;
  created: string;
  updated: string;
  /** Markdown 本文 */
  body: string;
}

/** 一覧用の軽い表現（本文なし） */
export type ArtifactSummary = Omit<Artifact, "body">;

export const kindSchema = z.enum(KINDS);
export const prioritySchema = z.enum(PRIORITIES);
export const idSchema = z.string().regex(ID_PATTERN, "ID は TASK-001 のような形式です");

/** 日付（YYYY-MM-DD）。存在しない日付（2月30日など）は受け付けない */
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日付は 2026-01-31 のような形式です")
  .refine(isValidDate, "存在しない日付です");

export function isValidDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

export const createInputSchema = z.object({
  kind: kindSchema,
  title: z.string().trim().min(1, "タイトルは必須です").max(200),
  body: z.string().optional(),
  status: z.string().optional(),
  priority: prioritySchema.optional(),
  tags: z.array(z.string()).optional(),
  links: z.array(idSchema).optional(),
  start: dateSchema.optional(),
  due: dateSchema.optional(),
});
export type CreateInput = z.infer<typeof createInputSchema>;

export const updateInputSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  body: z.string().optional(),
  status: z.string().optional(),
  priority: prioritySchema.nullable().optional(),
  tags: z.array(z.string()).optional(),
  /** リンクを丸ごと置き換える */
  links: z.array(idSchema).optional(),
  /** リンクを追加する */
  addLinks: z.array(idSchema).optional(),
  /** リンクを外す */
  removeLinks: z.array(idSchema).optional(),
  issue: z.string().optional(),
  /** null で消す */
  start: dateSchema.nullable().optional(),
  due: dateSchema.nullable().optional(),
  /**
   * 編集を始めたときに読んだ updated。指定すると、そのあとに別の誰か（UI や AI）が
   * 保存していた場合は上書きせず conflict エラーにする（楽観ロック）
   */
  baseUpdated: z.string().optional(),
});
export type UpdateInput = z.infer<typeof updateInputSchema>;

export interface ListFilter {
  kind?: Kind;
  status?: string;
  /** タイトル・本文・タグの部分一致 */
  query?: string;
  tag?: string;
}

export class EniError extends Error {
  constructor(
    message: string,
    public readonly code: "not_found" | "invalid" | "conflict" | "not_initialized" | "external" | "forbidden" = "invalid",
  ) {
    super(message);
    this.name = "EniError";
  }
}

export function kindFromId(id: string): Kind {
  const m = ID_PATTERN.exec(id);
  if (!m) throw new EniError(`ID の形式が正しくありません: ${id}`);
  const prefix = m[1];
  const kind = KINDS.find((k) => KIND_INFO[k].prefix === prefix);
  if (!kind) throw new EniError(`不明な ID 接頭辞です: ${prefix}`);
  return kind;
}
