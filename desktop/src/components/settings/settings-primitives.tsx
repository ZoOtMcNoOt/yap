import { CaretDown } from "@phosphor-icons/react/CaretDown";
import type { ReactNode, Ref } from "react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

// Keep the main settings visible and group optional details by task.
// A lifecycle that needs attention can open its disclosure by default.
export function SettingsDisclosure({
  children,
  defaultOpen = false,
  label = "Advanced",
  triggerRef,
}: {
  children: ReactNode;
  defaultOpen?: boolean;
  label?: string;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen}>
      <CollapsibleTrigger
        ref={triggerRef}
        className="group flex w-full items-center gap-2 pt-5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        type="button"
      >
        <CaretDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}

export function SettingsGroup({ children }: { children: ReactNode }) {
  return (
    <div className="@container/settings-group rounded-2xl bg-muted/35 p-4 shadow-[0_0_0_1px_rgba(0,0,0,0.04)] sm:p-6">
      {children}
    </div>
  );
}

export function SettingsRow({
  action,
  children,
  detail,
  error,
  errorId,
  id,
  label,
  liveStatus = false,
  value,
}: {
  action?: ReactNode;
  children?: ReactNode;
  detail?: string;
  error?: string;
  errorId?: string;
  id?: string;
  label: string;
  liveStatus?: boolean;
  value: string;
}) {
  return (
    <div id={id} role={id ? "group" : undefined} aria-label={id ? label : undefined} tabIndex={id ? -1 : undefined}
      className="grid grid-cols-1 gap-4 border-b py-5 first:pt-0 last:border-b-0 last:pb-0 @xl/settings-group:grid-cols-[minmax(0,1fr)_minmax(260px,360px)]">
      <div className="min-w-0 text-pretty">
        <div className="font-medium">{label}</div>
        <div
          aria-atomic={liveStatus || undefined}
          aria-live={liveStatus ? "polite" : undefined}
          role={liveStatus ? "status" : undefined}
        >
          <div className="mt-1 break-words text-sm text-foreground/80">{value}</div>
          {detail
            ? <div id={id ? `${id}-detail` : undefined} className="mt-1 break-words text-xs text-muted-foreground">{detail}</div>
            : null}
        </div>
        {error ? (
          <div
            aria-atomic="true"
            aria-live="polite"
            className="mt-1 break-words text-xs text-destructive"
            id={errorId}
            role="alert"
          >
            {error}
          </div>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-start gap-2 @xl/settings-group:justify-end">
        {children}
        {action}
      </div>
    </div>
  );
}
