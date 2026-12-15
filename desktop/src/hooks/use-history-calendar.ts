import { useEffect, useState } from "react";

import { currentHistoryCalendar } from "@/lib/display-format";

export function useHistoryCalendar() {
  const [calendar, setCalendar] = useState(currentHistoryCalendar);
  useEffect(() => {
    function updateCalendar() {
      const next = currentHistoryCalendar();
      setCalendar((previous) => previous.today === next.today && previous.timeZone === next.timeZone
        && previous.locale === next.locale ? previous : next);
    }
    let timer: number;
    function tick() {
      updateCalendar();
      timer = window.setTimeout(tick, 60_000 - Date.now() % 60_000);
    }
    tick();
    window.addEventListener("focus", updateCalendar);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", updateCalendar);
    };
  }, []);
  return calendar;
}
