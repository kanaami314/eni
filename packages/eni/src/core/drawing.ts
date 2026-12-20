import { z } from "zod";
import { EniError } from "./types.js";

/** 手描き1ファイルの上限。貼り付けた画像も含めて大きくなりすぎないようにする */
export const MAX_DRAWING_BYTES = 20 * 1024 * 1024;

const elementSchema = z
  .object({
    id: z.string(),
    type: z.string(),
    isDeleted: z.boolean().optional(),
    text: z.string().optional(),
  })
  .passthrough();

const drawingSchema = z.object({
  elements: z.array(elementSchema),
  appState: z.record(z.string(), z.unknown()).optional(),
  files: z.record(z.string(), z.unknown()).optional(),
});

export type DrawingElement = z.infer<typeof elementSchema>;

/** ノートの手描き。Excalidraw のファイル形式（.excalidraw）に合わせる */
export interface Drawing {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: DrawingElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

/** 画面の状態のうち、ファイルに残すもの（選択中の道具やスクロール位置は残さない） */
const KEEP_APP_STATE = ["viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled"];

/** 受け取った内容を確かめ、保存する形に整える */
export function normalizeDrawing(input: unknown): Drawing {
  const parsed = drawingSchema.safeParse(input);
  if (!parsed.success) throw new EniError("手描きの形式が正しくありません（elements の配列が必要です）");
  const { elements, appState = {}, files = {} } = parsed.data;
  const keptState = Object.fromEntries(KEEP_APP_STATE.filter((k) => k in appState).map((k) => [k, appState[k]]));
  // 消した図形や、どこからも使われていない画像は残さない
  const live = elements.filter((e) => !e.isDeleted);
  const usedFiles = new Set(live.map((e) => (e as { fileId?: unknown }).fileId).filter((f): f is string => typeof f === "string"));
  const keptFiles = Object.fromEntries(Object.entries(files).filter(([k]) => usedFiles.has(k)));
  const drawing: Drawing = {
    type: "excalidraw",
    version: 2,
    source: "eni",
    elements: live,
    appState: keptState,
    files: keptFiles,
  };
  if (Buffer.byteLength(JSON.stringify(drawing)) > MAX_DRAWING_BYTES) {
    throw new EniError(`手描きが大きすぎます（上限 ${MAX_DRAWING_BYTES / 1024 / 1024} MB）。貼り付けた画像を減らしてください`);
  }
  return drawing;
}

/** 手描きの中に書かれた文字を、上から順に取り出す */
export function drawingText(drawing: Pick<Drawing, "elements">): string[] {
  return drawing.elements
    .filter((e) => !e.isDeleted && e.type === "text" && typeof e.text === "string" && e.text.trim())
    .map((e) => ({ text: e.text!.trim(), y: Number((e as { y?: unknown }).y) || 0, x: Number((e as { x?: unknown }).x) || 0 }))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((e) => e.text);
}
