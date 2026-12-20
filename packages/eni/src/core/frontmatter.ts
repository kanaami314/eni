import YAML from "yaml";
import type { Artifact } from "./types.js";
import { EniError, isValidDate, kindFromId } from "./types.js";

const FENCE = "---";

/** 成果物をファイル内容（YAML front matter + Markdown 本文）に変換する */
export function serialize(a: Artifact): string {
  const meta: Record<string, unknown> = {
    id: a.id,
    kind: a.kind,
    title: a.title,
    status: a.status,
  };
  if (a.priority) meta.priority = a.priority;
  if (a.start) meta.start = a.start;
  if (a.due) meta.due = a.due;
  if (a.tags.length) meta.tags = a.tags;
  meta.links = a.links;
  if (a.issue) meta.issue = a.issue;
  meta.created = a.created;
  meta.updated = a.updated;
  const yaml = YAML.stringify(meta, { lineWidth: 0 }).trimEnd();
  const body = a.body.replace(/\s+$/, "");
  return `${FENCE}\n${yaml}\n${FENCE}\n${body ? `\n${body}\n` : ""}`;
}

/** 日付を YYYY-MM-DD にそろえる。手で書いた 2026-1-5 や日時も受け付け、読めないものは捨てる */
function toDay(v: unknown): string | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString().slice(0, 10);
  if (typeof v !== "string") return undefined;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v.trim());
  if (!m) return undefined;
  const day = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return isValidDate(day) ? day : undefined;
}

/** ファイル内容を成果物に変換する。手で編集されたファイルにも寛容に対応する */
export function parse(text: string, fallbackId?: string): Artifact {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let meta: Record<string, unknown> = {};
  let body = normalized;
  if (normalized.startsWith(`${FENCE}\n`)) {
    const end = normalized.indexOf(`\n${FENCE}`, FENCE.length);
    if (end === -1) throw new EniError("front matter が閉じられていません");
    const raw = normalized.slice(FENCE.length + 1, end);
    meta = (YAML.parse(raw) as Record<string, unknown>) ?? {};
    body = normalized.slice(end + FENCE.length + 1).replace(/^\n+/, "");
  }
  const id = String(meta.id ?? fallbackId ?? "");
  if (!id) throw new EniError("id がありません");
  const kind = kindFromId(id);
  const toList = (v: unknown): string[] =>
    Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : [];
  const toDate = (v: unknown): string =>
    v instanceof Date ? v.toISOString() : typeof v === "string" ? v : new Date(0).toISOString();
  return {
    id,
    kind,
    title: String(meta.title ?? id),
    status: String(meta.status ?? ""),
    priority: meta.priority ? (String(meta.priority) as Artifact["priority"]) : undefined,
    tags: toList(meta.tags),
    links: toList(meta.links),
    issue: meta.issue ? String(meta.issue) : undefined,
    start: toDay(meta.start),
    due: toDay(meta.due),
    created: toDate(meta.created),
    updated: toDate(meta.updated ?? meta.created),
    body: body.replace(/\s+$/, ""),
  };
}
