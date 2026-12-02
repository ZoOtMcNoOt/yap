import { diffArrays } from "diff";
import { useMemo } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";

type Change = { value: string; added?: boolean; removed?: boolean };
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
          changes.push(...spelling.map(part => ({ ...part, value: part.value.join("") })));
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

export function TranscriptCorrectionPreview({
  corrected,
  original,
  correctedTitle = "Corrected",
}: {
  corrected?: string;
  original?: string;
  correctedTitle?: string;
}) {
  const changes = useMemo(
    () => original !== undefined && corrected !== undefined ? visibleTranscriptChanges(original, corrected) : undefined,
    [original, corrected],
  );
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border bg-[var(--surface-transcript)]">
      {original !== undefined && corrected !== undefined && !changes && (
        <p className="border-b p-3 text-sm text-muted-foreground">
          Showing both full texts without change highlights.
        </p>
      )}
      <div className="lg:grid lg:auto-cols-fr lg:grid-flow-col lg:divide-x">
        <PreviewColumn empty="No transcript selected." title="Original">
          {changes ? changes.map((part, index) => {
            if (part.added) return null;
            return part.removed
              ? <del key={index} className="rounded bg-destructive/15 text-foreground" title="Removed text">{part.value}</del>
              : part.value;
          }) : original}
        </PreviewColumn>
        {corrected !== undefined && (
          <PreviewColumn title={correctedTitle}>
            {changes ? changes.map((part, index) => {
              if (part.removed) return null;
              return part.added
                ? <ins key={index} className="rounded bg-accent text-accent-foreground underline decoration-2 underline-offset-4" title="Added text">{part.value}</ins>
                : part.value;
            }) : corrected}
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
