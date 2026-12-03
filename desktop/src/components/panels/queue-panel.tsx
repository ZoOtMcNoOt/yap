import { Trash as Trash2 } from "@phosphor-icons/react/Trash";

import { type Ref, useState } from "react";

import { StackedUpload } from "@/components/stacked-upload";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import { recordingQueueAction, type RecordingJobView, type RecordingQueueStatus } from "@/lib/recording-job";
import type { FixedBatchLanguageOption } from "@/language-preference";

function QueueClearGroup({ items, action }: { items: RecordingJobView[]; action: "cancel" | "dismiss" }) {
  const recordings = items.filter((item) => recordingQueueAction(item.status) === action);
  if (!recordings.length) return null;

  const verb = action === "cancel" ? "Cancel" : "Dismiss";
  const kind = action === "cancel" ? "recording" : "failed recording";
  const label = `${verb} ${recordings.length} ${kind}${recordings.length === 1 ? "" : "s"}`;
  return (
    <div>
      <p className="font-medium">{label}</p>
      <ul aria-label={label} className="mt-1 list-disc space-y-1 ps-5 text-muted-foreground">
        {recordings.map((item) => <li className="[overflow-wrap:anywhere]" key={item.id}>{item.name}</li>)}
      </ul>
    </div>
  );
}

export function QueuePanel({
  clearing,
  headingRef,
  onClear,
  onConfirmLanguage,
  onRemove,
  onReveal,
  onSelect,
  onRetryQueue,
  queue,
  queueStatus,
  languageOptions,
  selectedId,
}: {
  clearing: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  onClear: (items: RecordingJobView[]) => void | Promise<void>;
  onConfirmLanguage: (jobId: string, languageBcp47: string) => Promise<void>;
  onRemove: (id: string) => void | Promise<void>;
  onReveal: (path: string) => void;
  onSelect: (id: string) => void;
  onRetryQueue: () => void;
  queueStatus: RecordingQueueStatus;
  queue: RecordingJobView[];
  languageOptions: FixedBatchLanguageOption[];
  selectedId?: string;
}) {
  const [reviewed, setReviewed] = useState<RecordingJobView[] | null>(null);
  const eligible = queue.filter((item) => recordingQueueAction(item.status));
  return (
    <Card className="surface-workspace-inset h-full min-w-0 gap-0 bg-card py-0">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2 p-4 sm:p-5">
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="flex scroll-mt-4 items-center gap-2 rounded-sm text-xl font-semibold focus-visible:outline-2 focus-visible:outline-ring">
            Queue
            {queueStatus === "ready" && <Badge className="tabular-nums" variant="secondary">{queue.length}</Badge>}
          </h2>
        </div>
        <CardAction className="self-center">
          <AlertDialog open={reviewed !== null} onOpenChange={(open) => setReviewed(open ? eligible : null)}>
            <AlertDialogTrigger asChild>
              <Button disabled={queueStatus !== "ready" || clearing || !eligible.length} size="sm" type="button" variant="outline">
                <Trash2 data-icon="inline-start" />
                Clear
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
              <AlertDialogHeader>
                <AlertDialogTitle>Clear the queue?</AlertDialogTitle>
                <AlertDialogDescription>
                  Original files and saved transcripts stay available.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {reviewed && (
                <div
                  aria-label="Recordings to clear"
                  className="grid max-h-[min(14rem,35dvh)] gap-3 overflow-y-auto rounded-sm px-1 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                  role="region"
                  tabIndex={0}
                >
                  <QueueClearGroup action="cancel" items={reviewed} />
                  <QueueClearGroup action="dismiss" items={reviewed} />
                </div>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-ring"
                  disabled={queueStatus !== "ready"}
                  onClick={() => reviewed && onClear(reviewed)}
                >
                  Clear queue
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3 px-4 pb-4 sm:px-5 sm:pb-5">
        {queueStatus === "loading" && (
          <p className="text-sm text-muted-foreground" role="status">Loading recording queue…</p>
        )}
        {(queueStatus === "readError" || queueStatus === "listenError") && (
          <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
            <p>
              {queueStatus === "listenError" ? "Live queue updates are unavailable." : "The recording queue could not be loaded."}
              {queue.length > 0 && " Showing the last available recordings."}
            </p>
            <Button onClick={onRetryQueue} size="sm" type="button" variant="outline">Retry queue</Button>
          </div>
        )}
        {(queue.length > 0 || queueStatus === "ready") && (
          <StackedUpload
            items={queue}
            languageOptions={languageOptions}
            onConfirmLanguage={onConfirmLanguage}
            onRemove={onRemove}
            onReveal={onReveal}
            onSelect={onSelect}
            selectedId={selectedId}
          />
        )}
      </CardContent>
    </Card>
  );
}
