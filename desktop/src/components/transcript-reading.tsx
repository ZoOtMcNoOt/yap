import { MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { indexTranscriptMatches, normalizeHistorySearchText } from "@/components/history/history-search";
import { Button } from "@/components/ui/button";

function MatchArrow({ down = false }: { down?: boolean }) {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 16 16">
      <path
        d={down ? "M3.5 6 8 10.5 12.5 6" : "M3.5 10 8 5.5 12.5 10"}
        stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5"
      />
    </svg>
  );
}

export function TranscriptReading({ children, searchQuery, singleSpeaker, text }: {
  children?: ReactNode;
  searchQuery?: string;
  singleSpeaker: boolean;
  text: string;
}) {
  const matches = useMemo(
    () => indexTranscriptMatches(text, normalizeHistorySearchText(searchQuery ?? "")),
    [searchQuery, text],
  );
  const [index, setIndex] = useState(0);
  const [showSpeakers, setShowSpeakers] = useState(false);
  const activeIndex = Math.min(index, matches.count - 1);
  const match = useMemo(() => matches.at(activeIndex), [matches, activeIndex]);
  const showTurns = Boolean(children && (!match || showSpeakers));
  const activeMark = useRef<HTMLElement>(null);
  const turns = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!match) return;
    if (showTurns) turns.current?.scrollIntoView({ block: "start" });
    else activeMark.current?.scrollIntoView({ block: "center" });
  }, [match, showTurns]);

  return (
    <>
      {match && (
        <div className="passage-tools sticky top-2 z-10 mb-4 ml-auto flex w-fit max-w-full items-center gap-1 rounded-xl border px-1.5 py-1 text-xs" role="group" aria-label="Transcript search matches">
          <MagnifyingGlass aria-hidden="true" className="ml-1 size-4 shrink-0 text-primary" />
          <span className="max-w-48 min-w-0 truncate px-1 font-medium" title={searchQuery}>
            {searchQuery}
          </span>
          {children && (
            <Button className="shrink-0" size="xs" type="button" variant="secondary" onClick={() => setShowSpeakers(!showTurns)}>
              {showTurns ? "Back to match" : "Speaker turns"}
            </Button>
          )}
          {!showTurns && (
            <>
              <span className="shrink-0 border-l px-2 tabular-nums text-muted-foreground" role="status">
                <span className="sr-only">Match </span>{activeIndex + 1} of {matches.count}
              </span>
              {matches.count > 1 && (
                <>
                  <Button
                    aria-label="Previous match"
                    className="size-9 motion-reduce:active:scale-100"
                    onClick={() => setIndex((activeIndex - 1 + matches.count) % matches.count)}
                    size="icon-sm"
                    title="Previous match"
                    type="button"
                    variant="ghost"
                  >
                    <MatchArrow />
                  </Button>
                  <Button
                    aria-label="Next match"
                    className="size-9 motion-reduce:active:scale-100"
                    onClick={() => setIndex((activeIndex + 1) % matches.count)}
                    size="icon-sm"
                    title="Next match"
                    type="button"
                    variant="ghost"
                  >
                    <MatchArrow down />
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      )}
      {showTurns ? (
        <div className={match ? "scroll-mt-14 [&_section]:scroll-mt-14" : undefined} ref={turns}>{children}</div>
      ) : (
        <pre
          aria-label="Transcript text"
          role="region"
          className="whitespace-pre-wrap wrap-anywhere font-sans text-[15px] leading-7 text-foreground"
          data-testid={singleSpeaker ? "single-speaker-transcript" : undefined}
        >
          {match ? (
            <>
              {text.slice(0, match.start)}
              <mark className="passage-match passage-match-current" ref={activeMark}>{text.slice(match.start, match.end)}</mark>
              {text.slice(match.end)}
            </>
          ) : text}
        </pre>
      )}
    </>
  );
}
