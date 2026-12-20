/**
 * ローカルで動く API を、ブラウザ経由の他サイトからの操作（CSRF）と
 * DNS リバインディングから守るための判定。HTTP の枠組みに依存しない純粋な関数にしている。
 */

/** 既定で受け付けるホスト名（ループバックのみ） */
export const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "::1"] as const;

/** 状態を変えないメソッド。これ以外は Origin を確かめる */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface RequestInfo {
  method: string;
  /** Host ヘッダー（なければリクエスト URL のホスト部分） */
  host: string | undefined;
  origin?: string | null;
  /** Sec-Fetch-Site ヘッダー */
  fetchSite?: string | null;
}

export type GuardResult = { ok: true } | { ok: false; reason: string };

/** "localhost:4000" や "[::1]:4000"、"::1" からホスト名だけを取り出す（小文字） */
export function hostnameOf(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end === -1 ? h.slice(1) : h.slice(1, end);
  }
  // コロンが2つ以上なら角括弧なしの IPv6 アドレス
  if (h.split(":").length > 2) return h;
  const i = h.indexOf(":");
  return i === -1 ? h : h.slice(0, i);
}

/** 受け付けるホスト名の一覧を作る。0.0.0.0 などの全アドレス指定は名前として加えない */
export function allowedHostsFor(listenHost?: string, extra: string[] = []): string[] {
  const set = new Set<string>(LOOPBACK_HOSTS);
  for (const h of [listenHost ?? "", ...extra]) {
    const name = hostnameOf(h);
    if (name && name !== "0.0.0.0" && name !== "::") set.add(name);
  }
  return [...set];
}

/** リクエストを受け付けてよいかを判定する */
export function checkLocalRequest(req: RequestInfo, allowedHosts: readonly string[]): GuardResult {
  if (!req.host) return { ok: false, reason: "Host ヘッダーがありません" };
  const hostname = hostnameOf(req.host);
  if (!allowedHosts.includes(hostname)) {
    return {
      ok: false,
      reason: `許可されていないホストからのアクセスです: ${hostname}（ENI_ALLOWED_HOSTS で追加できます）`,
    };
  }
  if (SAFE_METHODS.has(req.method.toUpperCase())) return { ok: true };

  if (req.origin) {
    let originHost: string;
    try {
      originHost = new URL(req.origin).host.toLowerCase();
    } catch {
      return { ok: false, reason: `Origin の形式が正しくありません: ${req.origin}` };
    }
    if (originHost !== req.host.trim().toLowerCase()) {
      return { ok: false, reason: `別のサイトからの書き込みは受け付けません: ${req.origin}` };
    }
    return { ok: true };
  }
  // Origin のないブラウザからのリクエストは Sec-Fetch-Site で判定する。curl や CLI はどちらも付かないので通す
  if (req.fetchSite && req.fetchSite !== "same-origin" && req.fetchSite !== "none") {
    return { ok: false, reason: "別のサイトからの書き込みは受け付けません" };
  }
  return { ok: true };
}
