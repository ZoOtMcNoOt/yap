import type { Ref } from "react";

import { LocalSetupStatus } from "@/components/app/local-setup-status";
import { ServerRouteStatus } from "@/components/app/server-route-status";
import { Badge } from "@/components/ui/badge";
import type { ServerConnectionSnapshot } from "@/server";

export function WorkspaceHeader({
  auth,
  description,
  historyCount,
  headingRef,
  onOpenDetails,
  serverSnapshot,
  status,
  title,
}: {
  auth: string;
  description: string;
  historyCount: number;
  headingRef?: Ref<HTMLHeadingElement>;
  onOpenDetails: () => void;
  serverSnapshot: Pick<ServerConnectionSnapshot, "state" | "retryAtMs">;
  status: string;
  title: string;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ServerRouteStatus onSignIn={onOpenDetails} snapshot={serverSnapshot} />
        <LocalSetupStatus auth={auth} status={status} />
        {historyCount ? (
          <Badge className="rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums" variant="secondary">
            {historyCount} saved
          </Badge>
        ) : null}
      </div>
    </header>
  );
}
