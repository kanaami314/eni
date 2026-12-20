import { useEffect, useState } from "react";
import type { Deadlines, ScheduleItem } from "./api";

/** 期限の言い方（「今日まで」「あと2日」「3日遅れ」） */
export function dueText(item: { daysLeft?: number; due?: string }): string {
  const d = item.daysLeft;
  if (d === undefined) return "";
  if (d < 0) return `${-d}日遅れ`;
  if (d === 0) return "今日まで";
  if (d === 1) return "明日まで";
  return `あと${d}日`;
}

const supported = () => typeof window !== "undefined" && "Notification" in window;

/** ブラウザ通知の許可の状態。許可を求めるのはボタンを押したときだけ */
export function useNotificationPermission(): {
  permission: NotificationPermission | "unsupported";
  request: () => Promise<void>;
} {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    supported() ? Notification.permission : "unsupported",
  );
  return {
    permission,
    request: async () => {
      if (!supported()) return;
      setPermission(await Notification.requestPermission());
    },
  };
}

const storageKey = (today: string) => `eni:notified:${today}`;

/**
 * 期限切れ・期限間近をブラウザ通知で知らせる。
 * 同じものは1日に1回だけ。エニのタブが開いている間だけ働く。
 */
export function useDeadlineNotifications(deadlines: Deadlines | undefined, projectName: string): void {
  useEffect(() => {
    if (!deadlines || !supported() || Notification.permission !== "granted") return;
    const key = storageKey(deadlines.today);
    let seen: string[] = [];
    try {
      seen = JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
    } catch {
      seen = [];
    }
    const fresh = [...deadlines.overdue, ...deadlines.soon].filter((a) => !seen.includes(`${a.id}@${a.due}`));
    if (!fresh.length) return;
    const lines = fresh.slice(0, 4).map((a: ScheduleItem) => `${a.id} ${a.title}（${dueText(a)}）`);
    if (fresh.length > 4) lines.push(`ほか ${fresh.length - 4} 件`);
    const n = new Notification(`エニ：${projectName} の期限`, { body: lines.join("\n"), tag: `eni-deadlines-${projectName}` });
    n.onclick = () => {
      window.focus();
      location.hash = "/schedule";
    };
    // 古い日の記録は消す
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("eni:notified:") && k !== key) localStorage.removeItem(k);
    }
    localStorage.setItem(key, JSON.stringify([...seen, ...fresh.map((a) => `${a.id}@${a.due}`)]));
  }, [deadlines, projectName]);
}
