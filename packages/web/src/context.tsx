import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { GitInfo, Kind, Meta } from "./api";

export interface AppState {
  meta: Meta;
  /** 変更や定期更新のたびに増える。各画面はこれを見て再取得する */
  tick: number;
  refresh: () => void;
  open: (id: string) => void;
  notify: (message: string, kind?: "ok" | "error") => void;
  /** 書き込み結果を通知する（コミットしたかも伝える） */
  saved: (message: string, git?: GitInfo) => void;
  statusLabel: (kind: Kind, status: string) => string;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("AppContext がありません");
  return ctx;
}

/** tick が変わるたびに取得し直す。取得中も前のデータを表示し続ける */
export function useData<T>(load: () => Promise<T>, deps: unknown[] = []): {
  data: T | undefined;
  error: string | undefined;
  reload: () => void;
} {
  const { tick } = useApp();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [local, setLocal] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let alive = true;
    loadRef
      .current()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(undefined);
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, local, ...deps]);
  const reload = useCallback(() => setLocal((n) => n + 1), []);
  return { data, error, reload };
}
