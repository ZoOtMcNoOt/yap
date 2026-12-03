import type { TranscriptHistoryEntry } from "@/history-model";
import { isNativeLiveTranscriptHistoryEntry } from "@/native-history";
import type { currentHistoryCalendar } from "@/lib/display-format";

type Calendar = Pick<ReturnType<typeof currentHistoryCalendar>, "locale" | "timeZone">;

export function localCaptureTitles(entries: TranscriptHistoryEntry[], { locale, timeZone }: Calendar) {
  const time: Intl.DateTimeFormatOptions = { timeZone, hour: "numeric", minute: "2-digit", second: "2-digit" };
  const preciseTime = { ...time, fractionalSecondDigits: 3 };
  const clock = new Intl.DateTimeFormat(locale, time);
  const preciseClock = new Intl.DateTimeFormat(locale, preciseTime);
  const day = new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "short" });
  const seconds = new Map<string, TranscriptHistoryEntry[]>();
  const titles = new Map<string, string>();

  for (const entry of entries) {
    if (!isNativeLiveTranscriptHistoryEntry(entry) || entry.name !== `live-${entry.sessionId}`) continue;
    const date = Date.parse(entry.createdAt);
    const key = Number.isFinite(date) ? `${day.format(date)} ${clock.format(date)}` : "";
    const group = seconds.get(key);
    if (group) group.push(entry);
    else seconds.set(key, [entry]);
  }
  for (const [key, entriesAtSecond] of seconds) {
    const formatter = entriesAtSecond.length === 1 ? clock : preciseClock;
    const labels = new Map<string, TranscriptHistoryEntry[]>();
    for (const entry of entriesAtSecond) {
      const label = key ? `${formatter.format(Date.parse(entry.createdAt))} · Recording` : "Recording · Time unavailable";
      const group = labels.get(label);
      if (group) group.push(entry);
      else labels.set(label, [entry]);
    }
    for (const [label, matches] of labels) {
      if (matches.length === 1) {
        titles.set(matches[0].outputPath, label);
        continue;
      }
      // A clock cannot distinguish simultaneous commits or a repeated local hour.
      // Use the shortest distinguishing portion of their actual recording IDs.
      const ids = [...new Set(matches.map((entry) => entry.sessionId!))];
      let length = 4;
      while (new Set(ids.map((id) => id.slice(-length))).size < ids.length) length += 4;
      for (const entry of matches) titles.set(entry.outputPath, `${label} · ${entry.sessionId!.slice(-length)}`);
    }
  }
  return titles;
}
