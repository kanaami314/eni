import type { EniStore } from "./store.js";
import { type Artifact, type ArtifactSummary, EniError, ID_PATTERN, KIND_INFO } from "./types.js";

/**
 * AI に渡す作業手順（MCP のプロンプト）。
 * 手順だけでなく、その時点の成果物の中身も埋め込んで、AI がすぐ作業に入れるようにする。
 */
export interface PromptDef {
  name: string;
  title: string;
  description: string;
  args: { name: string; description: string; required: boolean }[];
}

export const PROMPTS: PromptDef[] = [
  {
    name: "next_task",
    title: "次のタスクに取り組む",
    description: "次のタスク（または指定したタスク）を、背景の要件・設計を読んだうえで実装し、Done とテスト結果まで記録する",
    args: [{ name: "taskId", description: "取り組むタスクの ID（省略時はエニが選ぶ）", required: false }],
  },
  {
    name: "breakdown",
    title: "要件をタスクとテストに分解する",
    description: "要件を 30分〜半日のタスクに分け、受け入れ条件からテスト項目を作る",
    args: [{ name: "requirementId", description: "分解する要件の ID（例: REQ-001）", required: true }],
  },
  {
    name: "change_impact",
    title: "変更の影響を調べて反映する",
    description: "成果物を変えるときに、リンクをたどって影響を受ける設計・タスク・テストを洗い出し、必要な更新を行う",
    args: [
      { name: "id", description: "変更する成果物の ID（例: REQ-002）", required: true },
      { name: "change", description: "どう変えたいか（省略可）", required: false },
    ],
  },
];

function checkId(id: string | undefined, label: string): string {
  const v = id?.trim();
  if (!v) throw new EniError(`${label}を指定してください`);
  if (!ID_PATTERN.test(v)) throw new EniError(`${label}の形式が正しくありません: ${v}（例: REQ-001）`);
  return v;
}

const statusLabel = (a: { kind: Artifact["kind"]; status: string }) =>
  KIND_INFO[a.kind].statusLabels[a.status] ?? a.status;

function line(a: ArtifactSummary | Artifact): string {
  const pr = a.priority ? `・${a.priority}` : "";
  const due = a.due ? `・期限 ${a.due}` : "";
  return `${a.id} ${a.title}（${KIND_INFO[a.kind].label}・${statusLabel(a)}${pr}${due}）`;
}

function section(a: Artifact): string {
  const body = a.body.trim() || "（本文なし）";
  return `### ${line(a)}\n\n${body}`;
}

function list(items: (ArtifactSummary | Artifact)[], empty: string): string {
  return items.length ? items.map((a) => `- ${line(a)}`).join("\n") : empty;
}

export async function buildPrompt(store: EniStore, name: string, args: Record<string, string | undefined>): Promise<string> {
  switch (name) {
    case "next_task":
      return nextTaskPrompt(store, args.taskId?.trim() || undefined);
    case "breakdown":
      return breakdownPrompt(store, checkId(args.requirementId, "要件の ID "));
    case "change_impact":
      return changeImpactPrompt(store, checkId(args.id, "成果物の ID "), args.change?.trim() || undefined);
    default:
      throw new EniError(`プロンプト ${name} はありません（${PROMPTS.map((p) => p.name).join(", ")}）`, "not_found");
  }
}

async function nextTaskPrompt(store: EniStore, taskId?: string): Promise<string> {
  const { name } = await store.overview();
  const n = taskId ? await store.taskContext(checkId(taskId, "タスクの ID ")) : await store.nextTask();
  if (!n) {
    const reqs = (await store.list({ kind: "requirement" })).filter((r) => r.status !== "done");
    return `エニで管理しているプロジェクト「${name}」には、取り組めるタスク（Todo / Doing）がありません。

## 未完了の要件

${list(reqs, "（ありません）")}

## 手順

1. 上の要件のうち、まだタスクに分けていないものを選ぶ（eni_trace で下流のタスクを確認できる）
2. eni_create_many でタスク（30分〜半日の大きさ）に分け、links に要件の ID を入れる
3. 分けたタスクをユーザーに見せ、どれから始めるか確認する
要件もなければ、eni_list でアイデアを見て、ユーザーと次に作るものを相談してください。`;
  }

  const { task, context, tests, reason } = n;
  const id = task.id;
  const steps = [
    task.status === "doing" ? null : `eni_update で ${id} の状態を doing にする`,
    "背景の要件・設計を読み、受け入れ条件を満たすように実装する。設計と違うやり方を選んだときは、その設計（ARCH）に理由を追記する",
    "プロジェクトのビルドとテストを通す。振る舞いを変えたらテストを足す",
    `eni_update で ${id} を done にし、やったことと残ったことを本文に短く残す`,
    "関連するテスト項目を実際に確かめ、eni_update で pass / fail にする（確かめられないものは todo のままにして理由を伝える）",
    "途中で気づいた改善点や範囲外の作業は、手を広げずに eni_create（kind: improvement、links に関係する ID）で残す",
    "最後に、やったこと・テスト結果・残した改善メモをユーザーに報告する",
  ].filter(Boolean);

  return `エニで管理しているプロジェクト「${name}」のタスクに取り組んでください。

## 対象のタスク

${section(task)}

選んだ理由: ${reason}

## 背景（上流の成果物）

${context.length ? context.map(section).join("\n\n") : "（リンクされた要件・設計はありません。必要ならユーザーに目的を確認してください）"}

## 関連するテスト項目

${list(tests, "（ありません）")}

## 手順

${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
}

async function breakdownPrompt(store: EniStore, reqId: string): Promise<string> {
  const { name } = await store.overview();
  const req = await store.get(reqId);
  if (req.kind !== "requirement") throw new EniError(`${reqId} は要件ではありません`);
  const trace = await store.trace(reqId, 1);
  const fetchAll = (items: ArtifactSummary[]) => Promise.all(items.map((a) => store.get(a.id)));
  const ideas = await fetchAll(trace.upstream.filter((a) => a.kind === "idea"));
  const designs = await fetchAll(trace.downstream.filter((a) => a.kind === "design" && a.status !== "obsolete"));
  const tasks = trace.downstream.filter((a) => a.kind === "task");
  const tests = trace.downstream.filter((a) => a.kind === "test");
  const background = [...ideas, ...designs];

  return `エニで管理しているプロジェクト「${name}」の要件 ${reqId} を、タスクとテスト項目に分解してください。

## 要件

${section(req)}

## 背景（アイデア・設計）

${background.length ? background.map(section).join("\n\n") : "（リンクされたアイデア・設計はありません）"}

## 既にあるタスク

${list(tasks, "（ありません）")}

## 既にあるテスト項目

${list(tests, "（ありません）")}

## 手順

1. 要件の目的と「## 受け入れ条件」を読む。受け入れ条件があいまいだったり欠けていたりしたら、先にユーザーに確認し、eni_update で要件の本文に追記する
2. 設計が必要なのに無ければ、eni_create（kind: design、links: ["${reqId}"]）で Mermaid の図つきの設計を作る
3. 既にあるタスクと重ならないように、1つ 30分〜半日で終わる大きさのタスクを考える。タイトルは「何をすると終わりか」が分かる言い方にする
4. eni_create_many でタスクを作る。links には "${reqId}" と関係する設計の ID を入れ、priority（must / should / could）を付ける
5. eni_tests_from_requirement（requirementId: "${reqId}"）で受け入れ条件からテスト項目を作る
6. 作ったタスクとテスト項目を一覧にしてユーザーに見せ、取り組む順番を提案する`;
}

async function changeImpactPrompt(store: EniStore, id: string, change?: string): Promise<string> {
  const { name } = await store.overview();
  const target = await store.get(id);
  const trace = await store.trace(id);
  const downstream = await Promise.all(trace.downstream.map((a) => store.get(a.id)));
  const byDepth = (depth: number) => downstream.filter((_, i) => trace.downstream[i].depth === depth);
  const maxDepth = Math.max(0, ...trace.downstream.map((a) => a.depth));
  const impact = downstream.length
    ? Array.from({ length: maxDepth }, (_, i) => {
        const items = byDepth(i + 1);
        return `### ${i === 0 ? "直接リンクしているもの" : `${i + 1} 段先`}\n\n${list(items, "（なし）")}`;
      }).join("\n\n")
    : "（この成果物にリンクしている成果物はありません）";

  return `エニで管理しているプロジェクト「${name}」の ${id} を変更します。影響を洗い出してから反映してください。

## 変更内容

${change ?? "（指定なし。まずユーザーにどう変えたいかを確認してください）"}

## 変更する成果物

${section(target)}

## 根拠（上流）

${list(trace.upstream, "（なし）")}

## 影響を受けうるもの（下流）

${impact}${trace.missing.length ? `\n\n存在しないリンク先: ${trace.missing.join(", ")}（eni_update の removeLinks で外す）` : ""}

## 手順

1. 変更内容が根拠（上流）の目的と食い違わないか確認する。食い違うなら先にユーザーに相談する
2. 下流の成果物を eni_get で読み、変更の影響を受けるものを選び出す。影響の一覧と対応案をユーザーに見せる
3. eni_update で ${id} を変更する
4. 影響を受ける成果物を更新する
   - 設計: 本文と図を直す。使わなくなったものは obsolete にする
   - Todo / Doing のタスク: 本文を直す。不要になったら eni_delete か本文に理由を書いて done にする
   - Done のタスク: やり直しが必要なら、新しいタスクを eni_create で作って ${id} にリンクする（完了の記録は書き換えない）
   - テスト項目: 期待結果を直し、確認し直す必要があれば状態を todo に戻す
5. 何を変えたかを一覧にして報告する。すべて Git に記録されているので、eni_history / eni_restore で戻せることも伝える`;
}
