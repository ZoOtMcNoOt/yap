import { useEffect, useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const copiedToast = "proposal-reference-copied";

export function CopyProposalReference({
  proposalId,
  label,
}: {
  proposalId: string;
  label?: string;
}) {
  const [manual, setManual] = useState<{ trigger: HTMLButtonElement }>();
  const field = useRef<HTMLInputElement>(null);
  const copying = useRef(false);

  useEffect(() => {
    if (manual && document.activeElement === manual.trigger) {
      field.current?.focus();
    }
  }, [manual]);

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    if (copying.current) return;
    copying.current = true;
    const trigger = event.currentTarget;
    try {
      await navigator.clipboard.writeText(proposalId);
      setManual(undefined);
      if (trigger.getClientRects().length > 0) toast.success("Proposal reference copied", { id: copiedToast });
    } catch {
      if (trigger.getClientRects().length > 0) toast.dismiss(copiedToast);
      setManual({ trigger });
    } finally {
      copying.current = false;
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <Button aria-label={label} className="h-auto min-h-9 w-fit max-w-full whitespace-normal" onClick={copy} type="button" variant="outline">
        Copy proposal reference
      </Button>
      {manual && (
        <div className="grid min-w-0 gap-1">
          <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">
            Proposal reference
            <Input
              className="font-mono text-xs"
              onFocus={(event) => event.currentTarget.select()}
              readOnly
              ref={field}
              value={proposalId}
            />
          </label>
          <p role="status" className="text-xs text-muted-foreground">
            Use your desktop’s Copy command on the selected reference.
          </p>
        </div>
      )}
    </div>
  );
}
