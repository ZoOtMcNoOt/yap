import type { ServerConnectionSnapshot } from "@/server";

const retryClock = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });

export function serverRetryTime({ state, retryAtMs }: Pick<ServerConnectionSnapshot, "state" | "retryAtMs">) {
  if (state !== "retrying" || retryAtMs == null) return undefined;
  const time = new Date(retryAtMs);
  return Number.isFinite(time.getTime()) ? retryClock.format(time) : undefined;
}

function localDayKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function historyEntryTime(entry: { createdAt: string }) {
  const time = Date.parse(entry.createdAt);
  return Number.isFinite(time) ? time : 0;
}

export function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export type HistoryDayGroup<T> = {
  key: string;
  label: string;
  rows: { entry: T; time: string }[];
};

export function currentHistoryCalendar() {
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return { today: localDayKey(now), yesterday: localDayKey(yesterday), locale, timeZone };
}

export function groupHistoryByDay<T extends { createdAt: string }>(entries: T[], calendar = currentHistoryCalendar()) {
  const sorted = [...entries].sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
  const groups = new Map<string, HistoryDayGroup<T>>();
  const dayLabels = new Map([
    [calendar.today, "Today"],
    [calendar.yesterday, "Yesterday"],
    ["unknown", "Earlier"],
  ]);
  const dayFormat = new Intl.DateTimeFormat(calendar.locale, {
    timeZone: calendar.timeZone, weekday: "long", month: "short", day: "numeric",
  });
  const timeFormat = new Intl.DateTimeFormat(calendar.locale, { timeZone: calendar.timeZone, hour: "numeric", minute: "2-digit" });

  for (const entry of sorted) {
    const date = new Date(entry.createdAt);
    const valid = !Number.isNaN(date.getTime());
    const key = valid ? localDayKey(date) : "unknown";
    let group = groups.get(key);
    if (!group) {
      group = { key, label: dayLabels.get(key) ?? dayFormat.format(date), rows: [] };
      groups.set(key, group);
    }
    group.rows.push({ entry, time: valid ? timeFormat.format(date) : "Saved" });
  }
  return [...groups.values()];
}
