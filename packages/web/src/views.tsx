import { useMemo, useState } from "react";
import { api, kindOf, type Overview, type Summary } from "./api";
import { useApp, useData } from "./context";
import { formatDate } from "./Drawer";
import { Markdown } from "./Markdown";
import { openNote } from "./notes";
import { DeadlineNotice, DueChip } from "./schedule";
import { ArtifactRow, Empty, IdTag, PriorityMark, QuickAdd, StatusSelect, useUpdater, ViewHead } from "./ui";

// ---------- 全体 ----------

export function Dashboard({ overview }: { overview?: Overview }) {
  const app = useApp();
  const next = useData(() => api.nextTask(), []);
  const n = next.data;
  return (
    <div className="view dashboard">
      <DeadlineNotice deadlines={overview?.deadlines} compact />
      <section className="next-task" aria-labelledby="next-h">
        <h1 id="next-h">次にやること</h1>
        {n ? (
          <div className={`next-card stage-task`}>
            <p className="quiet">{n.reason}</p>
            <button type="button" className="next-title link-button" onClick={() => app.open(n.task.id)}>
              <IdTag id={n.task.id} /> {n.task.title}
            </button>
            <PriorityMark priority={n.task.priority} />
            {n.context.length > 0 && (
              <div className="next-context">
                <h2>背景</h2>
                <ul>
                  {n.context.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="link-button" onClick={() => app.open(c.id)}>
                        <IdTag id={c.id} /> {c.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {n.tests.length > 0 && (
              <div className="next-context">
                <h2>確かめること</h2>
                <ul>
                  {n.tests.map((t) => (
                    <li key={t.id}>
                      <button type="button" className="link-button" onClick={() => app.open(t.id)}>
                        <IdTag id={t.id} /> {t.title}
                      </button>{" "}
                      <span className="quiet">{app.statusLabel("test", t.status)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="hint">
              AI に任せるときは、Claude Code などで「エニの次のタスクをやって」と頼むと、MCP の eni_next_task でこの内容を読みます。
            </p>
          </div>
        ) : (
          <Empty>
            取り組めるタスクはありません。<a href="#/requirement">要件</a>を決めて、<a href="#/task">タスク</a>
            に分けましょう。
          </Empty>
        )}
      </section>

      <section aria-labelledby="capture-h" className="capture">
        <h2 id="capture-h">思いついたことを書き留める</h2>
        <QuickAdd kind="idea" placeholder="アイデアを1行で" buttonLabel="アイデアに追加" />
      </section>

      <section aria-labelledby="recent-h">
        <h2 id="recent-h">最近の更新</h2>
        {overview?.recent.length ? (
          <ul className="rows">
            {overview.recent.map((a) => (
              <ArtifactRow key={a.id} a={a}>
                <span className="quiet">
                  {app.statusLabel(a.kind, a.status)}・{formatDate(a.updated)}
                </span>
              </ArtifactRow>
            ))}
          </ul>
        ) : (
          <Empty>まだ何もありません。上の欄からアイデアを1つ書いてみましょう。</Empty>
        )}
      </section>
    </div>
  );
}

// ---------- アイデア ----------

export function IdeasView() {
  const app = useApp();
  const update = useUpdater();
  const [filter, setFilter] = useState<string>("active");
  const { data } = useData(() => api.list({ kind: "idea" }), []);
  const items = (data ?? []).filter((a) =>
    filter === "active" ? a.status === "memo" || a.status === "considering" : filter === "all" || a.status === filter,
  );
  const info = app.meta.kinds.idea;
  return (
    <div className="view">
      <ViewHead title="アイデア" lead="思いつきを1行で溜めて、育てるものを選びます。採用したら要件にします。" />
      <QuickAdd kind="idea" placeholder="アイデアを1行で" />
      <Filters
        value={filter}
        onChange={setFilter}
        options={[["active", "検討前・検討中"], ...info.statuses.map((s) => [s, info.statusLabels[s]] as [string, string]), ["all", "すべて"]]}
      />
      {items.length ? (
        <ul className="rows">
          {items.map((a) => (
            <ArtifactRow key={a.id} a={a}>
              <StatusSelect
                kind="idea"
                value={a.status}
                label={`${a.id} の状態`}
                onChange={(s) => update(a.id, { status: s }, `${a.id} を「${info.statusLabels[s]}」にしました`)}
              />
              <button
                type="button"
                title="このアイデアにつながるノートを作り、書いたり描いたりして膨らませます"
                onClick={async () => {
                  try {
                    const r = await api.create({ kind: "note", title: a.title, links: [a.id] });
                    app.saved(`${r.value.id} を作りました`, r.git);
                    openNote(r.value.id);
                  } catch (e) {
                    app.notify((e as Error).message, "error");
                  }
                }}
              >
                ノートで考える
              </button>
              {a.status !== "rejected" && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await api.requirementFromIdea(a.id);
                      app.saved(`${r.value.id} を作りました`, r.git);
                      app.open(r.value.id);
                    } catch (e) {
                      app.notify((e as Error).message, "error");
                    }
                  }}
                >
                  要件にする
                </button>
              )}
            </ArtifactRow>
          ))}
        </ul>
      ) : (
        <Empty>ここに当てはまるアイデアはありません。</Empty>
      )}
    </div>
  );
}

// ---------- 要件 ----------

export function RequirementsView() {
  const app = useApp();
  const { data } = useData(() => api.list(), []);
  const reqs = (data ?? []).filter((a) => a.kind === "requirement");
  const byLink = useMemo(() => {
    const m = new Map<string, Summary[]>();
    for (const a of data ?? []) for (const l of a.links) m.set(l, [...(m.get(l) ?? []), a]);
    return m;
  }, [data]);
  return (
    <div className="view">
      <ViewHead
        title="要件"
        lead="何を作るかを、ユーザーストーリーと受け入れ条件で決めます。受け入れ条件はそのままテスト項目になります。"
      />
      <QuickAdd kind="requirement" placeholder="要件のタイトル（例: アイデアを1行で登録できる）" />
      {reqs.length ? (
        <ul className="rows">
          {reqs.map((r) => {
            const linked = byLink.get(r.id) ?? [];
            const tasks = linked.filter((a) => a.kind === "task");
            const tests = linked.filter((a) => a.kind === "test");
            const done = tasks.filter((t) => t.status === "done").length;
            const pass = tests.filter((t) => t.status === "pass").length;
            return (
              <ArtifactRow key={r.id} a={r}>
                <span className="quiet">{app.statusLabel("requirement", r.status)}</span>
                <span className="meter" title="完了したタスク">
                  タスク {done}/{tasks.length}
                </span>
                <span className="meter" title="OK になったテスト">
                  テスト {pass}/{tests.length}
                </span>
              </ArtifactRow>
            );
          })}
        </ul>
      ) : (
        <Empty>
          要件はまだありません。<a href="#/idea">アイデア</a>の「要件にする」から作ると、テンプレートが入った状態で始められます。
        </Empty>
      )}
    </div>
  );
}

// ---------- 設計 ----------

const DESIGN_TEMPLATE = `## 構成

\`\`\`mermaid
flowchart LR
  user[利用者] --> ui[画面]
  ui --> api[API]
  api --> db[(データ)]
\`\`\`

## 決めたこと

- `;

export function DesignView() {
  const app = useApp();
  const { data } = useData(() => api.list({ kind: "design" }), []);
  const items = data ?? [];
  const [selected, setSelected] = useState<string>();
  const current = selected ?? items.find((d) => d.status === "current")?.id ?? items[0]?.id;
  const doc = useData(() => (current ? api.get(current) : Promise.resolve(undefined)), [current]);
  return (
    <div className="view">
      <ViewHead title="設計" lead="構成図を Mermaid で書いて、全体を見渡します。図は要件とリンクしておくと、変更の影響をたどれます。">
        <button
          type="button"
          className="primary"
          onClick={async () => {
            const title = window.prompt("設計図のタイトル", "全体構成");
            if (!title) return;
            try {
              const r = await api.create({ kind: "design", title, body: DESIGN_TEMPLATE });
              app.saved(`${r.value.id} を作りました`, r.git);
              setSelected(r.value.id);
              app.open(r.value.id);
            } catch (e) {
              app.notify((e as Error).message, "error");
            }
          }}
        >
          設計図を追加
        </button>
      </ViewHead>
      {items.length ? (
        <div className="design-layout">
          <ul className="design-list">
            {items.map((d) => (
              <li key={d.id}>
                <button type="button" aria-current={d.id === current || undefined} onClick={() => setSelected(d.id)}>
                  <IdTag id={d.id} />
                  <span>{d.title}</span>
                  <span className="quiet">{app.statusLabel("design", d.status)}</span>
                </button>
              </li>
            ))}
          </ul>
          <article className="design-canvas">
            {doc.data && (
              <>
                <div className="canvas-head">
                  <h2>{doc.data.title}</h2>
                  <button type="button" onClick={() => app.open(doc.data!.id)}>
                    編集
                  </button>
                </div>
                <Markdown source={doc.data.body} />
              </>
            )}
          </article>
        </div>
      ) : (
        <Empty>設計図はまだありません。「設計図を追加」で、図のひな形から始められます。</Empty>
      )}
    </div>
  );
}

// ---------- タスク ----------

export function TasksView() {
  const app = useApp();
  const update = useUpdater();
  const { data } = useData(() => api.list(), []);
  const tasks = (data ?? []).filter((a) => a.kind === "task");
  const reqs = (data ?? []).filter((a) => a.kind === "requirement");
  const [req, setReq] = useState("");
  const [over, setOver] = useState<string>();
  const info = app.meta.kinds.task;
  const visible = req ? tasks.filter((t) => t.links.includes(req)) : tasks;
  return (
    <div className="view">
      <ViewHead title="タスク" lead="要件を30分〜半日で終わる大きさに分けて進めます。カードはドラッグか状態の選択で動かせます。" />
      <div className="toolbar">
        <label>
          要件で絞り込む
          <select value={req} onChange={(e) => setReq(e.target.value)}>
            <option value="">すべての要件</option>
            {reqs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} {r.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <QuickAdd
        kind="task"
        placeholder={req ? `${req} のタスクを追加` : "タスクを追加"}
        links={req ? [req] : undefined}
      />
      <div className="board">
        {info.statuses.map((s) => {
          const cards = visible.filter((t) => t.status === s);
          return (
            <section
              key={s}
              className="column"
              data-over={over === s || undefined}
              aria-label={info.statusLabels[s]}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(s);
              }}
              onDragLeave={() => setOver(undefined)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(undefined);
                const id = e.dataTransfer.getData("text/plain");
                const t = tasks.find((x) => x.id === id);
                if (t && t.status !== s) update(id, { status: s }, `${id} を ${info.statusLabels[s]} にしました`);
              }}
            >
              <h2>
                {info.statusLabels[s]} <span className="quiet">{cards.length}</span>
              </h2>
              <ul>
                {cards.map((t) => (
                  <li
                    key={t.id}
                    className="card stage-task"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                  >
                    <button type="button" className="card-main" onClick={() => app.open(t.id)}>
                      <span className="card-top">
                        <IdTag id={t.id} />
                        <PriorityMark priority={t.priority} />
                        <DueChip a={t} />
                      </span>
                      <span className="card-title">{t.title}</span>
                      {t.links.length > 0 && <span className="quiet card-links">→ {t.links.join(", ")}</span>}
                    </button>
                    <StatusSelect
                      kind="task"
                      value={t.status}
                      label={`${t.id} の状態`}
                      onChange={(v) => update(t.id, { status: v }, `${t.id} を ${info.statusLabels[v]} にしました`)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---------- テスト ----------

export function TestsView() {
  const app = useApp();
  const update = useUpdater();
  const { data } = useData(() => api.list(), []);
  const all = data ?? [];
  const tests = all.filter((a) => a.kind === "test");
  const reqs = all.filter((a) => a.kind === "requirement");
  const groups = [
    ...reqs.map((r) => ({ head: r as Summary | undefined, items: tests.filter((t) => t.links.includes(r.id)) })),
    { head: undefined, items: tests.filter((t) => !t.links.some((l) => kindOf(l) === "requirement")) },
  ];
  const pass = tests.filter((t) => t.status === "pass").length;
  const fail = tests.filter((t) => t.status === "fail").length;
  const info = app.meta.kinds.test;
  return (
    <div className="view">
      <ViewHead
        title="テスト"
        lead={`要件の受け入れ条件から洗い出したテスト項目です。${tests.length} 件中 OK ${pass}・NG ${fail}。`}
      />
      {groups.map(({ head, items }) =>
        head || items.length ? (
          <section key={head?.id ?? "none"} className="test-group">
            <div className="test-group-head">
              {head ? (
                <button type="button" className="link-button" onClick={() => app.open(head.id)}>
                  <IdTag id={head.id} /> {head.title}
                </button>
              ) : (
                <span className="quiet">要件に紐づかないテスト</span>
              )}
              {head && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await api.testsFromRequirement(head.id);
                      app.saved(
                        r.value.length ? `テスト項目を ${r.value.length} 件作りました` : "新しく作るテスト項目はありませんでした",
                        r.git,
                      );
                    } catch (e) {
                      app.notify((e as Error).message, "error");
                    }
                  }}
                >
                  受け入れ条件から洗い出す
                </button>
              )}
            </div>
            {items.length ? (
              <ul className="checklist">
                {items.map((t) => (
                  <li key={t.id} data-status={t.status}>
                    <button type="button" className="link-button check-title" onClick={() => app.open(t.id)}>
                      <IdTag id={t.id} /> {t.title}
                    </button>
                    <div className="segmented" role="group" aria-label={`${t.id} の結果`}>
                      {info.statuses.map((s) => (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={t.status === s}
                          data-value={s}
                          onClick={() => t.status !== s && update(t.id, { status: s }, `${t.id} を ${info.statusLabels[s]} にしました`)}
                        >
                          {info.statusLabels[s]}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="quiet small">まだテスト項目がありません。要件に「## 受け入れ条件」を書いて洗い出してください。</p>
            )}
            {head && <QuickAdd kind="test" placeholder="テスト項目を手で追加" links={[head.id]} />}
          </section>
        ) : null,
      )}
      {!reqs.length && !tests.length && <Empty>先に<a href="#/requirement">要件</a>を作ると、受け入れ条件からテスト項目を洗い出せます。</Empty>}
    </div>
  );
}

// ---------- 改善 ----------

export function ImprovementsView() {
  const app = useApp();
  const update = useUpdater();
  const [filter, setFilter] = useState("open");
  const { data } = useData(() => api.list({ kind: "improvement" }), []);
  const info = app.meta.kinds.improvement;
  const items = (data ?? []).filter((a) => filter === "all" || a.status === filter);
  return (
    <div className="view">
      <ViewHead title="改善" lead="使いながら気づいたことを溜めて、まとめて GitHub issue にします。振り返りの Problem と Try もここへ。" />
      <QuickAdd kind="improvement" placeholder="気づいたこと（例: 一覧の読み込みが遅い）" />
      <Filters
        value={filter}
        onChange={setFilter}
        options={[...info.statuses.map((s) => [s, info.statusLabels[s]] as [string, string]), ["all", "すべて"]]}
      />
      {items.length ? (
        <ul className="rows">
          {items.map((a) => (
            <ArtifactRow key={a.id} a={a}>
              {a.issue ? (
                <a href={a.issue} target="_blank" rel="noreferrer">
                  issue #{a.issue.split("/").pop()}
                </a>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm(`「${a.title}」を GitHub issue にします。リポジトリに公開されます。`)) return;
                    try {
                      const r = await api.issueFromImprovement(a.id);
                      app.saved(`issue を作りました: ${r.url}`, r.git);
                    } catch (e) {
                      app.notify((e as Error).message, "error");
                    }
                  }}
                >
                  issue にする
                </button>
              )}
              <StatusSelect
                kind="improvement"
                value={a.status}
                label={`${a.id} の状態`}
                onChange={(s) => update(a.id, { status: s }, `${a.id} を「${info.statusLabels[s]}」にしました`)}
              />
            </ArtifactRow>
          ))}
        </ul>
      ) : (
        <Empty>ここに当てはまる改善メモはありません。</Empty>
      )}
    </div>
  );
}

// ---------- 履歴 ----------

export function HistoryView() {
  const app = useApp();
  const { data, error } = useData(() => api.history(), []);
  return (
    <div className="view">
      <ViewHead
        title="履歴"
        lead="エニでの変更はすべて Git にコミットされています。成果物ごとに、その時点の内容へ戻せます。"
      />
      {error && <p className="error">{error}</p>}
      {data?.length ? (
        <ol className="history">
          {data.map((h) => {
            const ids = h.files
              .map((f) => /([A-Z]+-\d+)\.md$/.exec(f)?.[1])
              .filter((x): x is string => Boolean(x));
            return (
              <li key={h.hash}>
                <span className="hash">{h.hash}</span>
                <div className="history-body">
                  <span>{h.message}</span>
                  <span className="quiet small">
                    {formatDate(h.date)}・{h.author}
                  </span>
                </div>
                <div className="history-actions">
                  {ids.map((id) => (
                    <span key={id} className="history-id">
                      <button type="button" className="link-button" onClick={() => app.open(id)}>
                        {id}
                      </button>
                      <button
                        type="button"
                        className="small-button"
                        onClick={async () => {
                          if (!window.confirm(`${id} を ${h.hash} の時点の内容に戻します（戻したこともコミットされます）。`))
                            return;
                          try {
                            const r = await api.restore(id, h.hash);
                            app.saved(`${id} を ${h.hash} の時点に戻しました`, r.git);
                          } catch (e) {
                            app.notify((e as Error).message, "error");
                          }
                        }}
                      >
                        この時点に戻す
                      </button>
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <Empty>履歴はまだありません。このフォルダが Git リポジトリでない場合、変更は記録されません。</Empty>
      )}
    </div>
  );
}

function Filters({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <div className="filters" role="group" aria-label="絞り込み">
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}
