import { useMemo, useState, type CSSProperties } from "react";
import { api, type Deadlines, type MilestoneProgress, type Schedule, type ScheduleItem, type Summary } from "./api";
import { useApp, useData } from "./context";
import { dueText, useNotificationPermission } from "./deadlineNotice";
import { Empty, IdTag, PriorityMark, ViewHead } from "./ui";

// ---------- 日付の計算（YYYY-MM-DD の文字列のまま扱う） ----------

const pad = (n: number) => String(n).padStart(2, "0");
const toDay = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const fromDay = (s: string) => new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))));

export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function addDays(day: string, n: number): string {
  const d = fromDay(day);
  d.setUTCDate(d.getUTCDate() + n);
  return toDay(d);
}
export function daysBetween(from: string, to: string): number {
  return Math.round((fromDay(to).getTime() - fromDay(from).getTime()) / 86_400_000);
}
const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
const addMonths = (day: string, n: number) => {
  const d = fromDay(monthStart(day));
  d.setUTCMonth(d.getUTCMonth() + n);
  return toDay(d);
};
const monthEnd = (day: string) => addDays(addMonths(day, 1), -1);
/** 月曜始まりの曜日（0 = 月） */
const weekday = (day: string) => (fromDay(day).getUTCDay() + 6) % 7;
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];
const monthLabel = (day: string) => `${Number(day.slice(0, 4))}年${Number(day.slice(5, 7))}月`;
const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 一覧やカードに付ける期限の札 */
export function DueChip({ a }: { a: Summary }) {
  const { meta } = useApp();
  if (!a.due && !a.start) return null;
  const closed = meta.kinds[a.kind]?.closed.includes(a.status);
  const daysLeft = a.due ? daysBetween(localToday(), a.due) : undefined;
  const state = closed ? "closed" : daysLeft === undefined ? "" : daysLeft < 0 ? "late" : daysLeft <= 3 ? "soon" : "";
  const range = a.start && a.due && a.start !== a.due ? `${shortDay(a.start)}〜${shortDay(a.due)}` : a.due ? shortDay(a.due) : `${shortDay(a.start!)}〜`;
  return (
    <span className={`due-chip${state ? ` due-${state}` : ""}`} title={a.due ? `期限 ${a.due}` : `開始 ${a.start}`}>
      {range}
      {!closed && daysLeft !== undefined && daysLeft <= 3 && <> ・{dueText({ daysLeft })}</>}
    </span>
  );
}

// ---------- 期限のお知らせ ----------

export function DeadlineNotice({ deadlines, compact = false }: { deadlines?: Deadlines; compact?: boolean }) {
  const app = useApp();
  const { permission, request } = useNotificationPermission();
  if (!deadlines) return null;
  const items = [...deadlines.overdue, ...deadlines.soon];
  if (!items.length && compact) return null;
  return (
    <section className={`deadline-notice${deadlines.overdue.length ? " has-late" : ""}`} aria-labelledby="deadline-h">
      <h2 id="deadline-h">期限のお知らせ</h2>
      {items.length ? (
        <ul>
          {items.map((a) => (
            <li key={a.id}>
              <button type="button" className="link-button" onClick={() => app.open(a.id)}>
                <IdTag id={a.id} /> {a.title}
              </button>
              <span className={`due-chip ${a.overdue ? "due-late" : "due-soon"}`}>
                {a.due && shortDay(a.due)} ・{dueText(a)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="quiet">期限切れや、3日以内に期限が来るものはありません。</p>
      )}
      {permission === "default" && (
        <p className="hint">
          <button type="button" onClick={request}>
            ブラウザの通知を受け取る
          </button>{" "}
          エニのタブを開いている間、期限切れ・期限間近を1日1回お知らせします。
        </p>
      )}
      {permission === "denied" && !compact && (
        <p className="hint">ブラウザの通知はオフになっています。ブラウザのサイト設定から許可すると届くようになります。</p>
      )}
    </section>
  );
}

// ---------- スケジュール画面 ----------

type Mode = "calendar" | "timeline";

export function ScheduleView() {
  const [month, setMonth] = useState(() => monthStart(localToday()));
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("eni:schedule-mode") as Mode) || "calendar");
  const gridStart = addDays(month, -weekday(month));
  const gridEnd = addDays(monthEnd(month), 6 - weekday(monthEnd(month)));
  const range = mode === "calendar" ? { from: gridStart, to: gridEnd } : { from: month, to: monthEnd(month) };
  const { data } = useData(() => api.schedule(range), [range.from, range.to]);
  const all = useData(() => api.schedule(), []);

  const switchMode = (m: Mode) => {
    setMode(m);
    localStorage.setItem("eni:schedule-mode", m);
  };

  return (
    <div className="view schedule">
      <ViewHead
        title="スケジュール"
        lead="タスクに開始日と期限を付け、節目の日付をマイルストーンにして、カレンダーとタイムラインで見通します。"
      />
      <DeadlineNotice deadlines={all.data} />

      <div className="toolbar schedule-toolbar">
        <div className="month-nav">
          <button type="button" onClick={() => setMonth(addMonths(month, -1))} aria-label="前の月">
            ‹
          </button>
          <strong>{monthLabel(month)}</strong>
          <button type="button" onClick={() => setMonth(addMonths(month, 1))} aria-label="次の月">
            ›
          </button>
          <button type="button" onClick={() => setMonth(monthStart(localToday()))}>
            今月
          </button>
        </div>
        <div className="tabs" role="tablist" aria-label="表示">
          <button type="button" role="tab" aria-selected={mode === "calendar"} onClick={() => switchMode("calendar")}>
            カレンダー
          </button>
          <button type="button" role="tab" aria-selected={mode === "timeline"} onClick={() => switchMode("timeline")}>
            タイムライン
          </button>
        </div>
      </div>

      {data &&
        (mode === "calendar" ? (
          <Calendar month={month} from={gridStart} to={gridEnd} schedule={data} />
        ) : (
          <Timeline from={month} to={monthEnd(month)} schedule={data} />
        ))}

      <MilestoneAdd />
      {all.data && <MilestoneList milestones={all.data.milestones} />}
      {all.data && <Unscheduled tasks={all.data.unscheduled} />}
    </div>
  );
}

function Calendar({ month, from, to, schedule }: { month: string; from: string; to: string; schedule: Schedule }) {
  const app = useApp();
  const today = localToday();
  const days = useMemo(() => {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  }, [from, to]);
  const byDay = useMemo(() => {
    const m = new Map<string, { item: ScheduleItem; what: "due" | "start" | "milestone" }[]>();
    const put = (day: string | undefined, item: ScheduleItem, what: "due" | "start" | "milestone") => {
      if (!day) return;
      m.set(day, [...(m.get(day) ?? []), { item, what }]);
    };
    for (const ms of schedule.milestones) put(ms.due, ms, "milestone");
    for (const a of schedule.items) {
      if (a.start && a.start !== a.due) put(a.start, a, "start");
      put(a.due, a, "due");
    }
    return m;
  }, [schedule]);

  return (
    <div className="calendar" role="grid" aria-label={`${monthLabel(month)}のカレンダー`}>
      {WEEKDAYS.map((w, i) => (
        <div key={w} className={`cal-head${i >= 5 ? " weekend" : ""}`} role="columnheader">
          {w}
        </div>
      ))}
      {days.map((d) => {
        const entries = byDay.get(d) ?? [];
        return (
          <div
            key={d}
            role="gridcell"
            className={`cal-day${d.slice(0, 7) !== month.slice(0, 7) ? " other-month" : ""}${d === today ? " today" : ""}${weekday(d) >= 5 ? " weekend" : ""}`}
            aria-label={`${d}${entries.length ? `、${entries.length} 件` : ""}`}
          >
            <span className="cal-date">{Number(d.slice(8, 10))}</span>
            <ul>
              {entries.map(({ item, what }) => (
                <li key={`${item.id}-${what}`}>
                  <button
                    type="button"
                    className={`cal-entry stage-${item.kind} cal-${what}${item.overdue ? " is-late" : ""}${item.closed ? " is-closed" : ""}`}
                    onClick={() => app.open(item.id)}
                    title={`${item.id} ${item.title}（${what === "start" ? "開始" : what === "milestone" ? "マイルストーン" : "期限"}）`}
                  >
                    <span aria-hidden="true">{what === "milestone" ? "◆" : what === "start" ? "▶" : "●"}</span> {item.title}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="cal-legend quiet">◆ マイルストーン　▶ 開始日　● 期限</p>
    </div>
  );
}

function Timeline({ from, to, schedule }: { from: string; to: string; schedule: Schedule }) {
  const app = useApp();
  const today = localToday();
  const span = daysBetween(from, to) + 1;
  const pos = (day: string) => Math.min(Math.max(daysBetween(from, day), 0), span);
  const groups = useMemo(() => {
    const known = new Set(schedule.milestones.map((m) => m.id));
    const out: { milestone?: MilestoneProgress; items: ScheduleItem[] }[] = schedule.milestones.map((m) => ({
      milestone: m,
      items: schedule.items.filter((a) => a.milestone === m.id),
    }));
    const rest = schedule.items.filter((a) => !a.milestone || !known.has(a.milestone));
    if (rest.length) out.push({ items: rest });
    return out.filter((g) => g.milestone || g.items.length);
  }, [schedule]);

  if (!groups.length) {
    return <Empty>この月に日付の付いたものはありません。タスクの詳細パネルで開始日と期限を入れると、ここに並びます。</Empty>;
  }

  const weekStarts: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (weekday(d) === 0 || d === from) weekStarts.push(d);

  const nowLine =
    today >= from && today <= to ? <span className="tl-now" style={{ left: `${((pos(today) + 0.5) / span) * 100}%` }} /> : null;

  const bar = (a: ScheduleItem): CSSProperties => {
    const first = a.start ?? a.due!;
    const last = a.due ?? a.start!;
    const left = pos(first);
    const right = daysBetween(from, last) + 1;
    return {
      left: `${(left / span) * 100}%`,
      width: `${(Math.max(Math.min(right, span) - left, 0.6) / span) * 100}%`,
    };
  };

  return (
    <div className="timeline" aria-label="タイムライン">
      <div className="tl-scale" aria-hidden="true">
        <span className="tl-label" />
        <div className="tl-track">
          {weekStarts.map((d) => (
            <span key={d} className="tl-tick" style={{ left: `${(pos(d) / span) * 100}%` }}>
              {shortDay(d)}
            </span>
          ))}
          {today >= from && today <= to && (
            <span className="tl-today" style={{ left: `${((pos(today) + 0.5) / span) * 100}%` }}>
              今日
            </span>
          )}
        </div>
      </div>
      {groups.map((g, gi) => (
        <div key={g.milestone?.id ?? `rest-${gi}`} className="tl-group">
          <div className="tl-row tl-group-head">
            <span className="tl-label">
              {g.milestone ? (
                <button type="button" className="link-button" onClick={() => app.open(g.milestone!.id)}>
                  <IdTag id={g.milestone.id} /> {g.milestone.title}
                  <span className="quiet">
                    {" "}
                    {g.milestone.tasks.done}/{g.milestone.tasks.total}
                  </span>
                </button>
              ) : (
                <span className="quiet">マイルストーンなし</span>
              )}
            </span>
            <div className="tl-track">
              {nowLine}
              {g.milestone?.due && g.milestone.due >= from && g.milestone.due <= to && (
                <span
                  className={`tl-diamond${g.milestone.overdue ? " is-late" : ""}${g.milestone.closed ? " is-closed" : ""}`}
                  style={{ left: `${((pos(g.milestone.due) + 0.5) / span) * 100}%` }}
                  title={`${g.milestone.title}（${g.milestone.due}）`}
                />
              )}
            </div>
          </div>
          {g.items.map((a) => (
            <div key={a.id} className="tl-row">
              <span className="tl-label">
                <button type="button" className="link-button" onClick={() => app.open(a.id)}>
                  <IdTag id={a.id} /> {a.title}
                </button>
                <PriorityMark priority={a.priority} />
              </span>
              <div className="tl-track">
                {nowLine}
                <button
                  type="button"
                  className={`tl-bar stage-${a.kind}${a.start ? "" : " tl-point"}${a.overdue ? " is-late" : ""}${a.closed ? " is-closed" : ""}`}
                  style={bar(a)}
                  onClick={() => app.open(a.id)}
                  title={`${a.id} ${a.title}（${a.start ?? ""}${a.start ? "〜" : "期限 "}${a.due ?? ""}）`}
                  aria-label={`${a.id} ${a.title}`}
                />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function MilestoneAdd() {
  const app = useApp();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="quick-add milestone-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return;
        setBusy(true);
        try {
          const r = await api.create({ kind: "milestone", title: title.trim(), due: due || undefined });
          setTitle("");
          setDue("");
          app.saved(`${r.value.id} を追加しました`, r.git);
        } catch (err) {
          app.notify((err as Error).message, "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="マイルストーン（例: β版を公開）"
        aria-label="マイルストーンの名前"
      />
      <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="予定日" />
      <button className="primary" disabled={busy || !title.trim()}>
        マイルストーンを追加
      </button>
    </form>
  );
}

function MilestoneList({ milestones }: { milestones: MilestoneProgress[] }) {
  const app = useApp();
  if (!milestones.length) return null;
  return (
    <section aria-labelledby="ms-h">
      <h2 id="ms-h">マイルストーン</h2>
      <ul className="rows">
        {milestones.map((m) => (
          <li key={m.id} className="row stage-milestone">
            <button type="button" className="row-main" onClick={() => app.open(m.id)}>
              <IdTag id={m.id} />
              <span className="row-title">{m.title}</span>
              <DueChip a={m} />
            </button>
            <div className="row-side">
              <span className="quiet">{app.statusLabel("milestone", m.status)}</span>
              <span className="meter" title="完了したタスク">
                タスク {m.tasks.done}/{m.tasks.total}
              </span>
            </div>
          </li>
        ))}
      </ul>
      <p className="hint">タスクをマイルストーンに入れるには、タスクの詳細パネルでマイルストーン（MS-…）にリンクします。</p>
    </section>
  );
}

function Unscheduled({ tasks }: { tasks: Summary[] }) {
  const app = useApp();
  if (!tasks.length) return null;
  return (
    <section aria-labelledby="unscheduled-h">
      <h2 id="unscheduled-h">日付のないタスク</h2>
      <ul className="rows">
        {tasks.map((t) => (
          <li key={t.id} className="row stage-task">
            <button type="button" className="row-main" onClick={() => app.open(t.id)}>
              <IdTag id={t.id} />
              <span className="row-title">{t.title}</span>
              <PriorityMark priority={t.priority} />
            </button>
            <div className="row-side">
              <DueSetter id={t.id} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 日付を選んでから「設定」で保存する（入力の途中で保存しないように） */
function DueSetter({ id }: { id: string }) {
  const app = useApp();
  const [due, setDue] = useState("");
  return (
    <form
      className="due-setter"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!due) return;
        try {
          const r = await api.update(id, { due });
          app.saved(`${id} の期限を ${due} にしました`, r.git);
        } catch (err) {
          app.notify((err as Error).message, "error");
        }
      }}
    >
      <input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label={`${id} の期限`} />
      <button disabled={!due}>期限を設定</button>
    </form>
  );
}
