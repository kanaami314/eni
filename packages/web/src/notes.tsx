import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, type Artifact } from "./api";
import { useApp, useData } from "./context";
import { formatDate } from "./Drawer";
import { Markdown } from "./Markdown";
import { ArtifactRow, Empty, IdTag, StatusSelect, ViewHead } from "./ui";

// 手描きの部品は大きいので、ノートを開いたときだけ読み込む
const NoteCanvas = lazy(() => import("./NoteCanvas"));

/** ハッシュ（#/note?id=NOTE-001）から開いているノートの ID を読む */
function noteIdFromHash(): string | null {
  const query = location.hash.split("?")[1] ?? "";
  return new URLSearchParams(query).get("id");
}

export function openNote(id: string) {
  location.hash = `/note?id=${id}`;
}

export function NotesView() {
  const [id, setId] = useState(noteIdFromHash);
  useEffect(() => {
    const onHash = () => setId(noteIdFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return id ? <NoteEditor key={id} id={id} /> : <NoteList />;
}

// ---------- 一覧 ----------

function NoteList() {
  const app = useApp();
  const [showArchived, setShowArchived] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const { data } = useData(() => api.list({ kind: "note" }), []);
  const notes = [...(data ?? [])]
    .filter((n) => showArchived || n.status !== "archived")
    .sort((a, b) => b.updated.localeCompare(a.updated));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.create({ kind: "note", title: title.trim() || "無題のノート" });
      app.saved(`${r.value.id} を作りました`, r.git);
      openNote(r.value.id);
    } catch (err) {
      app.notify((err as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <div className="view">
      <ViewHead
        title="ノート"
        lead="メモ帳のように書いたり、絵や概念図を描いたりして、アイデアを膨らませる場所です。育ったらアイデアや要件につなげます。"
      />
      <form className="quick-add" onSubmit={create}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ノートの名前（あとで変えられます）" aria-label="ノートの名前" />
        <button className="primary" disabled={busy}>
          新しいノート
        </button>
      </form>
      <label className="check">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
        しまったノートも表示する
      </label>
      {notes.length ? (
        <ul className="rows">
          {notes.map((n) => (
            <ArtifactRow key={n.id} a={n} onOpen={() => openNote(n.id)}>
              <span className="quiet">
                {n.status === "archived" ? "しまった・" : ""}
                {formatDate(n.updated)}
              </span>
            </ArtifactRow>
          ))}
        </ul>
      ) : (
        <Empty>まだノートはありません。上の欄から1冊作ってみましょう。</Empty>
      )}
    </div>
  );
}

// ---------- 1冊を開いたところ ----------

type Layout = "both" | "memo" | "canvas";
type SaveState = "saved" | "dirty" | "saving" | "error";

const MEMO_DELAY = 1200;

function NoteEditor({ id }: { id: string }) {
  const app = useApp();
  const [note, setNote] = useState<Artifact>();
  const [error, setError] = useState<string>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState(false);
  const [layout, setLayout] = useState<Layout>(() => (localStorage.getItem("eni.note.layout") as Layout) || "both");
  const [memoState, setMemoState] = useState<SaveState>("saved");
  const [drawState, setDrawState] = useState<SaveState>("saved");
  const savedBody = useRef("");
  /** 最後に読み書きしたときの版（updated）。メモの保存はこれをもとに衝突を確かめる */
  const base = useRef("");
  /** メモを保存しようとしたら、別の場所（AI など）で書き換えられていた */
  const [conflict, setConflict] = useState<Artifact | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    api.get(id).then(
      (a) => {
        if (a.kind !== "note") {
          setError(`${id} はノートではありません`);
          return;
        }
        setNote(a);
        base.current = a.updated;
        setTitle(a.title);
        setBody(a.body);
        savedBody.current = a.body;
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);

  useEffect(() => localStorage.setItem("eni.note.layout", layout), [layout]);

  // 書いていないときは、AI などがほかから書き換えた内容を取り込む
  useEffect(() => {
    if (!note || memoState !== "saved") return;
    api.get(id).then((a) => {
      if (a.updated === base.current) return;
      setNote(a);
      base.current = a.updated;
      setTitle((t) => (t === note.title ? a.title : t));
      if (a.body !== savedBody.current) {
        savedBody.current = a.body;
        setBody(a.body);
      }
    }, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.tick]);

  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;

  const saveMemo = useCallback(
    async (text: string, overwrite = false) => {
      // 衝突を解決するまでは自動保存しない
      if (conflictRef.current && !overwrite) return;
      if (text === savedBody.current && !overwrite) {
        setMemoState("saved");
        return;
      }
      setMemoState("saving");
      try {
        const r = await api.update(id, { body: text, ...(overwrite ? {} : { baseUpdated: base.current }) });
        savedBody.current = text;
        base.current = r.value.updated;
        setNote(r.value);
        setConflict(null);
        setMemoState((s) => (s === "saving" ? "saved" : s));
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const latest = await api.get(id).catch(() => undefined);
          if (latest) setConflict(latest);
          setMemoState("dirty");
          return;
        }
        setMemoState("error");
        app.notify((e as Error).message, "error");
      }
    },
    [id, app],
  );

  function onBody(text: string) {
    setBody(text);
    setMemoState("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveMemo(text), MEMO_DELAY);
  }

  /** 絵やタイトルを保存したら、版を進めておく（メモの衝突と取り違えないように） */
  function advance(a: Pick<Artifact, "updated"> & Partial<Artifact>) {
    base.current = a.updated;
    setNote((n) => (n ? { ...n, ...a } : n));
  }

  // 閉じる前に書きかけを保存する
  const bodyRef = useRef(body);
  bodyRef.current = body;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (bodyRef.current !== savedBody.current && !conflictRef.current) {
        void api.update(id, { body: bodyRef.current, baseUpdated: base.current }).catch(() => {});
      }
    },
    [id],
  );
  const unsaved = memoState === "dirty" || memoState === "saving" || drawState === "dirty" || drawState === "saving";
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  async function saveTitle() {
    const t = title.trim();
    if (!note || !t || t === note.title) {
      if (note) setTitle(note.title);
      return;
    }
    try {
      const r = await api.update(id, { title: t });
      advance(r.value);
      app.saved("名前を変えました", r.git);
    } catch (e) {
      app.notify((e as Error).message, "error");
    }
  }

  async function makeIdea() {
    if (!note) return;
    const line = body.split("\n").map((l) => l.replace(/^[#\-*\s]+/, "").trim()).find(Boolean);
    const ideaTitle = window.prompt("アイデアの名前（1行）", line || note.title);
    if (!ideaTitle?.trim()) return;
    try {
      const r = await api.create({ kind: "idea", title: ideaTitle.trim(), body: `ノート ${id} から生まれたアイデア。` });
      advance((await api.update(id, { addLinks: [r.value.id] })).value);
      app.saved(`${r.value.id} を作り、このノートとつなぎました`, r.git);
      app.open(r.value.id);
    } catch (e) {
      app.notify((e as Error).message, "error");
    }
  }

  async function setStatus(status: string) {
    try {
      const r = await api.update(id, { status });
      advance(r.value);
      app.saved(`${id} を「${app.statusLabel("note", status)}」にしました`, r.git);
    } catch (e) {
      app.notify((e as Error).message, "error");
    }
  }

  if (error) {
    return (
      <div className="view">
        <a href="#/note">← ノート一覧</a>
        <p className="error">{error}</p>
      </div>
    );
  }
  if (!note) return <div className="quiet">読み込み中…</div>;

  const state: SaveState =
    [memoState, drawState].find((s) => s === "error") ??
    [memoState, drawState].find((s) => s === "saving") ??
    [memoState, drawState].find((s) => s === "dirty") ??
    "saved";

  return (
    <div className="note-editor stage-note">
      <div className="note-head">
        <a href="#/note" className="back">
          ← ノート一覧
        </a>
        <IdTag id={id} />
        <input
          className="note-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          aria-label="ノートの名前"
        />
        <span className={`save-state save-${state}`} role="status">
          {state === "saved" ? "保存済み" : state === "saving" ? "保存中…" : state === "dirty" ? "編集中" : "保存できませんでした"}
        </span>
      </div>

      <div className="note-toolbar">
        <div className="tabs" role="group" aria-label="表示">
          {(
            [
              ["memo", "メモだけ"],
              ["both", "並べる"],
              ["canvas", "お絵かきだけ"],
            ] as [Layout, string][]
          ).map(([v, label]) => (
            <button key={v} type="button" aria-pressed={layout === v} onClick={() => setLayout(v)}>
              {label}
            </button>
          ))}
        </div>
        <span className="note-links quiet">
          {note.links.length ? <>つながり: {note.links.map((l) => (
            <button key={l} type="button" className="link-button" onClick={() => app.open(l)}>
              {l}
            </button>
          ))}</> : "まだどこにもつながっていません"}
        </span>
        <span className="spacer" />
        <StatusSelect kind="note" value={note.status} onChange={setStatus} label="ノートの状態" />
        <button type="button" onClick={makeIdea}>
          アイデアにする
        </button>
        <button type="button" onClick={() => app.open(id)}>
          リンク・詳細
        </button>
      </div>

      <div className={`note-body layout-${layout}`}>
        {layout !== "canvas" && (
          <section className="note-memo" aria-label="メモ">
            {conflict && (
              <div className="conflict" role="alert">
                <p>書いているあいだに、別の場所（AI など）でこのメモが書き換えられました（{formatDate(conflict.updated)}）。</p>
                <div className="conflict-actions">
                  <button
                    type="button"
                    onClick={() => {
                      clearTimeout(timer.current);
                      savedBody.current = conflict.body;
                      base.current = conflict.updated;
                      setBody(conflict.body);
                      setNote(conflict);
                      setConflict(null);
                      setMemoState("saved");
                    }}
                  >
                    最新の内容を読み込む（書きかけは破棄）
                  </button>
                  <button type="button" className="danger" onClick={() => saveMemo(body, true)}>
                    書きかけの内容で上書きする
                  </button>
                </div>
              </div>
            )}
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={!preview} onClick={() => setPreview(false)}>
                書く
              </button>
              <button type="button" role="tab" aria-selected={preview} onClick={() => setPreview(true)}>
                見る
              </button>
            </div>
            {preview ? (
              <div className="note-preview">
                <Markdown source={body || "_まだ何も書いていません_"} />
              </div>
            ) : (
              <textarea
                value={body}
                onChange={(e) => onBody(e.target.value)}
                onBlur={() => {
                  clearTimeout(timer.current);
                  void saveMemo(body);
                }}
                placeholder={"思いついたことを、なんでも書いてください。\n書いた内容は自動で保存されます。"}
                aria-label="メモ"
              />
            )}
          </section>
        )}
        {layout !== "memo" && (
          <section className="note-canvas" aria-label="お絵かき">
            <Suspense fallback={<div className="canvas-loading quiet">お絵かき帳を準備しています…</div>}>
              <NoteCanvas id={id} onState={setDrawState} onSaved={(updated) => advance({ updated })} />
            </Suspense>
          </section>
        )}
      </div>
      <p className="stamp quiet">
        作成 {formatDate(note.created)}・更新 {formatDate(note.updated)}・書いた内容と絵は .eni/notes/ に保存され、Git に記録されます
      </p>
    </div>
  );
}
