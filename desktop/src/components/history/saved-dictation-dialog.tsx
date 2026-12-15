import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Source = { language: string; fingerprint: string };

export function SavedDictationDialog({ name, sessionId, onClose, trigger }: {
  name: string;
  sessionId: string;
  onClose: () => void;
  trigger: HTMLElement;
}) {
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState(false);
  const [text, setText] = useState<string>();
  const [copied, setCopied] = useState(false);
  const active = useRef<number | null>(null);

  useEffect(() => {
    let closed = false;
    invoke<Source>("prepare_saved_dictation", { sessionId }).then(
      value => { if (!closed) setSource(value); },
      reason => { if (!closed) setError(String(reason)); },
    );
    return () => {
      closed = true;
      const requestId = active.current;
      active.current = null;
      if (requestId !== null) void invoke("cancel_saved_dictation", { requestId }).catch(() => {});
    };
  }, [sessionId]);

  async function transcribe() {
    if (!source || active.current !== null) return;
    const requestId = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    active.current = requestId;
    setRunning(true);
    setError(undefined);
    try {
      const result = await invoke<string>("transcribe_saved_dictation", {
        expectedFingerprint: source.fingerprint, language: source.language, requestId, sessionId,
      });
      if (active.current === requestId) setText(result);
    } catch (reason) {
      if (active.current === requestId) setError(String(reason));
    } finally {
      if (active.current === requestId) {
        active.current = null;
        setRunning(false);
      }
    }
  }

  async function copy() {
    if (!text) return;
    setError(undefined);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("Could not copy. Select the text and copy it manually.");
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent returnFocusTo={trigger} showCloseButton={false} className="max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>{text ? "Transcript preview" : "Transcribe on this device"}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {source ? `${name} · ${source.language}` : name}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {text ? "Copy the words you need before closing. This preview won’t be saved." :
            "Yap will use the saved audio on this device. Your recording and any existing transcript will stay unchanged."}
        </p>
        {text && <textarea aria-label="Transcript preview" readOnly value={text} className="h-36 w-full resize-y rounded-md border bg-background p-3 text-sm" />}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div role="status" className="empty:hidden text-sm">
          {running ? "Transcribing saved audio…" : copied ? "Transcript copied" : !source && !error ? "Checking recording…" : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{text || (!source && error) ? "Close" : "Cancel"}</Button>
          {text ? <Button onClick={copy}>Copy transcript</Button> : source && (
            <Button disabled={running} onClick={transcribe}>Transcribe</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
