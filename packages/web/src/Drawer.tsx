import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, kindOf, type Artifact, type Priority, type Summary } from "./api";
import { useApp, useData } from "./context";
import { Markdown } from "./Markdown";
import { openNote } from "./notes";
import { DueChip } from "./schedule";
import { IdTag, StatusSelect } from "./ui";

/** 成果物1件を編集する右側のパネル */
export function Drawer({ id, onClose }: { id: string; onClose: () => void }) {
  const app = useApp();
  const [artifact, setArtifact] = useState<Artifact>();
  const [draft, setDraft] = useState<Artifact>();
  const [error, setError] = useState<string>();
  const [mode, setMode] = useState<"view" | "edit">("view");
  const [busy, setBusy] = useState(false);
  /** 保存しようとしたら、編集中に別の場所（AI など）で更新されていた */
  const [conflict, setConflict] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const all = useData(() => api.list(), []);
  const trace = useData(() => api.trace(id), [id, artifact?.updated]);

  const dirty = useMemo(() => JSON.stringify(artifact) !== JSON.stringify(draft), [artifact, draft]);

  useEffect(() => {
    setArtifact(undefined);
    setError(undefined);
    setConflict(false);
    setMode("view");
    api.get(id).then(
      (a) => {
        setArtifact(a);
        setDraft(a);
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);

  // 編集していないときは、AI による変更をそのまま反映する
  useEffect(() => {
    if (!artifact || dirty) return;
    api.get(id).then((a) => {
      if (a.updated !== artifact.updated) {
        setArtifact(a);
        setDraft(a);
      }
    }, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.tick]);

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty]);

  function close() {
    if (dirty && !window.confirm("保存していない変更があります。破棄して閉じますか？")) return;
    onClose();
  }

  async function save() {
    if (!draft || !artifact) return;
    setBusy(true);
    try {
      const r = await api.update(id, {
        title: draft.title,
        body: draft.body,
        status: draft.status,
        priority: draft.priority ?? null,
        tags: draft.tags,
        links: draft.links,
        start: draft.start || null,
        due: draft.due || null,
        // 編集のもとにした版。その後に誰かが保存していたら 409 になる
        baseUpdated: artifact.updated,
      });
      setArtifact(r.value);
      setDraft(r.value);
      setConflict(false);
      setMode("view");
      app.saved(`${id} を保存しました`, r.git);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // 書きかけの内容は残したまま、最新の版を読み込んでおく（上書きするかはユーザーが決める）
        const latest = await api.get(id).catch(() => undefined);
        if (latest) setArtifact(latest);
        setConflict(true);
      } else {
        app.notify((e as Error).message, "error");
      }
    } finally {
      setBusy(false);
    }
  }

  async function act(fn: () => Promise<{ git?: { committed: boolean; hash?: string } } | unknown>, message: string) {
    setBusy(true);
    try {
      const r = (await fn()) as { git?: { committed: boolean; hash?: string } };
      app.saved(message, r?.git);
      const a = await api.get(id).catch(() => undefined);
      if (a) {
        setArtifact(a);
        setDraft(a);
      }
    } catch (e) {
      app.notify((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`${id} を削除します。ほかの成果物からのリンクも外れます（履歴から戻せます）。`)) return;
    try {
      const r = await api.remove(id);
      app.saved(`${id} を削除しました`, r.git);
      onClose();
    } catch (e) {
      app.notify((e as Error).message, "error");
    }
  }

  const info = artifact ? app.meta.kinds[artifact.kind] : undefined;
  const linkCandidates = (all.data ?? []).filter((a) => a.id !== id && !draft?.links.includes(a.id));

  return (
    <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <aside
        className={`drawer stage-${artifact?.kind ?? kindOf(id)}`}
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`${id} の詳細`}
      >
        <div className="drawer-head">
          <IdTag id={id} />
          {info && <span className="quiet">{info.label}</span>}
          <button type="button" className="icon-button" onClick={close} aria-label="閉じる">
            ×
          </button>
        </div>

        {error && <p className="error">{error}</p>}
        {draft && artifact && info && (
          <>
            {mode === "edit" ? (
              <input
                className="title-input"
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                aria-label="タイトル"
              />
            ) : (
              <h2 className="drawer-title">{artifact.title}</h2>
            )}

            <div className="fields">
              <label>
                状態
                <StatusSelect
                  kind={artifact.kind}
                  value={draft.status}
                  onChange={(status) =>
                    mode === "edit"
                      ? setDraft({ ...draft, status })
                      : act(() => api.update(id, { status }), `${id} を「${app.statusLabel(artifact.kind, status)}」にしました`)
                  }
                />
              </label>
              <label>
                優先度
                <select
                  value={draft.priority ?? ""}
                  onChange={(e) => {
                    const priority = (e.target.value || null) as Priority | null;
                    if (mode === "edit") setDraft({ ...draft, priority: priority ?? undefined });
                    else act(() => api.update(id, { priority }), `${id} の優先度を変えました`);
                  }}
                >
                  <option value="">なし</option>
                  <option value="must">Must</option>
                  <option value="should">Should</option>
                  <option value="could">Could</option>
                </select>
              </label>
              <label className="grow">
                タグ
                <input
                  value={draft.tags.join(", ")}
                  disabled={mode !== "edit"}
                  placeholder="カンマ区切り"
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      tags: e.target.value
                        .split(",")
                        .map((t) => t.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            </div>

            {(artifact.kind === "task" || artifact.kind === "milestone" || artifact.start || artifact.due || mode === "edit") && (
              <div className="fields">
                {artifact.kind !== "milestone" && (
                  <label>
                    開始日
                    <input
                      type="date"
                      value={draft.start ?? ""}
                      disabled={mode !== "edit"}
                      max={draft.due}
                      onChange={(e) => setDraft({ ...draft, start: e.target.value || undefined })}
                    />
                  </label>
                )}
                <label>
                  {artifact.kind === "milestone" ? "予定日" : "期限"}
                  <input
                    type="date"
                    value={draft.due ?? ""}
                    disabled={mode !== "edit"}
                    min={draft.start}
                    onChange={(e) => setDraft({ ...draft, due: e.target.value || undefined })}
                  />
                </label>
                {mode !== "edit" && <DueChip a={artifact} />}
              </div>
            )}

            <section className="links-edit" aria-label="リンク">
              <h3>リンク先</h3>
              <div className="chips">
                {draft.links.length === 0 && <span className="quiet">なし</span>}
                {draft.links.map((l) => (
                  <span key={l} className={`chip stage-${kindOf(l)}`}>
                    <button type="button" className="link-button" onClick={() => app.open(l)}>
                      {l}
                    </button>
                    {mode === "edit" && (
                      <button
                        type="button"
                        className="chip-x"
                        aria-label={`${l} へのリンクを外す`}
                        onClick={() => setDraft({ ...draft, links: draft.links.filter((x) => x !== l) })}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
              {mode === "edit" && (
                <LinkPicker
                  candidates={linkCandidates}
                  onPick={(l) => setDraft({ ...draft, links: [...draft.links, l] })}
                />
              )}
              {artifact.issue && (
                <p>
                  issue: <a href={artifact.issue} target="_blank" rel="noreferrer">{artifact.issue}</a>
                </p>
              )}
            </section>

            <section className="body-section" aria-label="本文">
              {mode === "edit" ? (
                <BodyEditor value={draft.body} onChange={(body) => setDraft({ ...draft, body })} />
              ) : (
                <Markdown source={artifact.body} />
              )}
            </section>

            {conflict && mode === "edit" && (
              <div className="conflict" role="alert">
                <p>
                  編集しているあいだに、別の場所（AI など）でこの{info.label}が更新されました（
                  {formatDate(artifact.updated)}）。
                </p>
                <div className="conflict-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(artifact);
                      setConflict(false);
                    }}
                  >
                    最新の内容を読み込む（書きかけは破棄）
                  </button>
                  <button type="button" className="danger" onClick={save} disabled={busy}>
                    書きかけの内容で上書きする
                  </button>
                </div>
              </div>
            )}

            <div className="drawer-actions">
              {mode === "edit" ? (
                <>
                  <button type="button" className="primary" onClick={save} disabled={busy || !dirty || !draft.title.trim()}>
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(artifact);
                      setConflict(false);
                      setMode("view");
                    }}
                  >
                    やめる
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="primary" onClick={() => setMode("edit")}>
                    編集
                  </button>
                  {artifact.kind === "note" && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        openNote(id);
                      }}
                    >
                      ノートを開く
                    </button>
                  )}
                  {artifact.kind === "idea" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => act(() => api.requirementFromIdea(id), `${id} から要件を作りました`)}
                    >
                      要件にする
                    </button>
                  )}
                  {artifact.kind === "requirement" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        act(async () => {
                          const r = await api.testsFromRequirement(id);
                          app.notify(`テスト項目を ${r.value.length} 件作りました`);
                          return r;
                        }, "受け入れ条件からテスト項目を作りました")
                      }
                    >
                      テスト項目を作る
                    </button>
                  )}
                  {artifact.kind === "improvement" && !artifact.issue && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => act(() => api.issueFromImprovement(id), `${id} を issue にしました`)}
                    >
                      GitHub issue にする
                    </button>
                  )}
                </>
              )}
              <button type="button" className="danger" onClick={remove}>
                削除
              </button>
            </div>

            {trace.data && (trace.data.upstream.length > 0 || trace.data.downstream.length > 0) && (
              <section className="trace" aria-label="つながり">
                <h3>つながり</h3>
                <TraceThread
                  upstream={trace.data.upstream}
                  current={artifact}
                  downstream={trace.data.downstream}
                  onOpen={app.open}
                />
              </section>
            )}
            <p className="stamp quiet">
              作成 {formatDate(artifact.created)}・更新 {formatDate(artifact.updated)}
            </p>
          </>
        )}
      </aside>
    </div>
  );
}

function LinkPicker({ candidates, onPick }: { candidates: Summary[]; onPick: (id: string) => void }) {
  const [value, setValue] = useState("");
  const listId = "link-candidates";
  const pick = () => {
    const id = value.split(" ")[0];
    if (candidates.some((c) => c.id === id)) {
      onPick(id);
      setValue("");
    }
  };
  return (
    <div className="link-picker">
      <input
        list={listId}
        value={value}
        placeholder="ID かタイトルで探してリンクを追加"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            pick();
          }
        }}
        aria-label="リンクを追加"
      />
      <datalist id={listId}>
        {candidates.map((c) => (
          <option key={c.id} value={`${c.id} ${c.title}`} />
        ))}
      </datalist>
      <button type="button" onClick={pick}>
        追加
      </button>
    </div>
  );
}

function BodyEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [tab, setTab] = useState<"write" | "preview">("write");
  return (
    <div className="body-editor">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "write"} onClick={() => setTab("write")}>
          書く
        </button>
        <button type="button" role="tab" aria-selected={tab === "preview"} onClick={() => setTab("preview")}>
          プレビュー
        </button>
      </div>
      {tab === "write" ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          rows={16}
          placeholder={"Markdown で書けます。図は ```mermaid で囲みます。"}
          aria-label="本文"
        />
      ) : (
        <Markdown source={value} />
      )}
    </div>
  );
}

/** 上流（根拠）→ 現在 → 下流（影響範囲）を1本の線で見せる */
function TraceThread({
  upstream,
  current,
  downstream,
  onOpen,
}: {
  upstream: Summary[] & { depth: number }[];
  current: Summary;
  downstream: Summary[] & { depth: number }[];
  onOpen: (id: string) => void;
}) {
  const { statusLabel } = useApp();
  const row = (a: Summary & { depth?: number }, here = false) => (
    <li key={a.id} className={`trace-row stage-${a.kind}`} data-here={here || undefined}>
      <span className="trace-knot" aria-hidden="true" />
      {here ? (
        <span className="trace-label">
          <IdTag id={a.id} /> {a.title}
        </span>
      ) : (
        <button type="button" className="trace-label link-button" onClick={() => onOpen(a.id)}>
          <IdTag id={a.id} /> {a.title}
          <span className="quiet"> {statusLabel(a.kind, a.status)}</span>
        </button>
      )}
    </li>
  );
  const up = [...upstream].sort((a, b) => b.depth - a.depth);
  return (
    <div className="trace-thread">
      {up.length > 0 && <p className="trace-caption">根拠</p>}
      <ol>{up.map((a) => row(a))}</ol>
      <ol>{row(current, true)}</ol>
      {downstream.length > 0 && <p className="trace-caption">影響を受ける成果物</p>}
      <ol>{downstream.map((a) => row(a))}</ol>
    </div>
  );
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
