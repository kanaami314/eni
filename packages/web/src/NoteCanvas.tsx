import { Excalidraw, getSceneVersion, MainMenu } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { AppState, BinaryFiles, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useApp } from "./context";

// 手描き用の字体は eni に同梱したものを使う（ネットにつながっていなくても描けるように）
declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}
window.EXCALIDRAW_ASSET_PATH = `${location.origin}/`;

type SaveState = "saved" | "dirty" | "saving" | "error";

/** 描き終えてからこの時間が経ったら保存する（1筆ごとにコミットしないように） */
const SAVE_DELAY = 2500;

interface Scene {
  elements: readonly unknown[];
  appState: Partial<AppState>;
  files: BinaryFiles;
}

/** ノートのお絵かき帳（Excalidraw）。変更は少し待ってから .eni/notes/NOTE-xxx.excalidraw に保存する */
export default function NoteCanvas({
  id,
  onState,
  onSaved,
}: {
  id: string;
  onState: (s: SaveState) => void;
  /** 保存してノートの更新日時が進んだとき */
  onSaved: (updated: string) => void;
}) {
  const app = useApp();
  const [initial, setInitial] = useState<ExcalidrawInitialDataState | null>();
  const [error, setError] = useState<string>();
  const latest = useRef<Scene | null>(null);
  const savedVersion = useRef<string>("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    api.getDrawing(id).then(
      ({ drawing }) => {
        const data = drawing
          ? ({
              elements: drawing.elements,
              appState: drawing.appState,
              files: drawing.files,
              scrollToContent: true,
            } as ExcalidrawInitialDataState)
          : { elements: [], scrollToContent: true };
        savedVersion.current = versionOf((data.elements ?? []) as readonly unknown[], (data.files ?? {}) as BinaryFiles);
        setInitial(data);
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);

  async function save() {
    const scene = latest.current;
    if (!scene) return;
    const version = versionOf(scene.elements, scene.files);
    if (version === savedVersion.current) {
      onStateRef.current("saved");
      return;
    }
    onStateRef.current("saving");
    try {
      const r = await api.saveDrawing(id, {
        elements: scene.elements,
        appState: { viewBackgroundColor: scene.appState.viewBackgroundColor },
        files: scene.files as Record<string, unknown>,
      });
      savedVersion.current = version;
      onSavedRef.current(r.value.updated);
      // 保存中にさらに描いていたら、続けて保存する
      if (latest.current && versionOf(latest.current.elements, latest.current.files) !== version) schedule();
      else onStateRef.current("saved");
    } catch (e) {
      onStateRef.current("error");
      app.notify((e as Error).message, "error");
    }
  }

  function schedule() {
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY);
  }

  // 画面を離れるときは待たずに保存する
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      void save();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );

  if (error) return <p className="error">{error}</p>;
  if (initial === undefined) return <div className="canvas-loading quiet">絵を読み込んでいます…</div>;

  return (
    <div className="canvas-host">
      <Excalidraw
        initialData={initial}
        langCode="ja-JP"
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true } } }}
        onChange={(elements, appState, files) => {
          latest.current = { elements, appState, files };
          // 拡大やスクロールだけでは保存しない
          if (versionOf(elements, files) === savedVersion.current) return;
          onStateRef.current("dirty");
          schedule();
        }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
    </div>
  );
}

function versionOf(elements: readonly unknown[], files: BinaryFiles): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return `${getSceneVersion(elements as any)}:${elements.length}:${Object.keys(files).sort().join(",")}`;
}
