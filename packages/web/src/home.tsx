import type { ReactNode } from "react";
import { api, STAGES, type Overview, type Stage, type Summary } from "./api";
import { useApp, useData } from "./context";
import { formatDate } from "./Drawer";
import { dueText, useNotificationPermission } from "./deadlineNotice";
import { DueChip } from "./schedule";
import { ArtifactRow, Empty, IdTag, PriorityMark, QuickAdd } from "./ui";

/**
 * ホーム：起動して最初に開く画面。
 * 各工程の状況、今やること、最近の変更、各工程への入り口を一画面にまとめる。
 */
export function HomeView({ overview }: { overview?: Overview }) {
  return (
    <div className="view home">
      <StatusLine overview={overview} />
      <div className="home-cols">
        <div className="home-col">
          <NextTask />
          <TodoCard overview={overview} />
        </div>
        <div className="home-col">
          <StagesCard overview={overview} />
          <MilestonesCard overview={overview} />
        </div>
      </div>
      <RecentCard overview={overview} />
    </div>
  );
}

// ---------- いまの状況 ----------

function StatusLine({ overview }: { overview?: Overview }) {
  const c = overview?.counts;
  const d = overview?.deadlines;
  const chips: { label: string; n: number; to: string; tone?: "late" | "soon" }[] = [
    { label: "期限切れ", n: d?.overdue.length ?? 0, to: "schedule", tone: "late" },
    { label: "期限間近", n: d?.soon.length ?? 0, to: "schedule", tone: "soon" },
    { label: "作業中", n: c?.task.doing ?? 0, to: "task" },
    { label: "未実施のテスト", n: c?.test.todo ?? 0, to: "test" },
    { label: "NG のテスト", n: c?.test.fail ?? 0, to: "test", tone: "late" },
    { label: "未対応の改善", n: c?.improvement.open ?? 0, to: "improvement" },
  ];
  return (
    <section className="home-status" aria-labelledby="status-h">
      <h1 id="status-h">いまの状況</h1>
      <ul className="status-chips">
        {chips.map((x) => (
          <li key={x.label}>
            <a
              href={`#/${x.to}`}
              className={`status-chip${x.n && x.tone ? ` status-${x.tone}` : ""}${x.n ? "" : " status-zero"}`}
            >
              <b>{x.n}</b>
              {x.label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- 次にやること ----------

function NextTask() {
  const app = useApp();
  const { data: n } = useData(() => api.nextTask(), []);
  return (
    <section aria-labelledby="next-h">
      <div className="next-card stage-task">
        <h2 id="next-h">次にやること</h2>
        {n ? (
          <>
            <p className="quiet small">{n.reason}</p>
            <button type="button" className="next-title link-button" onClick={() => app.open(n.task.id)}>
              <IdTag id={n.task.id} /> {n.task.title}
            </button>
            <PriorityMark priority={n.task.priority} />
            {n.context.length > 0 && (
              <div className="next-context">
                <h3>背景</h3>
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
            <p className="hint">
              AI に任せるときは、Claude Code などで「エニの次のタスクをやって」と頼むと、MCP の eni_next_task でこの内容を読みます。
            </p>
          </>
        ) : (
          <p className="quiet">
            取り組めるタスクはありません。<a href="#/requirement">要件</a>を決めて、<a href="#/task">タスク</a>
            に分けましょう。
          </p>
        )}
      </div>
    </section>
  );
}

// ---------- 今やること ----------

function TodoCard({ overview }: { overview?: Overview }) {
  const app = useApp();
  const { permission, request } = useNotificationPermission();
  if (!overview) return null;
  const deadlines = [...overview.deadlines.overdue, ...overview.deadlines.soon];
  const doing = overview.doing ?? [];
  const tests = overview.testsToCheck ?? [];
  const total = deadlines.length + doing.length + tests.length;
  return (
    <section className="home-card" aria-labelledby="todo-h">
      <h2 id="todo-h">
        今やること <span className="quiet small">{total} 件</span>
      </h2>
      {total === 0 && <p className="quiet small">期限が近いもの、作業中のタスク、確かめていないテストはありません。</p>}
      <TodoGroup title="期限が近い" items={deadlines}>
        {(a) => (
          <span className={`due-chip ${a.overdue ? "due-late" : "due-soon"}`}>{dueText(a)}</span>
        )}
      </TodoGroup>
      <TodoGroup title="作業中のタスク" items={doing}>
        {(a) => <DueChip a={a} />}
      </TodoGroup>
      <TodoGroup title="確かめていないテスト" items={tests} limit={8} more="#/test">
        {(a) => (
          <span className={a.status === "fail" ? "test-fail" : "quiet"}>{app.statusLabel("test", a.status)}</span>
        )}
      </TodoGroup>
      {permission === "default" && deadlines.length > 0 && (
        <p className="hint">
          <button type="button" onClick={request}>
            ブラウザの通知を受け取る
          </button>{" "}
          エニのタブを開いている間、期限切れ・期限間近を1日1回お知らせします。
        </p>
      )}
    </section>
  );
}

function TodoGroup<T extends Summary>({
  title,
  items,
  children,
  limit,
  more,
}: {
  title: string;
  items: T[];
  children: (a: T) => ReactNode;
  limit?: number;
  more?: string;
}) {
  const app = useApp();
  if (!items.length) return null;
  const shown = limit ? items.slice(0, limit) : items;
  return (
    <div className="todo-group">
      <h3>{title}</h3>
      <ul>
        {shown.map((a) => (
          <li key={a.id} className={`stage-${a.kind}`}>
            <button type="button" className="link-button todo-title" onClick={() => app.open(a.id)}>
              <IdTag id={a.id} /> {a.title}
            </button>
            {children(a)}
          </li>
        ))}
      </ul>
      {more && items.length > shown.length && (
        <a className="small" href={more}>
          ほか {items.length - shown.length} 件を見る
        </a>
      )}
    </div>
  );
}

// ---------- 最近の変更 ----------

function RecentCard({ overview }: { overview?: Overview }) {
  const app = useApp();
  return (
    <section aria-labelledby="recent-h" className="home-recent">
      <h2 id="recent-h">最近の変更</h2>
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
        <Empty>まだ何もありません。下の欄からアイデアを1つ書いてみましょう。</Empty>
      )}
      <QuickAdd kind="idea" placeholder="思いついたことを1行で" buttonLabel="アイデアに追加" />
    </section>
  );
}

// ---------- 工程ごとの進み具合 ----------

/** 工程ごとに、カードの下に出す一言 */
function stageSummary(k: Stage, counts: Record<string, number>, total: number): string {
  if (k === "task") return `${counts.done ?? 0}/${total} 完了`;
  if (k === "test") return `${counts.pass ?? 0}/${total} OK`;
  if (k === "improvement") return `${counts.open ?? 0} 件未対応`;
  return "";
}

function StagesCard({ overview }: { overview?: Overview }) {
  const app = useApp();
  return (
    <section className="home-card" aria-labelledby="stages-h">
      <h2 id="stages-h">工程ごとの進み具合</h2>
      <ul className="stage-cards">
        {STAGES.map((k) => {
          const info = app.meta.kinds[k];
          const counts = overview?.counts[k] ?? {};
          const total = Object.values(counts).reduce((a, b) => a + b, 0);
          // 終わった状態を先（濃い色）、まだのものを後（薄い色）に並べる
          const parts = [...info.statuses]
            .sort((a, b) => Number(info.closed.includes(b)) - Number(info.closed.includes(a)))
            .filter((s) => counts[s]);
          return (
            <li key={k} className={`stage-card stage-${k}`}>
              <a href={`#/${k}`}>
                <span className="stage-card-head">
                  <span className="stage-card-name">{info.label}</span>
                  <span className="stage-card-total">{total}</span>
                </span>
                <span className="stage-bar" aria-hidden="true">
                  {parts.map((s) => (
                    <i
                      key={s}
                      className={s === "fail" ? "bar-fail" : info.closed.includes(s) ? "bar-closed" : "bar-open"}
                      style={{ width: `${((counts[s] ?? 0) / total) * 100}%` }}
                    />
                  ))}
                </span>
                <span className="stage-card-detail">
                  {total
                    ? info.statuses
                        .filter((s) => counts[s])
                        .map((s) => `${info.statusLabels[s]} ${counts[s]}`)
                        .join("・")
                    : "まだありません"}
                </span>
                <span className="stage-card-foot">
                  <span>{stageSummary(k, counts, total)}</span>
                  <span className="stage-card-go">開く →</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------- マイルストーン ----------

function MilestonesCard({ overview }: { overview?: Overview }) {
  const app = useApp();
  const milestones = overview?.milestones ?? [];
  return (
    <section className="home-card stage-milestone" aria-labelledby="ms-h">
      <h2 id="ms-h">マイルストーン</h2>
      {milestones.length ? (
        <ul className="ms-list">
          {milestones.map((m) => {
            const pct = m.tasks.total ? Math.round((m.tasks.done / m.tasks.total) * 100) : 0;
            return (
              <li key={m.id}>
                <button type="button" className="link-button" onClick={() => app.open(m.id)}>
                  <IdTag id={m.id} /> {m.title}
                </button>
                <span className="ms-meta">
                  <DueChip a={m} /> タスク {m.tasks.done}/{m.tasks.total}
                </span>
                <span className="stage-bar" role="img" aria-label={`タスク ${m.tasks.total} 件中 ${m.tasks.done} 件完了`}>
                  <i className="bar-closed" style={{ width: `${pct}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="quiet small">
          予定しているマイルストーンはありません。<a href="#/schedule">スケジュール</a>で節目の日付を決められます。
        </p>
      )}
    </section>
  );
}
