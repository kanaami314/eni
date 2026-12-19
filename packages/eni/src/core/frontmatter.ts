import YAML from "yaml";
import type { Artifact } from "./types.js";
import { EniError, kindFromId } from "./types.js";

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
  if (a.tags.length) meta.tags = a.tags;
  meta.links = a.links;
  if (a.issue) meta.issue = a.issue;
  meta.created = a.created;
  meta.updated = a.updated;
  const yaml = YAML.stringify(meta, { lineWidth: 0 }).trimEnd();
  const body = a.body.replace(/\s+$/, "");
  return `${FENCE}\n${yaml}\n${FENCE}\n${body ? `\n${body}\n` : ""}`;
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
    created: toDate(meta.created),
    updated: toDate(meta.updated ?? meta.created),
    body: body.replace(/\s+$/, ""),
  };
}
