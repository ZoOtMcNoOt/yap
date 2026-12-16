import type { RecordingPassages } from "@/knowledge-connections";
import { Quotes } from "@phosphor-icons/react/Quotes";
import { MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { indexTranscriptMatches, normalizeHistorySearchText } from "@/components/history/history-search";
import { speakerTurnAtPassage, type SpeakerTranscriptTurn, type SpeakerTurnMatch } from "@/lib/speaker-transcript";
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

export type TranscriptFindPlace = { text: string; draft?: string; libraryQuery?: string; occurrence: number };
export type TranscriptFindVisit = { citedPassages?: RecordingPassages; initial?: TranscriptFindPlace; current: RefObject<TranscriptFindPlace | undefined> };

async function transcriptDigest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

// The reviewed body counts Unicode code points. Only translate its position
// into UTF-16 indices after verifying the entire opened transcript.
function useCitation(text: string, passages: RecordingPassages | undefined, source: number | undefined) {
  const item = passages?.items.find(item => item.source === (source ?? passages.selected));
  const expected = passages?.transcriptSha256;
  const [checked, setChecked] = useState<{ text: string; digest: string | null }>();
  useEffect(() => {
    if (!expected) return;
    let current = true;
    void transcriptDigest(text).catch(() => null).then(digest => {
      if (current) setChecked({ text, digest });
    });
    return () => { current = false; };
  }, [expected, text]);

  return useMemo(() => {
    if (!item?.text || !passages) return;
    if (expected && checked?.text !== text) return { notice: "Checking passage…" };
    if (expected && checked?.digest === expected) {
      let remaining = item.charStart - passages.transcriptCharStart;
      let start = 0;
      for (const point of text) {
        if (remaining <= 0) break;
        start += point.length;
        remaining--;
      }
      if (remaining === 0 && text.startsWith(item.text, start)) {
        return { range: { start, end: start + item.text.length } };
      }
    }
    const first = text.indexOf(item.text);
    if (first < 0) return { notice: "No exact match for this passage." };
    if (text.indexOf(item.text, first + 1) >= 0) return { notice: "This passage appears more than once." };
    return { notice: "Could not verify the cited position." };
  }, [checked, expected, item, passages, text]);
}

export function TranscriptReading({ children, findVisit, isMac, searchQuery, singleSpeaker, speakerTurns, onShowSpeakerPage, onSeekOriginal, text }: {
  children?: (match?: SpeakerTurnMatch) => ReactNode;
  speakerTurns?: SpeakerTranscriptTurn[];
  onShowSpeakerPage: (index: number) => void;
  onSeekOriginal?: (offset: number, button: HTMLButtonElement) => Promise<void>;
  findVisit?: TranscriptFindVisit;
  isMac: boolean;
  searchQuery?: string;
  singleSpeaker: boolean;
  text: string;
}) {
  const initial = findVisit?.initial?.text === text ? findVisit.initial : undefined;
  const [draft, setDraft] = useState<string | undefined>(initial?.draft);
  const libraryQuery = initial?.libraryQuery ?? searchQuery;
  const query = draft ?? libraryQuery ?? "";
  const passages = findVisit?.citedPassages;
  const [source, setSource] = useState(passages?.selected);
  // A citation temporarily takes over the highlight. Keep the query and its index local to this reader.
  const citation = useCitation(text, passages, source);
  const showingSource = source !== undefined && citation !== undefined;
  const canResume = showingSource && Boolean(draft?.trim());
  const matches = useMemo(
    () => indexTranscriptMatches(text, normalizeHistorySearchText(query.trim())),
    [query, text],
  );
  const [index, setIndex] = useState(initial?.occurrence ?? 0);
  const [speakerView, setSpeakerView] = useState<{ text: string; query: string; match?: SpeakerTurnMatch }>();
  const activeIndex = Math.min(index, matches.count - 1);
  const searchMatch = useMemo(() => matches.at(activeIndex), [matches, activeIndex]);
  const match = showingSource ? citation.range : searchMatch;
  const finding = Boolean(match || (!showingSource && draft?.trim()));
  const activeSpeakerView = speakerView?.text === text && speakerView.query === query ? speakerView : undefined;
  const showTurns = Boolean(children && (!finding || activeSpeakerView));
  const findInput = useRef<HTMLInputElement>(null);
  const activeMark = useRef<HTMLElement>(null);
  const turns = useRef<HTMLDivElement>(null);

  const currentVisit = findVisit?.current;
  useLayoutEffect(() => {
    if (!currentVisit) return;
    currentVisit.current = !showTurns && finding
      ? { text, draft, libraryQuery, occurrence: Math.max(0, activeIndex) }
      : undefined;
    return () => { currentVisit.current = undefined; };
  }, [activeIndex, currentVisit, draft, finding, libraryQuery, showTurns, text]);

  useEffect(() => {
    const input = findInput.current;
    const scope = input?.closest<HTMLElement>('[role="dialog"]') ?? input?.closest<HTMLElement>('[data-slot="card"]');
    if (!input || !scope) return;
    const focusFind = (event: KeyboardEvent) => {
      const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
        || !modifier || event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    scope.addEventListener("keydown", focusFind);
    return () => scope.removeEventListener("keydown", focusFind);
  }, [isMac]);

  useLayoutEffect(() => {
    if (!match) return;
    if (showTurns) {
      const section = turns.current?.querySelector<HTMLElement>('section[aria-current="true"]');
      section?.focus({ preventScroll: true });
      (section ?? turns.current)?.scrollIntoView({ block: "start" });
      // A long speaker turn can put the matching words below its heading.
      section?.querySelector("mark")?.scrollIntoView({ block: "nearest" });
    } else activeMark.current?.scrollIntoView({ block: showingSource ? "start" : "center" });
  }, [showingSource, match, showTurns]);

  function resumeFind() {
    setSource(undefined);
    setSpeakerView(undefined);
    findInput.current?.focus({ preventScroll: true });
  }

  function updateQuery(value: string) {
    setSource(undefined);
    setDraft(value);
    setIndex(0);
    setSpeakerView(undefined);
  }

  function step(direction: number) {
    if (!matches.count) return;
    setSpeakerView(undefined);
    setIndex((activeIndex + direction + matches.count) % matches.count);
  }

  return (
    <>
      <div
        aria-label={finding ? "Transcript search matches" : "Transcript search"}
        className="sticky top-0 z-10 mb-4 flex flex-wrap items-center gap-1 border-b bg-[var(--surface-transcript)] py-1.5 text-xs"
        role={finding ? "group" : "search"}
      >
        <label className="flex min-w-0 flex-[1_1_10rem] has-[input:not(:placeholder-shown)]:basis-28 items-center gap-1.5 rounded-md bg-muted px-2 focus-within:ring-2 focus-within:ring-ring">
          <MagnifyingGlass aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            aria-keyshortcuts={isMac ? "Meta+F" : "Control+F"}
            aria-label="Find in transcript"
            autoComplete="off"
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            onChange={(event) => updateQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                if (canResume) resumeFind();
                else step(event.shiftKey ? -1 : 1);
              } else if (event.key === "Escape" && event.currentTarget.value) {
                event.preventDefault();
                event.stopPropagation();
                updateQuery("");
              }
            }}
            placeholder="Find in transcript"
            ref={findInput}
            spellCheck={false}
            type="search"
            value={draft ?? (match ? query : "")}
          />
        </label>
        {match && onSeekOriginal && (
          <Button key={match.start} className="shrink-0" size="xs" type="button" variant="secondary"
            onClick={event => void onSeekOriginal(match.start, event.currentTarget)}>
            Go to audio
          </Button>
        )}
        {match && children && (
          <Button className="shrink-0" size="xs" type="button" variant="secondary" onClick={() => {
            if (showTurns) {
              setSpeakerView(undefined);
            } else {
              const target = speakerTurns && speakerTurnAtPassage(text, speakerTurns, match);
              if (target) onShowSpeakerPage(target.page);
              setSpeakerView({ text, query, match: target });
            }
          }}>
            {showTurns ? "Back to match" : "Speaker turns"}
          </Button>
        )}
        {canResume && (
          <Button size="xs" type="button" variant="secondary" onClick={resumeFind}>
            Resume Find
            {searchMatch && <span className="sr-only"> at match {activeIndex + 1} of {matches.count}</span>}
          </Button>
        )}
        {finding && !showTurns && !showingSource && (
          <div className="flex shrink-0 items-center gap-1">
            <span className="shrink-0 border-l px-2 tabular-nums text-muted-foreground" role="status">
              {match ? <><span className="sr-only">Match </span>{activeIndex + 1} of {matches.count}</> : "No matches"}
            </span>
            {matches.count > 1 && (
              <>
                <Button
                  aria-label="Previous match"
                  className="size-9 motion-reduce:active:scale-100"
                  onClick={() => step(-1)}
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
                  onClick={() => step(1)}
                  size="icon-sm"
                  title="Next match"
                  type="button"
                  variant="ghost"
                >
                  <MatchArrow down />
                </Button>
              </>
            )}
          </div>
        )}
        {passages && (passages.items.length > 1 || citation?.range) && (
          <div role="group" aria-label="Cited passages in this recording" className="flex flex-wrap gap-1">
            {passages.items.map(item => {
              const active = source === item.source && !showTurns;
              return (
                <Button
                  key={item.source}
                  aria-pressed={active}
                  size="xs"
                  type="button"
                  variant={active ? "default" : "outline"}
                  onClick={() => {
                    setSource(item.source);
                    setSpeakerView(undefined);
                    if (active) activeMark.current?.scrollIntoView({ block: "start" });
                  }}
                >
                  <Quotes aria-hidden="true" />
                  {passages.items.length === 1 ? "Cited passage" : `Source ${item.source}`}
                </Button>
              );
            })}
          </div>
        )}
        {showingSource && citation.notice && (
          <span className="px-2 text-muted-foreground" role="status">{citation.notice}</span>
        )}
      </div>
      {showTurns ? (
        <div className="scroll-mt-14 [&_section]:scroll-mt-14" ref={turns}>{children?.(activeSpeakerView?.match)}</div>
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
              <mark
                className={`passage-match passage-match-current${showingSource ? " scroll-mt-27" : " scroll-mt-14"}`}
                ref={activeMark}
              >{text.slice(match.start, match.end)}</mark>
              {text.slice(match.end)}
            </>
          ) : text}
        </pre>
      )}
    </>
  );
}
