import { CaretDown } from "@phosphor-icons/react/CaretDown";
import { CaretUp } from "@phosphor-icons/react/CaretUp";
import { diffArrays } from "diff";
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";

type Change = { value: string; added?: boolean; removed?: boolean; spelling?: boolean };
const maxComparedLength = 64_000;
const wordSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;
const graphemeSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;

function segments(text: string, segmenter: Intl.Segmenter) {
  const tokens: string[] = [];
  for (const part of segmenter.segment(text)) {
    if (tokens.length === 16_384) return;
    tokens.push(part.segment);
  }
  return tokens;
}

// For long recordings, exclude equal context only at word boundaries in both texts.
function commonContext(original: string, corrected: string, segmenter: Intl.Segmenter) {
  const limit = Math.min(original.length, corrected.length);
  let prefix = 0;
  while (prefix < limit && original.charCodeAt(prefix) === corrected.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    original.charCodeAt(original.length - suffix - 1) === corrected.charCodeAt(corrected.length - suffix - 1)
  ) {
    suffix++;
  }
  if (original.length + corrected.length - 2 * (prefix + suffix) > maxComparedLength) return;
  const left = segmenter.segment(original);
  const right = segmenter.segment(corrected);
  if (prefix) {
    const from = left.containing(prefix - 1)!.index;
    prefix = from === right.containing(prefix - 1)!.index ? from : 0;
  }
  if (suffix) {
    const from = left.containing(original.length - suffix)!;
    const to = right.containing(corrected.length - suffix)!;
    const tail = original.length - from.index - from.segment.length;
    suffix = tail === corrected.length - to.index - to.segment.length ? tail : 0;
  }
  return { prefix, suffix };
}

export function visibleTranscriptChanges(original: string, corrected: string): Change[] | undefined {
  if (original === corrected) return [{ value: original }];
  if (!original) return [{ value: corrected, added: true }];
  if (!corrected) return [{ value: original, removed: true }];
  if (!wordSegmenter || !graphemeSegmenter) return;
  // Bound tokenization and edit distance separately for unrelated revisions.
  const context = original.length + corrected.length > maxComparedLength
    ? commonContext(original, corrected, wordSegmenter)
    : { prefix: 0, suffix: 0 };
  if (!context) return;
  const { prefix, suffix } = context;
  if (original.length + corrected.length - 2 * (prefix + suffix) > maxComparedLength) return;
  const left = segments(original.slice(prefix, original.length - suffix), wordSegmenter);
  const right = segments(corrected.slice(prefix, corrected.length - suffix), wordSegmenter);
  if (!left || !right) return;
  const words = diffArrays(left, right, { maxEditLength: 128 });
  if (!words) return;

  const changes: Change[] = [];
  if (prefix) changes.push({ value: original.slice(0, prefix) });
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = words[i + 1];
    // Keep a small spelling correction inside one word as precise as its graphemes.
    if (word.removed && word.count === 1 && next?.added && next.count === 1) {
      const from = word.value[0];
      const to = next.value[0];
      if (from.length + to.length <= 256) {
        const spelling = diffArrays(
          Array.from(graphemeSegmenter.segment(from), part => part.segment),
          Array.from(graphemeSegmenter.segment(to), part => part.segment),
          { maxEditLength: 2 },
        );
        if (spelling) {
          changes.push(...spelling.map(part => ({ ...part, value: part.value.join(""), spelling: true })));
          i++;
          continue;
        }
      }
    }
    changes.push({ ...word, value: word.value.join("") });
  }
  if (suffix) changes.push({ value: original.slice(original.length - suffix) });
  return changes;
}

// Treat neighboring edits separated only by spacing as one passage. A word-level
// spelling edit remains one passage even if some of its graphemes were retained.
function reviewPassages(parts: Change[]) {
  const passages: { start: number; end: number }[] = [];
  let start = -1;
  let end = -1;
  let hasTextChange = false;
  for (let index = 0; index <= parts.length; index++) {
    const part = parts[index];
    if (!part || (!part.added && !part.removed && !part.spelling && part.value.trim())) {
      if (hasTextChange) passages.push({ start, end });
      start = -1;
      hasTextChange = false;
    } else if (part.added || part.removed) {
      if (start < 0) start = index;
      end = index;
      hasTextChange ||= Boolean(part.value.trim());
    }
  }
  return passages;
}

function excerpt(parts: Change[], side: "original" | "saved") {
  const text = parts.filter(part => side === "original" ? !part.added : !part.removed)
    .map(part => part.value).join("").trim();
  const characters = Array.from(text);
  return characters.length > 64 ? characters.slice(0, 64).join("") + "…" : text;
}

export function TranscriptCorrectionPreview({
  corrected,
  original,
  correctedTitle = "Corrected",
  savedComparison = false,
}: {
  corrected?: string;
  original?: string;
  correctedTitle?: string;
  savedComparison?: boolean;
}) {
  const changes = useMemo(
    () => original !== undefined && corrected !== undefined ? visibleTranscriptChanges(original, corrected) : undefined,
    [original, corrected],
  );
  const passages = useMemo(() => savedComparison && changes ? reviewPassages(changes) : [], [changes, savedComparison]);
  const starts = useMemo(() => new Map(passages.map(({ start }, i) => [start, i])), [passages]);
  const preview = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [current, setCurrent] = useState<number>();
  useLayoutEffect(() => {
    setCurrent(undefined);
    const element = preview.current;
    if (passages.length < 2 || !element) { setOverflowing(false); return; }
    const viewports = [...element.querySelectorAll<HTMLElement>('[data-slot="scroll-area-viewport"]')];
    const measure = () => {
      const needsScrolling = viewports.some(view => view.scrollHeight > view.clientHeight + 1);
      if (!needsScrolling && navigation.current?.contains(document.activeElement)) {
        element.focus({ preventScroll: true });
      }
      setOverflowing(needsScrolling);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const viewport of viewports) {
      observer.observe(viewport);
      const text = viewport.querySelector("pre");
      if (text) observer.observe(text);
    }
    return () => observer.disconnect();
  }, [passages]);

  const canNavigate = overflowing && passages.length > 1;
  function move(direction: number) {
    const from = current ?? (direction > 0 ? -1 : 0);
    const index = (from + direction + passages.length) % passages.length;
    setCurrent(index);
    for (const anchor of preview.current?.querySelectorAll<HTMLElement>(`[data-change-start="${index}"]`) ?? []) {
      const view = anchor.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
      if (view) view.scrollTop += anchor.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight / 3;
    }
  }
  function renderChanges(side: "original" | "saved") {
    return changes?.map((part, index) => {
      const anchor = canNavigate ? starts.get(index) : undefined;
      let text;
      if (part.added) {
        if (side === "saved") text = <ins className="rounded bg-accent text-accent-foreground underline decoration-2 underline-offset-4" title="Added text">{part.value}</ins>;
      } else if (part.removed) {
        if (side === "original") text = <del className="rounded bg-destructive/15 text-foreground" title="Removed text">{part.value}</del>;
      } else text = part.value;
      return <Fragment key={index}>{anchor !== undefined && <span aria-hidden="true" data-change-start={anchor} />}{text}</Fragment>;
    });
  }
  const passage = current !== undefined ? passages[current] : undefined;
  const selected = passage && changes ? changes.slice(passage.start, passage.end + 1) : [];
  const before = excerpt(selected, "original");
  const after = excerpt(selected, "saved");
  return (
    <div
      ref={preview}
      role={savedComparison ? "group" : undefined}
      aria-label={savedComparison ? `Compare original and ${correctedTitle.toLowerCase()}` : undefined}
      tabIndex={savedComparison ? -1 : undefined}
      className="min-w-0 overflow-hidden rounded-lg border bg-[var(--surface-transcript)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {canNavigate && (
        <div ref={navigation} className="flex items-start justify-between gap-2 border-b p-3">
          <p className="min-w-0 break-words text-sm" role="status" aria-atomic="true">
            <span className="font-medium">
              {current === undefined ? `${passages.length} changed passages` : `Change ${current + 1} of ${passages.length}`}
            </span>
            {passage && (
              <span className="block text-muted-foreground">
                {before && after ? `Original “${before}”. Saved “${after}”.`
                  : before ? `Removed “${before}”.` : `Added “${after}”.`}
              </span>
            )}
          </p>
          <div className="flex shrink-0 gap-1">
            <Button aria-label="Previous change" title="Previous change" type="button" size="icon-sm" variant="outline" onClick={() => move(-1)}>
              <CaretUp />
            </Button>
            <Button aria-label="Next change" title="Next change" type="button" size="icon-sm" variant="outline" onClick={() => move(1)}>
              <CaretDown />
            </Button>
          </div>
        </div>
      )}
      {original !== undefined && corrected !== undefined && !changes && (
        <p className="border-b p-3 text-sm text-muted-foreground">
          Showing both full texts without change highlights.
        </p>
      )}
      <div className="lg:grid lg:auto-cols-fr lg:grid-flow-col lg:divide-x">
        <PreviewColumn empty="No transcript selected." title="Original">
          {changes ? renderChanges("original") : original}
        </PreviewColumn>
        {corrected !== undefined && (
          <PreviewColumn title={correctedTitle}>
            {changes ? renderChanges("saved") : corrected}
          </PreviewColumn>
        )}
      </div>
    </div>
  );
}

function PreviewColumn({
  children,
  empty,
  title,
}: {
  children?: React.ReactNode;
  empty?: string;
  title: string;
}) {
  return (
    <div className="min-w-0">
      <div className="border-b p-3">
        <p className="text-xs font-semibold text-muted-foreground">{title}</p>
      </div>
      <ScrollArea className="max-h-[260px] lg:h-[260px] [&>[data-slot=scroll-area-viewport]]:max-h-[260px]">
        <div className="p-4">
          {children ? (
            <pre className="whitespace-pre-wrap break-words font-sans text-[15px] leading-7 text-foreground">
              {children}
            </pre>
          ) : (
            <p className="text-sm leading-6 text-muted-foreground">{empty}</p>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
