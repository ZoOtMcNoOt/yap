import { Trash as Trash2 } from "@phosphor-icons/react/Trash";

import { useState } from "react";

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
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { recordingQueueAction, type RecordingJobView, type RecordingQueueStatus } from "@/lib/recording-job";
import type { FixedBatchLanguageOption } from "@/language-preference";

export function QueuePanel({
  clearing,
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
    <Card className="surface-workspace-inset h-full min-w-0 bg-card py-0">
      <CardHeader className="p-4 sm:p-5">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-xl">
            Queue
            {queueStatus === "ready" && <Badge className="tabular-nums" variant="secondary">{queue.length}</Badge>}
          </CardTitle>
          {queueStatus === "ready" && (
            <CardDescription>
              {queue.length
                ? "Track recordings and review their progress."
                : languageOptions.length
                  ? "Choose files above to add them to the organization server queue."
                  : "Set up transcription above to start adding recordings."}
            </CardDescription>
          )}
        </div>
        <CardAction className="col-span-full col-start-1 row-span-1 row-start-2 w-full justify-self-stretch sm:col-span-1 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:w-auto sm:justify-self-end">
          <AlertDialog open={reviewed !== null} onOpenChange={(open) => setReviewed(open ? eligible : null)}>
            <AlertDialogTrigger asChild>
              <Button className="w-full sm:w-auto" disabled={queueStatus !== "ready" || clearing || !eligible.length} size="sm" type="button" variant="outline">
                <Trash2 data-icon="inline-start" />
                Clear
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Clear the queue?</AlertDialogTitle>
                <AlertDialogDescription>
                  This clears {reviewed?.length} {reviewed?.length === 1 ? "import" : "imports"} by cancelling pending work or dismissing failed recordings. Original files and saved transcripts stay available.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20"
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
      <CardContent className="grid gap-3 p-4 sm:p-5">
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
