import { promises as fs } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { parse, serialize } from "./frontmatter.js";
import { GitRecorder, type CommitResult, type HistoryEntry } from "./git.js";
import { type Drawing, drawingText, normalizeDrawing } from "./drawing.js";
import {
  type Artifact,
  type ArtifactSummary,
  type CreateInput,
  type Kind,
  type ListFilter,
  type Priority,
  type UpdateInput,
  EniError,
  KINDS,
  KIND_INFO,
  createInputSchema,
  dateSchema,
  idSchema,
  kindFromId,
  updateInputSchema,
} from "./types.js";

export const ENI_DIR = ".eni";

export interface EniConfig {
  /** プロジェクト名 */
  name: string;
  /** 書き込みのたびに Git コミットするか */
  autoCommit: boolean;
  /** issue を作る GitHub リポジトリ（owner/name）。未指定なら git remote から推定 */
  githubRepo?: string;
}

export interface StoreOptions {
  /** 自動コミットの設定を上書きする（テスト用など） */
  autoCommit?: boolean;
  now?: () => Date;
}

export interface WriteResult<T> {
  value: T;
  git: CommitResult;
}

export interface TraceNode extends ArtifactSummary {
  /** 起点からの距離 */
  depth: number;
}

export interface TraceResult {
  root: ArtifactSummary;
  /** 起点がリンクしている先（根拠・背景） */
  upstream: TraceNode[];
  /** 起点にリンクしている成果物（変更の影響を受ける） */
  downstream: TraceNode[];
  /** 存在しない ID へのリンク */
  missing: string[];
}

export interface NextTask {
  task: Artifact;
  /** タスクの背景となる要件・設計・アイデア（本文つき） */
  context: Artifact[];
  /** 同じ要件に紐づくテスト項目 */
  tests: ArtifactSummary[];
  reason: string;
}

export interface Overview {
  name: string;
  root: string;
  counts: Record<Kind, Record<string, number>>;
  recent: ArtifactSummary[];
  nextTask: { id: string; title: string; status: string } | null;
  /** 期限切れ・期限間近（画面の通知に使う） */
  deadlines: Deadlines;
  /** 作業中（doing）のタスク */
  doing: ArtifactSummary[];
  /** まだ確かめていない（未実施・NG の）テスト。NG を先に並べる */
  testsToCheck: ArtifactSummary[];
  /** 達成していないマイルストーンと、リンクしたタスクの進み具合（予定日の近い順） */
  milestones: MilestoneProgress[];
}

export interface ScheduleItem extends ArtifactSummary {
  /** 終わった状態か（タスクなら done） */
  closed: boolean;
  /** 期限を過ぎて終わっていない */
  overdue: boolean;
  /** 期限まであと何日か（今日なら 0、過ぎていれば負）。期限がなければなし */
  daysLeft?: number;
  /** リンクしているマイルストーンの ID */
  milestone?: string;
}

export interface MilestoneProgress extends ScheduleItem {
  /** このマイルストーンにリンクしているタスク */
  tasks: { total: number; done: number };
}

export interface Deadlines {
  /** 今日（ローカル時刻、YYYY-MM-DD） */
  today: string;
  /** 期限切れ。期限の古い順 */
  overdue: ScheduleItem[];
  /** 今日から DUE_SOON_DAYS 日以内に期限が来る。期限の近い順 */
  soon: ScheduleItem[];
}

export interface ScheduleFilter {
  /** この日以降にかかるものだけ（YYYY-MM-DD） */
  from?: string;
  /** この日以前にかかるものだけ（YYYY-MM-DD） */
  to?: string;
}

export interface Schedule extends Deadlines {
  /** 開始日か期限があるもの（マイルストーンを除く）。始まりの早い順 */
  items: ScheduleItem[];
  milestones: MilestoneProgress[];
  /** 日付が決まっていない、終わっていないタスク */
  unscheduled: ArtifactSummary[];
}

/** 何日前から「期限間近」として知らせるか */
export const DUE_SOON_DAYS = 3;

const PRIORITY_ORDER: Record<string, number> = { must: 0, should: 1, could: 2 };

export class EniStore {
  readonly root: string;
  readonly dir: string;
  private readonly git: GitRecorder;
  private config: EniConfig;
  private readonly now: () => Date;

  private constructor(root: string, config: EniConfig, private readonly options: StoreOptions) {
    this.root = path.resolve(root);
    this.dir = path.join(this.root, ENI_DIR);
    this.git = new GitRecorder(this.root);
    this.config = config;
    this.now = options.now ?? (() => new Date());
  }

  /** 既存の .eni/ を開く。初期化前でも開けるが、書き込みは init() 後のみ */
  static async open(root: string, options: StoreOptions = {}): Promise<EniStore> {
    const store = new EniStore(root, defaultConfig(root), options);
    await store.loadConfig();
    return store;
  }

  get settings(): Readonly<EniConfig> {
    return this.config;
  }

  private get autoCommit(): boolean {
    return this.options.autoCommit ?? this.config.autoCommit;
  }

  async isInitialized(): Promise<boolean> {
    return exists(path.join(this.dir, "config.yaml"));
  }

  private async loadConfig(): Promise<void> {
    const file = path.join(this.dir, "config.yaml");
    if (!(await exists(file))) return;
    const raw = (YAML.parse(await fs.readFile(file, "utf8")) as Partial<EniConfig>) ?? {};
    this.config = { ...defaultConfig(this.root), ...raw };
  }

  /** .eni/ を作る。既にあれば何もしない */
  async init(name?: string): Promise<WriteResult<EniConfig>> {
    if (await this.isInitialized()) return { value: this.config, git: { committed: false } };
    await fs.mkdir(this.dir, { recursive: true });
    for (const kind of KINDS) {
      const d = path.join(this.dir, KIND_INFO[kind].dir);
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, ".gitkeep"), "");
    }
    this.config = { ...defaultConfig(this.root), ...(name ? { name } : {}) };
    await fs.writeFile(path.join(this.dir, "config.yaml"), YAML.stringify(this.config));
    await fs.writeFile(path.join(this.dir, "README.md"), ENI_README);
    const git = await this.record([this.dir], "eni: init");
    return { value: this.config, git };
  }

  private async ensureInitialized(): Promise<void> {
    if (!(await this.isInitialized())) {
      throw new EniError(`.eni/ がありません。先に \`eni init\` を実行してください（${this.root}）`, "not_initialized");
    }
  }

  private fileFor(id: string): string {
    const kind = kindFromId(id);
    return path.join(this.dir, KIND_INFO[kind].dir, `${id}.md`);
  }

  private rel(file: string): string {
    return path.relative(this.root, file).split(path.sep).join("/");
  }

  private async record(files: string[], message: string): Promise<CommitResult> {
    if (!this.autoCommit) return { committed: false };
    return this.git.commit(files.map((f) => this.rel(f) || "."), message);
  }

  // ---------- 読み取り ----------

  async readAll(): Promise<Artifact[]> {
    if (!(await this.isInitialized())) return [];
    const result: Artifact[] = [];
    for (const kind of KINDS) {
      const d = path.join(this.dir, KIND_INFO[kind].dir);
      let names: string[] = [];
      try {
        names = await fs.readdir(d);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith(".md")) continue;
        const id = name.slice(0, -3);
        try {
          const a = parse(await fs.readFile(path.join(d, name), "utf8"), id);
          if (a.kind === kind) result.push(a);
        } catch {
          // 壊れたファイルは一覧から外す（手で直せるようにファイルは残す）
        }
      }
    }
    return result.sort(compareId);
  }

  async list(filter: ListFilter = {}): Promise<ArtifactSummary[]> {
    const q = filter.query?.trim().toLowerCase();
    return (await this.readAll())
      .filter((a) => !filter.kind || a.kind === filter.kind)
      .filter((a) => !filter.status || a.status === filter.status)
      .filter((a) => !filter.tag || a.tags.includes(filter.tag))
      .filter(
        (a) =>
          !q ||
          a.id.toLowerCase() === q ||
          a.title.toLowerCase().includes(q) ||
          a.body.toLowerCase().includes(q) ||
          a.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .map(summarize);
  }

  async get(id: string): Promise<Artifact> {
    idSchema.parse(id);
    const file = this.fileFor(id);
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch {
      throw new EniError(`${id} が見つかりません`, "not_found");
    }
    return parse(text, id);
  }

  async has(id: string): Promise<boolean> {
    try {
      return await exists(this.fileFor(id));
    } catch {
      return false;
    }
  }

  // ---------- 書き込み ----------

  async create(input: CreateInput): Promise<WriteResult<Artifact>> {
    await this.ensureInitialized();
    const data = createInputSchema.parse(input);
    const info = KIND_INFO[data.kind];
    const status = data.status ?? info.statuses[0];
    assertStatus(data.kind, status);
    const links = unique(data.links ?? []);
    await this.assertLinks(links);
    assertDateOrder(data.start, data.due);
    const stamp = this.now().toISOString();

    // 別プロセス（UI と MCP）が同時に作っても ID が重ならないよう排他作成する
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = await this.nextId(data.kind, attempt);
      const artifact: Artifact = {
        id,
        kind: data.kind,
        title: data.title,
        status,
        priority: data.priority,
        start: data.start,
        due: data.due,
        tags: unique(data.tags ?? []),
        links,
        created: stamp,
        updated: stamp,
        body: data.body ?? "",
      };
      const file = this.fileFor(id);
      try {
        await fs.writeFile(file, serialize(artifact), { flag: "wx" });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw e;
      }
      const git = await this.record([file], `eni: create ${id} ${artifact.title}`);
      return { value: artifact, git };
    }
    throw new EniError("ID の採番に失敗しました", "conflict");
  }

  async update(id: string, patch: UpdateInput): Promise<WriteResult<Artifact>> {
    await this.ensureInitialized();
    const data = updateInputSchema.parse(patch);
    const current = await this.get(id);
    if (data.baseUpdated !== undefined && data.baseUpdated !== current.updated) {
      throw new EniError(
        `${id} は編集を始めたあとに更新されています（${current.updated}）。最新の内容を読み込んでから保存し直してください`,
        "conflict",
      );
    }
    const next: Artifact = { ...current };
    if (data.title !== undefined) next.title = data.title;
    if (data.body !== undefined) next.body = data.body;
    if (data.status !== undefined) {
      assertStatus(current.kind, data.status);
      next.status = data.status;
    }
    if (data.priority !== undefined) next.priority = (data.priority ?? undefined) as Priority | undefined;
    if (data.tags !== undefined) next.tags = unique(data.tags);
    if (data.issue !== undefined) next.issue = data.issue || undefined;
    if (data.start !== undefined) next.start = data.start ?? undefined;
    if (data.due !== undefined) next.due = data.due ?? undefined;
    assertDateOrder(next.start, next.due);
    let links = data.links !== undefined ? [...data.links] : [...current.links];
    if (data.addLinks) links.push(...data.addLinks);
    if (data.removeLinks) links = links.filter((l) => !data.removeLinks!.includes(l));
    links = unique(links);
    if (links.includes(id)) throw new EniError("自分自身にはリンクできません");
    const added = links.filter((l) => !current.links.includes(l));
    await this.assertLinks(added);
    next.links = links;

    if (JSON.stringify({ ...next, updated: "" }) === JSON.stringify({ ...current, updated: "" })) {
      return { value: current, git: { committed: false } };
    }
    next.updated = laterThan(this.now(), current.updated);
    const file = this.fileFor(id);
    await fs.writeFile(file, serialize(next));
    const what = data.status !== undefined && data.status !== current.status ? ` → ${next.status}` : "";
    const git = await this.record([file], `eni: update ${id}${what} ${next.title}`);
    return { value: next, git };
  }

  /** 削除する。この成果物へのリンクも他の成果物から外す */
  async remove(id: string): Promise<WriteResult<{ id: string; unlinked: string[] }>> {
    await this.ensureInitialized();
    const target = await this.get(id);
    const file = this.fileFor(id);
    await fs.unlink(file);
    const touched = [file];
    if (target.kind === "note") {
      const drawing = this.drawingFileFor(id);
      if (await exists(drawing)) {
        await fs.unlink(drawing);
        touched.push(drawing);
      }
    }
    const unlinked: string[] = [];
    for (const a of await this.readAll()) {
      if (!a.links.includes(id)) continue;
      a.links = a.links.filter((l) => l !== id);
      a.updated = laterThan(this.now(), a.updated);
      const f = this.fileFor(a.id);
      await fs.writeFile(f, serialize(a));
      touched.push(f);
      unlinked.push(a.id);
    }
    const git = await this.record(touched, `eni: delete ${id} ${target.title}`);
    return { value: { id, unlinked }, git };
  }

  private async nextId(kind: Kind, offset: number): Promise<string> {
    const info = KIND_INFO[kind];
    let max = 0;
    try {
      for (const name of await fs.readdir(path.join(this.dir, info.dir))) {
        const m = new RegExp(`^${info.prefix}-(\\d+)\\.md$`).exec(name);
        if (m) max = Math.max(max, Number(m[1]));
      }
    } catch {
      await fs.mkdir(path.join(this.dir, info.dir), { recursive: true });
    }
    return `${info.prefix}-${String(max + 1 + offset).padStart(3, "0")}`;
  }

  private async assertLinks(links: string[]): Promise<void> {
    for (const l of links) {
      idSchema.parse(l);
      if (!(await this.has(l))) throw new EniError(`リンク先 ${l} が見つかりません`, "not_found");
    }
  }

  // ---------- ノートの手描き ----------

  private drawingFileFor(id: string): string {
    if (kindFromId(id) !== "note") throw new EniError(`${id} はノートではありません`);
    return path.join(this.dir, KIND_INFO.note.dir, `${id}.excalidraw`);
  }

  /** ノートの手描き（Excalidraw 形式）。まだ描いていなければ null */
  async getDrawing(id: string): Promise<Drawing | null> {
    idSchema.parse(id);
    const file = this.drawingFileFor(id);
    if (!(await this.has(id))) throw new EniError(`${id} が見つかりません`, "not_found");
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch {
      return null;
    }
    try {
      return normalizeDrawing(JSON.parse(text));
    } catch {
      throw new EniError(`${id} の手描きファイルが壊れています（${this.rel(file)}）`);
    }
  }

  /** ノートの手描きを保存する。中身が変わらなければ何もしない */
  async saveDrawing(id: string, input: unknown): Promise<WriteResult<{ id: string; updated: string }>> {
    await this.ensureInitialized();
    const note = await this.get(id);
    const file = this.drawingFileFor(id);
    const drawing = normalizeDrawing(input);
    const text = `${JSON.stringify(drawing, null, 2)}\n`;
    const current = await fs.readFile(file, "utf8").catch(() => null);
    if (current === text) return { value: { id, updated: note.updated }, git: { committed: false } };
    await fs.writeFile(file, text);
    note.updated = laterThan(this.now(), note.updated);
    const noteFile = this.fileFor(id);
    await fs.writeFile(noteFile, serialize(note));
    const git = await this.record([file, noteFile], `eni: draw ${id} ${note.title}`);
    return { value: { id, updated: note.updated }, git };
  }

  /** ノートの本文と、手描きの中の文字（AI が読む用） */
  async readNote(id: string): Promise<Artifact & { drawing: { texts: string[]; elements: number } | null }> {
    const note = await this.get(id);
    if (note.kind !== "note") throw new EniError(`${id} はノートではありません`);
    const drawing = await this.getDrawing(id);
    return {
      ...note,
      drawing: drawing ? { texts: drawingText(drawing), elements: drawing.elements.filter((e) => !e.isDeleted).length } : null,
    };
  }

  // ---------- つながり ----------

  /** リンクをたどって、根拠（upstream）と影響範囲（downstream）を返す */
  async trace(id: string, maxDepth = 5): Promise<TraceResult> {
    const all = await this.readAll();
    const byId = new Map(all.map((a) => [a.id, a]));
    const root = byId.get(id);
    if (!root) throw new EniError(`${id} が見つかりません`, "not_found");
    const reverse = new Map<string, string[]>();
    for (const a of all) for (const l of a.links) reverse.set(l, [...(reverse.get(l) ?? []), a.id]);

    const missing = new Set<string>();
    const walk = (next: (a: Artifact) => string[]): TraceNode[] => {
      const seen = new Set([id]);
      const out: TraceNode[] = [];
      let frontier = [root];
      for (let depth = 1; depth <= maxDepth && frontier.length; depth++) {
        const nextFrontier: Artifact[] = [];
        for (const a of frontier) {
          for (const nid of next(a)) {
            if (seen.has(nid)) continue;
            seen.add(nid);
            const n = byId.get(nid);
            if (!n) {
              missing.add(nid);
              continue;
            }
            out.push({ ...summarize(n), depth });
            nextFrontier.push(n);
          }
        }
        frontier = nextFrontier;
      }
      return out;
    };
    const upstream = walk((a) => a.links);
    const downstream = walk((a) => reverse.get(a.id) ?? []);
    return { root: summarize(root), upstream, downstream, missing: [...missing] };
  }

  /** 次に取り組むタスク。Doing を優先し、なければ優先度の高い Todo */
  async nextTask(): Promise<NextTask | null> {
    const all = await this.readAll();
    const tasks = all.filter((a) => a.kind === "task");
    const doing = tasks.filter((t) => t.status === "doing").sort((a, b) => b.updated.localeCompare(a.updated));
    // 優先度が同じなら、期限の近いものから
    const todo = tasks
      .filter((t) => t.status === "todo")
      .sort(
        (a, b) =>
          (PRIORITY_ORDER[a.priority ?? ""] ?? 3) - (PRIORITY_ORDER[b.priority ?? ""] ?? 3) ||
          (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
          compareId(a, b),
      );
    const task = doing[0] ?? todo[0];
    if (!task) return null;
    const reason = doing[0]
      ? "作業中（Doing）のタスクがあります"
      : `未着手のタスクのうち優先度が最も高いものです${task.priority ? `（${task.priority}）` : ""}${task.due ? `。期限は ${task.due} です` : ""}`;
    return this.buildTaskContext(task, all, reason);
  }

  /** 指定したタスクと、その背景（要件・設計・アイデア）と関連テスト */
  async taskContext(id: string): Promise<NextTask> {
    const all = await this.readAll();
    const task = all.find((a) => a.id === id);
    if (!task) throw new EniError(`${id} が見つかりません`, "not_found");
    if (task.kind !== "task") throw new EniError(`${id} はタスクではありません`, "invalid");
    return this.buildTaskContext(task, all, "指定されたタスクです");
  }

  private async buildTaskContext(task: Artifact, all: Artifact[], reason: string): Promise<NextTask> {
    const trace = await this.trace(task.id);
    const byId = new Map(all.map((a) => [a.id, a]));
    const context = trace.upstream.map((n) => byId.get(n.id)!).filter((a) => a.kind !== "task");
    const reqIds = new Set(context.filter((a) => a.kind === "requirement").map((a) => a.id));
    const tests = all
      .filter((a) => a.kind === "test" && (a.links.includes(task.id) || a.links.some((l) => reqIds.has(l))))
      .map(summarize);
    return { task, context, tests, reason };
  }

  async overview(): Promise<Overview> {
    const all = await this.readAll();
    const counts = Object.fromEntries(
      KINDS.map((k) => [k, Object.fromEntries(KIND_INFO[k].statuses.map((s) => [s, 0]))]),
    ) as Record<Kind, Record<string, number>>;
    for (const a of all) counts[a.kind][a.status] = (counts[a.kind][a.status] ?? 0) + 1;
    const recent = [...all].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 8).map(summarize);
    const next = await this.nextTask();
    const today = this.today();
    const doing = all
      .filter((a) => a.kind === "task" && a.status === "doing")
      .sort(compareId)
      .map(summarize);
    const testsToCheck = all
      .filter((a) => a.kind === "test" && (a.status === "todo" || a.status === "fail"))
      .sort((a, b) => (a.status === b.status ? compareId(a, b) : a.status === "fail" ? -1 : 1))
      .map(summarize);
    const milestones = all
      .filter((a) => a.kind === "milestone" && !isClosed(a))
      .map((m) => this.milestoneProgress(m, all, today))
      .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || compareId(a, b));
    return {
      name: this.config.name,
      root: this.root,
      counts,
      recent,
      nextTask: next ? { id: next.task.id, title: next.task.title, status: next.task.status } : null,
      deadlines: this.deadlinesOf(all),
      doing,
      testsToCheck,
      milestones,
    };
  }

  // ---------- スケジュール ----------

  /** 今日（ローカル時刻） */
  today(): string {
    return localDay(this.now());
  }

  /** 期限とマイルストーンの一覧。from / to を指定すると、その期間にかかるものだけを返す */
  async schedule(filter: ScheduleFilter = {}): Promise<Schedule> {
    if (filter.from) dateSchema.parse(filter.from);
    if (filter.to) dateSchema.parse(filter.to);
    const all = await this.readAll();
    const today = this.today();
    const inRange = (a: Artifact) => {
      const first = a.start ?? a.due;
      const last = a.due ?? a.start;
      if (!first || !last) return false;
      return (!filter.to || first <= filter.to) && (!filter.from || last >= filter.from);
    };
    const items = all
      .filter((a) => a.kind !== "milestone" && inRange(a))
      .map((a) => this.scheduleItem(a, today))
      .sort((a, b) => (a.start ?? a.due!).localeCompare(b.start ?? b.due!) || compareId(a, b));
    // 期間内の予定がリンクしているマイルストーンは、予定日が期間外でも返す（まとまりとして見せるため）
    const linked = new Set(items.flatMap((a) => a.links));
    const milestones = all
      .filter(
        (a) => a.kind === "milestone" && (inRange(a) || linked.has(a.id) || (!a.due && !filter.from && !filter.to)),
      )
      .map((m) => this.milestoneProgress(m, all, today))
      .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || compareId(a, b));
    const unscheduled = all
      .filter((a) => a.kind === "task" && !a.start && !a.due && !isClosed(a))
      .map(summarize);
    return { ...this.deadlinesOf(all), items, milestones, unscheduled };
  }

  private deadlinesOf(all: Artifact[]): Deadlines {
    const today = this.today();
    const open = all.filter((a) => a.due && !isClosed(a)).map((a) => this.scheduleItem(a, today));
    const byDue = (a: ScheduleItem, b: ScheduleItem) => a.due!.localeCompare(b.due!) || compareId(a, b);
    return {
      today,
      overdue: open.filter((a) => a.overdue).sort(byDue),
      soon: open.filter((a) => a.daysLeft! >= 0 && a.daysLeft! <= DUE_SOON_DAYS).sort(byDue),
    };
  }

  /** マイルストーンと、そこにリンクしたタスクの完了数 */
  private milestoneProgress(m: Artifact, all: Artifact[], today: string): MilestoneProgress {
    const tasks = all.filter((a) => a.kind === "task" && a.links.includes(m.id));
    return {
      ...this.scheduleItem(m, today),
      tasks: { total: tasks.length, done: tasks.filter((t) => t.status === "done").length },
    };
  }

  private scheduleItem(a: Artifact, today: string): ScheduleItem {
    const closed = isClosed(a);
    const daysLeft = a.due ? daysBetween(today, a.due) : undefined;
    const milestone = a.links.find((l) => l.startsWith(`${KIND_INFO.milestone.prefix}-`));
    return {
      ...summarize(a),
      closed,
      overdue: !closed && daysLeft !== undefined && daysLeft < 0,
      ...(daysLeft !== undefined ? { daysLeft } : {}),
      ...(milestone ? { milestone } : {}),
    };
  }

  // ---------- 工程をまたぐ操作 ----------

  /** アイデアから要件のたたき台を作り、アイデアを「採用」にする */
  async requirementFromIdea(ideaId: string): Promise<WriteResult<Artifact>> {
    const idea = await this.get(ideaId);
    if (idea.kind !== "idea") throw new EniError(`${ideaId} はアイデアではありません`);
    const created = await this.create({
      kind: "requirement",
      title: idea.title,
      body: requirementTemplate(idea),
      links: [idea.id],
      tags: idea.tags,
    });
    if (idea.status === "memo" || idea.status === "considering") {
      await this.update(idea.id, { status: "adopted" });
    }
    return created;
  }

  /** 要件の「受け入れ条件」からテスト項目を作る。既にある項目は作らない */
  async testsFromRequirement(reqId: string): Promise<WriteResult<Artifact[]>> {
    const req = await this.get(reqId);
    if (req.kind !== "requirement") throw new EniError(`${reqId} は要件ではありません`);
    const criteria = extractAcceptanceCriteria(req.body);
    if (!criteria.length) {
      throw new EniError("本文に「## 受け入れ条件」の箇条書きがありません。条件を書いてから実行してください");
    }
    const existing = new Set(
      (await this.readAll()).filter((a) => a.kind === "test" && a.links.includes(reqId)).map((a) => a.title),
    );
    const created: Artifact[] = [];
    let git: CommitResult = { committed: false };
    for (const c of criteria) {
      if (existing.has(c)) continue;
      const r = await this.create({
        kind: "test",
        title: c,
        links: [reqId],
        body: `## 確認手順\n\n1. \n\n## 期待結果\n\n${c}`,
      });
      created.push(r.value);
      git = r.git;
    }
    return { value: created, git };
  }

  // ---------- 履歴と手戻り ----------

  history(limit = 30): Promise<HistoryEntry[]> {
    return this.git.history(ENI_DIR, limit);
  }

  /** 成果物を過去のコミット時点の内容に戻す（戻したこと自体も新しいコミットになる） */
  async restore(id: string, commit: string): Promise<WriteResult<Artifact>> {
    await this.ensureInitialized();
    const file = this.fileFor(id);
    const text = await this.git.show(commit, this.rel(file));
    if (text === null) throw new EniError(`${commit} の時点に ${id} はありません`, "not_found");
    const restored = parse(text, id);
    const current = await this.get(id).catch(() => undefined);
    restored.updated = laterThan(this.now(), current?.updated ?? restored.updated);
    await fs.writeFile(file, serialize(restored));
    const touched = [file];
    if (restored.kind === "note") {
      // 手描きもその時点に戻す。その時点に絵がなければ今の絵はそのまま残す
      const drawingFile = this.drawingFileFor(id);
      const drawing = await this.git.show(commit, this.rel(drawingFile));
      if (drawing !== null) {
        await fs.writeFile(drawingFile, drawing);
        touched.push(drawingFile);
      }
    }
    const git = await this.record(touched, `eni: restore ${id} to ${commit}`);
    return { value: restored, git };
  }

  async saveConfig(patch: Partial<EniConfig>): Promise<WriteResult<EniConfig>> {
    await this.ensureInitialized();
    this.config = { ...this.config, ...patch };
    const file = path.join(this.dir, "config.yaml");
    await fs.writeFile(file, YAML.stringify(this.config));
    const git = await this.record([file], "eni: update config");
    return { value: this.config, git };
  }
}

// ---------- 補助 ----------

function defaultConfig(root: string): EniConfig {
  return { name: path.basename(path.resolve(root)), autoCommit: true };
}

export function summarize(a: Artifact): ArtifactSummary {
  const { body: _body, ...rest } = a;
  return rest;
}

function isClosed(a: { kind: Kind; status: string }): boolean {
  return KIND_INFO[a.kind].closed.includes(a.status);
}

function assertDateOrder(start?: string, due?: string): void {
  if (start && due && start > due) throw new EniError(`開始日（${start}）が期限（${due}）より後になっています`);
}

/** ローカル時刻での日付（YYYY-MM-DD） */
export function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** from から to まで何日か（to が前なら負） */
export function daysBetween(from: string, to: string): number {
  const ms = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

function assertStatus(kind: Kind, status: string): void {
  const allowed = KIND_INFO[kind].statuses;
  if (!allowed.includes(status)) {
    throw new EniError(`${KIND_INFO[kind].label}の状態は ${allowed.join(" / ")} のいずれかです（指定: ${status}）`);
  }
}

function compareId(a: { id: string }, b: { id: string }): number {
  const ka = KINDS.indexOf(kindFromId(a.id));
  const kb = KINDS.indexOf(kindFromId(b.id));
  if (ka !== kb) return ka - kb;
  return Number(a.id.split("-")[1]) - Number(b.id.split("-")[1]);
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function requirementTemplate(idea: Artifact): string {
  const purpose = idea.body.trim() || "（このアイデアで解決したいこと）";
  return [
    `## 目的`,
    ``,
    purpose,
    ``,
    `## 対象ユーザー`,
    ``,
    `- `,
    ``,
    `## ユーザーストーリー`,
    ``,
    `- 私は〇〇として、〇〇したい。それは〇〇のためだ。`,
    ``,
    `## 受け入れ条件`,
    ``,
    `- `,
    ``,
    `## やらないこと`,
    ``,
    `- `,
  ].join("\n");
}

/** 本文の「受け入れ条件」見出し以下の箇条書きを取り出す */
export function extractAcceptanceCriteria(body: string): string[] {
  const lines = body.split("\n");
  const out: string[] = [];
  let inSection = false;
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line.trim());
    if (heading) {
      inSection = /受け入れ条件|acceptance/i.test(heading[1]);
      continue;
    }
    if (!inSection) continue;
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (item && item[1].trim()) out.push(item[1].trim());
  }
  return out;
}

const ENI_README = `# .eni/

このフォルダは [エニ](https://github.com/kanaami314/eni) が管理する開発の成果物です。
1件1ファイルの Markdown で、先頭の YAML（front matter）に状態とリンクを持ちます。

| フォルダ | 中身 | ID |
| --- | --- | --- |
| ideas/ | アイデア | IDEA-001 |
| requirements/ | 要件 | REQ-001 |
| design/ | 設計（Mermaid 図） | ARCH-001 |
| tasks/ | タスク | TASK-001 |
| tests/ | テスト項目 | TEST-001 |
| improvements/ | 改善メモ | IMP-001 |
| milestones/ | マイルストーン（節目の日付） | MS-001 |
| notes/ | ノート（本文 + 手描きの .excalidraw） | NOTE-001 |

手で編集しても構いません。\`links\` に書いた ID でつながりをたどれます。
\`start\`（開始日）と \`due\`（期限）を 2026-01-31 の形で書くと、スケジュールに並びます。
`;

/**
 * 保存時刻を返す。同じミリ秒に続けて保存しても前の updated と同じにならないようにする
 * （updated を楽観ロックの版として使うため）
 */
function laterThan(now: Date, previous: string): string {
  const prev = Date.parse(previous);
  return new Date(Number.isNaN(prev) ? now.getTime() : Math.max(now.getTime(), prev + 1)).toISOString();
}
