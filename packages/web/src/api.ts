export const KINDS = ["idea", "requirement", "design", "task", "test", "improvement", "milestone", "note"] as const;
export type Kind = (typeof KINDS)[number];
/** 開発の6工程（上のナビに並べるもの）。マイルストーンはスケジュール画面、ノートはノート画面で扱う */
export const STAGES = ["idea", "requirement", "design", "task", "test", "improvement"] as const satisfies readonly Kind[];
export type Stage = (typeof STAGES)[number];
export type Priority = "must" | "should" | "could";

export interface KindInfo {
  prefix: string;
  dir: string;
  label: string;
  statuses: string[];
  statusLabels: Record<string, string>;
  closed: string[];
}

export interface Summary {
  id: string;
  kind: Kind;
  title: string;
  status: string;
  priority?: Priority;
  tags: string[];
  links: string[];
  issue?: string;
  start?: string;
  due?: string;
  created: string;
  updated: string;
}

export interface Artifact extends Summary {
  body: string;
}

export interface GitInfo {
  committed: boolean;
  hash?: string;
  warning?: string;
}

export interface Write<T> {
  value: T;
  git: GitInfo;
}

export interface Meta {
  name: string;
  root: string;
  initialized: boolean;
  kinds: Record<Kind, KindInfo>;
}

export interface TraceNode extends Summary {
  depth: number;
}

export interface Trace {
  root: Summary;
  upstream: TraceNode[];
  downstream: TraceNode[];
  missing: string[];
}

export interface NextTask {
  task: Artifact;
  context: Artifact[];
  tests: Summary[];
  reason: string;
}

export interface Overview {
  name: string;
  counts: Record<Kind, Record<string, number>>;
  recent: Summary[];
  nextTask: { id: string; title: string; status: string } | null;
  deadlines: Deadlines;
  /** 作業中のタスク */
  doing: Summary[];
  /** 未実施・NG のテスト（NG が先） */
  testsToCheck: Summary[];
  /** 達成していないマイルストーン（予定日の近い順） */
  milestones: MilestoneProgress[];
}

export interface ScheduleItem extends Summary {
  closed: boolean;
  overdue: boolean;
  daysLeft?: number;
  milestone?: string;
}

export interface MilestoneProgress extends ScheduleItem {
  tasks: { total: number; done: number };
}

export interface Deadlines {
  today: string;
  overdue: ScheduleItem[];
  soon: ScheduleItem[];
}

export interface Schedule extends Deadlines {
  items: ScheduleItem[];
  milestones: MilestoneProgress[];
  unscheduled: Summary[];
}

export interface HistoryEntry {
  hash: string;
  date: string;
  author: string;
  message: string;
  files: string[];
}

/** ノートの手描き（Excalidraw の .excalidraw 形式） */
export interface Drawing {
  type: "excalidraw";
  elements: readonly unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { error, code } = data as { error?: string; code?: string };
    throw new ApiError(error ?? `エラー（${res.status}）`, res.status, code);
  }
  return data as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  meta: () => request<Meta>("/meta"),
  init: (name?: string) => request<Write<unknown>>("/init", json("POST", { name })),
  overview: () => request<Overview>("/overview"),
  list: (params: { kind?: Kind; status?: string; q?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
    return request<Summary[]>(`/artifacts?${qs}`);
  },
  get: (id: string) => request<Artifact>(`/artifacts/${id}`),
  create: (input: {
    kind: Kind;
    title: string;
    body?: string;
    status?: string;
    priority?: Priority;
    links?: string[];
    tags?: string[];
    start?: string;
    due?: string;
  }) => request<Write<Artifact>>("/artifacts", json("POST", input)),
  update: (id: string, patch: Record<string, unknown>) =>
    request<Write<Artifact>>(`/artifacts/${id}`, json("PATCH", patch)),
  remove: (id: string) => request<Write<{ id: string; unlinked: string[] }>>(`/artifacts/${id}`, json("DELETE")),
  trace: (id: string) => request<Trace>(`/artifacts/${id}/trace`),
  schedule: (range: { from?: string; to?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v) as [string, string][]);
    return request<Schedule>(`/schedule?${qs}`);
  },
  nextTask: () => request<NextTask | null>("/next-task"),
  requirementFromIdea: (id: string) => request<Write<Artifact>>(`/ideas/${id}/requirement`, json("POST")),
  testsFromRequirement: (id: string) => request<Write<Artifact[]>>(`/requirements/${id}/tests`, json("POST")),
  issueFromImprovement: (id: string) =>
    request<Write<Artifact> & { url?: string }>(`/improvements/${id}/issue`, json("POST", {})),
  getDrawing: (id: string) => request<{ drawing: Drawing | null }>(`/notes/${id}/drawing`),
  saveDrawing: (id: string, drawing: Pick<Drawing, "elements" | "appState" | "files">) =>
    request<Write<{ id: string; updated: string }>>(`/notes/${id}/drawing`, json("PUT", drawing)),
  history: () => request<HistoryEntry[]>("/history?limit=80"),
  restore: (id: string, commit: string) => request<Write<Artifact>>(`/artifacts/${id}/restore`, json("POST", { commit })),
};

export function kindOf(id: string): Kind | undefined {
  const prefix = id.split("-")[0];
  return (
    {
      IDEA: "idea",
      REQ: "requirement",
      ARCH: "design",
      TASK: "task",
      TEST: "test",
      IMP: "improvement",
      MS: "milestone",
      NOTE: "note",
    } as const
  )[
    prefix as "IDEA"
  ];
}
