import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { exportTranscriptText, exportUnconfirmed } from "@/lib/transcript-export";

type Source = { language: string; fingerprint: string };

export function SavedDictationDialog({ name, sessionId, onClose, trigger }: {
  name: string;
  sessionId: string;
  onClose: () => void;
  trigger: HTMLElement;
}) {
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<"preparing" | number>();
  const running = progress !== undefined;
  const [text, setText] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const preview = useRef<number | null>(null);
  const active = useRef<number | null>(null);

  useEffect(() => {
    let closed = false;
    invoke<Source>("prepare_saved_dictation", { sessionId }).then(
      value => { if (!closed) setSource(value); },
      reason => { if (!closed) setError(String(reason)); },
    );
    return () => {
      closed = true;
      const requestId = active.current ?? preview.current;
      preview.current = null;
      active.current = null;
      if (requestId !== null) void invoke("cancel_saved_dictation", { requestId }).catch(() => {});
    };
  }, [sessionId]);

  async function transcribe() {
    if (!source || active.current !== null) return;
    const requestId = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    active.current = requestId;
    setProgress("preparing");
    setError(undefined);
    try {
      const channel = new Channel<number>(percent => {
        if (active.current === requestId) setProgress(percent);
      });
      const result = await invoke<string>("transcribe_saved_dictation", {
        expected: source, requestId, sessionId, progress: channel,
      });
      if (active.current === requestId) {
        preview.current = requestId;
        setText(result);
      }
    } catch (reason) {
      if (active.current === requestId) setError(String(reason));
    } finally {
      if (active.current === requestId) {
        active.current = null;
        setProgress(undefined);
      }
    }
  }

  async function copy() {
    if (!text) return;
    setError(undefined);
    setNotice(undefined);
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Transcript copied");
    } catch {
      setError("Could not copy. Select the text and copy it manually.");
    }
  }

  async function exportText() {
    const requestId = preview.current;
    if (requestId === null || exporting) return;
    setExporting(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const destination = await exportTranscriptText({ requestId });
      setNotice(destination ? "Transcript exported" : "Export cancelled");
    } catch (reason) {
      setError(typeof reason === "string" ? reason : exportUnconfirmed);
    } finally {
      setExporting(false);
    }
  }

  const processing = typeof progress === "number" && progress < 100;
  const status = progress === "preparing" ? "Preparing on-device dictation…"
    : processing ? "Transcribing saved audio…"
    : progress === 100 ? "Finishing transcript…"
    : exporting ? "Choose where to save the transcript…"
    : !source && !error ? "Checking recording…" : notice;
  return (
    <Dialog open onOpenChange={open => { if (!open && !exporting) onClose(); }}>
      <DialogContent returnFocusTo={trigger} showCloseButton={false} className="max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>{text ? "Transcript preview" : "Transcribe on this device"}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {source ? `${name} · ${source.language}` : name}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {text ? "Copy or export the text before closing. Yap won’t keep this preview." :
            "Yap will use the saved audio on this device. Your recording and any existing transcript will stay unchanged."}
        </p>
        {text && <textarea aria-label="Transcript preview" readOnly value={text} className="h-36 w-full resize-y rounded-md border bg-background p-3 text-sm" />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className={status ? "grid grid-cols-[1fr_auto] gap-2 text-sm" : "sr-only"}>
          <span role="status">{status}</span>
          {processing && <>
            <span className="tabular-nums" aria-hidden>{progress}%</span>
            <progress aria-label="Saved audio processed" className="col-span-2 h-1.5 w-full appearance-none overflow-hidden rounded-full bg-border accent-primary [&::-webkit-progress-bar]:bg-border [&::-webkit-progress-value]:bg-primary" max={100} value={progress} />
          </>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={exporting} onClick={onClose}>{text || (!source && error) ? "Close" : "Cancel"}</Button>
          {text ? <>
            <Button variant="outline" aria-disabled={exporting} onClick={exportText}>Export text…</Button>
            <Button disabled={exporting} onClick={copy}>Copy transcript</Button>
          </> : source && (
            <Button disabled={running} onClick={transcribe}>Transcribe</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
