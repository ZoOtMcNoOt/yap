import { useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function CopyProposalReference({ proposalId, label }: { proposalId: string; label?: string }) {
  return <CopyReviewValue name="Proposal reference" value={proposalId} label={label} />;
}

export function CopyReviewValue({
  name, value, label, fallbackField,
}: {
  name: string;
  value: string;
  label?: string;
  fallbackField?: RefObject<HTMLElement | null>;
}) {
  const copiedToast = `${name} copied`;
  const [manual, setManual] = useState<{ origin: Element | null }>();
  const field = useRef<HTMLInputElement>(null);
  const multilineField = useRef<HTMLTextAreaElement>(null);
  const copying = useRef(false);

  useEffect(() => {
    if (manual && document.activeElement === manual.origin) {
      (fallbackField?.current ?? multilineField.current ?? field.current)?.focus();
    }
  }, [manual, fallbackField]);

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    if (copying.current) return;
    copying.current = true;
    const trigger = event.currentTarget;
    const origin = document.activeElement;
    try {
      await navigator.clipboard.writeText(value);
      setManual(undefined);
      if (trigger.getClientRects().length > 0) toast.success(copiedToast, { id: copiedToast });
    } catch {
      if (trigger.getClientRects().length > 0) {
        toast.dismiss(copiedToast);
        setManual({ origin });
      }
    } finally {
      copying.current = false;
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <Button aria-label={label} className="h-auto min-h-9 w-fit max-w-full whitespace-normal" onClick={copy} type="button" variant="outline">
        Copy {name.toLowerCase()}
      </Button>
      {manual && (
        <div className="grid min-w-0 gap-1">
          {!fallbackField && <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            {name}
            {/[\r\n]/.test(value) ? <textarea
              className="max-h-32 min-w-0 resize-y rounded-md border bg-background px-3 py-2 text-sm"
              onFocus={(event) => event.currentTarget.select()}
              onCopy={(event) => {
                // Textareas normalize line endings. A full selection preserves the native value.
                const input = event.currentTarget;
                if (input.selectionStart === 0 && input.selectionEnd === input.value.length) {
                  event.clipboardData.setData("text/plain", value);
                  event.preventDefault();
                }
              }}
              readOnly
              ref={multilineField}
              rows={3}
              value={value}
            /> : <Input
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
              readOnly
              ref={field}
              value={value}
            />}
          </label>}
          <p role="status" className="text-xs text-muted-foreground">
            Use your desktop’s Copy command on the selected text.
          </p>
        </div>
      )}
    </div>
  );
}
