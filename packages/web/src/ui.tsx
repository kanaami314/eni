import { useState, type ReactNode } from "react";
import { api, kindOf, type Kind, type Priority, type Summary } from "./api";
import { useApp } from "./context";
import { DueChip } from "./schedule";

export function IdTag({ id }: { id: string }) {
  return <span className={`id-tag stage-${kindOf(id)}`}>{id}</span>;
}

export function StatusSelect({
  kind,
  value,
  onChange,
  label,
}: {
  kind: Kind;
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const { meta } = useApp();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {meta.kinds[kind].statuses.map((s) => (
        <option key={s} value={s}>
          {meta.kinds[kind].statusLabels[s]}
        </option>
      ))}
    </select>
  );
}

export function PriorityMark({ priority }: { priority?: Priority }) {
  if (!priority) return null;
  return <span className={`priority priority-${priority}`}>{priority[0].toUpperCase() + priority.slice(1)}</span>;
}

/** 1行入力で成果物を作る */
export function QuickAdd({
  kind,
  placeholder,
  links,
  extra,
  buttonLabel = "追加",
}: {
  kind: Kind;
  placeholder: string;
  links?: string[];
  extra?: ReactNode;
  buttonLabel?: string;
}) {
  const app = useApp();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="quick-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return;
        setBusy(true);
        try {
          const r = await api.create({ kind, title: title.trim(), links: links?.length ? links : undefined });
          setTitle("");
          app.saved(`${r.value.id} を追加しました`, r.git);
        } catch (err) {
          app.notify((err as Error).message, "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {extra}
      <button className="primary" disabled={busy || !title.trim()}>
        {buttonLabel}
      </button>
    </form>
  );
}

/** 一覧の1行。クリックで詳細パネルを開く */
export function ArtifactRow({ a, children, onOpen }: { a: Summary; children?: ReactNode; onOpen?: () => void }) {
  const app = useApp();
  return (
    <li className={`row stage-${a.kind}`}>
      <button type="button" className="row-main" onClick={onOpen ?? (() => app.open(a.id))}>
        <IdTag id={a.id} />
        <span className="row-title">{a.title}</span>
        <PriorityMark priority={a.priority} />
        <DueChip a={a} />
        {a.tags.map((t) => (
          <span key={t} className="tag">
            {t}
          </span>
        ))}
        {a.links.length > 0 && <span className="row-links quiet">→ {a.links.join(", ")}</span>}
      </button>
      {children && <div className="row-side">{children}</div>}
    </li>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function ViewHead({ title, lead, children }: { title: string; lead: string; children?: ReactNode }) {
  return (
    <div className="view-head">
      <div>
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
      </div>
      {children}
    </div>
  );
}

export function useUpdater() {
  const app = useApp();
  return async (id: string, patch: Record<string, unknown>, message: string) => {
    try {
      const r = await api.update(id, patch);
      app.saved(message, r.git);
    } catch (e) {
      app.notify((e as Error).message, "error");
    }
  };
}
