import { useCallback, useEffect, useMemo, useState } from "react";
import { api, STAGES, type GitInfo, type Kind, type Meta, type Overview, type Stage } from "./api";
import { AppContext, type AppState } from "./context";
import { Drawer } from "./Drawer";
import { useDeadlineNotifications } from "./deadlineNotice";
import { HomeView } from "./home";
import { NotesView } from "./notes";
import { ScheduleView } from "./schedule";
import { DesignView, HistoryView, IdeasView, ImprovementsView, RequirementsView, TasksView, TestsView } from "./views";

type View = "home" | Stage | "schedule" | "note" | "history";
const VIEWS: View[] = ["home", ...STAGES, "schedule", "note", "history"];

function viewFromHash(): View {
  const v = location.hash.replace(/^#\/?/, "").split("?")[0] as View;
  return VIEWS.includes(v) ? v : "home";
}

interface Toast {
  id: number;
  message: string;
  kind: "ok" | "error";
}

export function App() {
  const [meta, setMeta] = useState<Meta>();
  const [metaError, setMetaError] = useState<string>();
  const [view, setView] = useState<View>(viewFromHash);
  const [tick, setTick] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [overview, setOverview] = useState<Overview>();

  const loadMeta = useCallback(() => {
    api.meta().then(setMeta, (e: Error) => setMetaError(e.message));
  }, []);
  useEffect(loadMeta, [loadMeta]);

  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // AI が MCP 経由で書き換えた内容も画面に出るよう、表示中は定期的に取り直す
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (meta?.initialized) api.overview().then(setOverview).catch(() => {});
  }, [tick, meta?.initialized]);

  useDeadlineNotifications(overview?.deadlines, meta?.name ?? "");

  const notify = useCallback((message: string, kind: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 7000 : 3500);
  }, []);

  const state = useMemo<AppState | null>(() => {
    if (!meta) return null;
    return {
      meta,
      tick,
      refresh: () => setTick((t) => t + 1),
      open: (id: string) => setOpenId(id),
      notify,
      saved: (message: string, git?: GitInfo) => {
        notify(git?.committed ? `${message}（コミット ${git.hash}）` : message);
        if (git?.warning) notify(git.warning, "error");
        setTick((t) => t + 1);
      },
      statusLabel: (kind: Kind, status: string) => meta.kinds[kind]?.statusLabels[status] ?? status,
    };
  }, [meta, tick, notify]);

  if (metaError) {
    return (
      <div className="center-message">
        <h1>エニに接続できません</h1>
        <p>{metaError}</p>
        <p className="quiet">ターミナルで <code>npm run serve</code> を実行してから、このページを再読み込みしてください。</p>
      </div>
    );
  }
  if (!meta || !state) return <div className="center-message quiet">読み込み中…</div>;
  if (!meta.initialized) return <InitScreen meta={meta} onDone={loadMeta} />;

  const go = (v: View) => {
    location.hash = `/${v}`;
  };

  return (
    <AppContext.Provider value={state}>
      <div className="shell">
        <header className="top">
          <a className="brand" href="#/home" aria-label="エニ ホーム">
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <path d="M4 22 C10 6, 22 26, 28 10" />
            </svg>
            <span>エニ</span>
          </a>
          <span className="project" title={meta.root}>
            {meta.name}
          </span>
        </header>

        <div className="app-body">
          <SideNav meta={meta} overview={overview} active={view} onSelect={go} />

          <main className={view === "note" ? "main main-wide" : "main"}>
            {view === "home" && <HomeView overview={overview} />}
            {view === "idea" && <IdeasView />}
            {view === "requirement" && <RequirementsView />}
            {view === "design" && <DesignView />}
            {view === "task" && <TasksView />}
            {view === "test" && <TestsView />}
            {view === "improvement" && <ImprovementsView />}
            {view === "note" && <NotesView />}
            {view === "schedule" && <ScheduleView />}
            {view === "history" && <HistoryView />}
          </main>
        </div>

        {openId && <Drawer id={openId} onClose={() => setOpenId(null)} />}

        <div className="toasts" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.kind}`}>
              {t.message}
            </div>
          ))}
        </div>
      </div>
    </AppContext.Provider>
  );
}

/** 期限切れ・期限間近の件数 */
function DeadlineBadge({ overview }: { overview?: Overview }) {
  const d = overview?.deadlines;
  if (!d) return null;
  const n = d.overdue.length + d.soon.length;
  if (!n) return null;
  return (
    <span
      className={`badge${d.overdue.length ? " badge-late" : ""}`}
      title={`期限切れ ${d.overdue.length} 件・期限間近 ${d.soon.length} 件`}
    >
      {n}
    </span>
  );
}

/** 左の縦メニュー：ホーム、6工程を1本の糸として縦に並べたもの、計画と記録 */
function SideNav({
  meta,
  overview,
  active,
  onSelect,
}: {
  meta: Meta;
  overview?: Overview;
  active: View;
  onSelect: (v: View) => void;
}) {
  const current = (v: View) => (active === v ? "page" : undefined);
  return (
    <nav className="side" aria-label="画面">
      <a className="side-home" href="#/home" aria-current={current("home")}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 9.5 10 3l7 6.5M5 8v9h4v-5h2v5h4V8" />
        </svg>
        ホーム
      </a>

      <h2 className="side-label">工程</h2>
      <ol className="thread">
        {STAGES.map((k) => {
          const counts = overview?.counts[k] ?? {};
          const total = Object.values(counts).reduce((a, b) => a + b, 0);
          const hint =
            k === "task"
              ? `${counts.doing ?? 0} 件作業中`
              : k === "test"
                ? `${counts.pass ?? 0}/${total} OK`
                : k === "improvement"
                  ? `${counts.open ?? 0} 件未対応`
                  : `${total} 件`;
          return (
            <li key={k} className={`stage stage-${k}`} data-active={active === k || undefined}>
              <button type="button" onClick={() => onSelect(k)} aria-current={current(k)}>
                <span className="knot" aria-hidden="true">
                  {total}
                </span>
                <span className="stage-name">{meta.kinds[k].label}</span>
                <span className="stage-hint">{hint}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <h2 className="side-label">計画と記録</h2>
      <ul className="side-links">
        <li>
          <a href="#/schedule" aria-current={current("schedule")}>
            スケジュール
            <DeadlineBadge overview={overview} />
          </a>
        </li>
        <li>
          <a href="#/note" aria-current={current("note")}>
            ノート
          </a>
        </li>
        <li>
          <a href="#/history" aria-current={current("history")}>
            履歴
          </a>
        </li>
      </ul>
    </nav>
  );
}

function InitScreen({ meta, onDone }: { meta: Meta; onDone: () => void }) {
  const [name, setName] = useState(meta.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <div className="center-message">
      <h1>このリポジトリでエニを始める</h1>
      <p>
        <code>{meta.root}</code> に <code>.eni/</code> フォルダを作り、アイデアからテストまでの成果物をここに保存します。
      </p>
      <form
        className="init-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api.init(name);
            onDone();
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          プロジェクト名
          <input value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <button className="primary" disabled={busy}>
          {busy ? "作成中…" : ".eni/ を作る"}
        </button>
        {error && <p className="error">{error}</p>}
      </form>
    </div>
  );
}
