import { CloudCheck } from "@phosphor-icons/react/CloudCheck";
import { CloudSlash } from "@phosphor-icons/react/CloudSlash";
import { SignIn } from "@phosphor-icons/react/SignIn";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { serverRetryTime } from "@/lib/display-format";
import type { ServerConnectionState } from "@/lib/setup-model";
import type { ServerConnectionSnapshot } from "@/server";

const unavailable = "Server unavailable. On-device dictation remains independent; imported recordings keep their organization-server route.";
const checking = { label: "Connecting", description: "Connecting to the org server.", tone: "checking" } as const;

const routes = {
  not_set: { label: "Server not configured", description: unavailable, tone: "unavailable" },
  disabled: { label: "Server disabled", description: unavailable, tone: "unavailable" },
  offline: { label: "Server offline", description: unavailable, tone: "unavailable" },
  ready: { label: "Org server", description: "Connected to the org server.", tone: "server" },
  sign_in_required: {
    label: "Server sign-in",
    description: "On-device dictation does not require the organization server. Sign in to use server features.",
    tone: "sign-in",
  },
  access_denied: {
    label: "Server access denied",
    description: "Organization server access is denied. On-device setup remains independent of server access.",
    tone: "blocked",
  },
  connecting: checking,
  retrying: { label: "Reconnecting", description: "Reconnecting to the org server.", tone: "checking" },
} as const satisfies Record<ServerConnectionState, { label: string; description: string; tone: string }>;

export function ServerRouteStatus({
  onSignIn,
  snapshot,
}: {
  onSignIn?: () => void;
  snapshot: Pick<ServerConnectionSnapshot, "state" | "retryAtMs">;
}) {
  const { label, description, tone } = routes[snapshot.state];
  const retryTime = serverRetryTime(snapshot);

  return (
    <>
      <div aria-atomic="true" aria-live="polite" className="sr-only" data-testid="server-route-announcement">
        {retryTime ? `Next organization server connection attempt at ${retryTime}.` : description}
      </div>
      {tone === "sign-in" ? (
        <Button
          className="rounded-full px-3 font-semibold"
          data-testid="server-route-status"
          onClick={onSignIn}
          size="sm"
          type="button"
          variant="default"
        >
          <SignIn data-icon="inline-start" />
          {label}
        </Button>
      ) : (
        <Badge
          className={
            tone === "unavailable"
              ? "rounded-full border-primary/20 bg-[var(--primary-soft)] px-3 py-1.5 text-sm font-semibold text-primary"
              : "rounded-full px-3 py-1.5 text-sm font-semibold"
          }
          data-testid="server-route-status"
          variant={tone === "blocked" ? "destructive" : tone === "unavailable" ? "outline" : "secondary"}
        >
          {tone === "server" && <CloudCheck data-icon="inline-start" />}
          {tone === "unavailable" && <CloudSlash data-icon="inline-start" />}
          {tone === "blocked" && <WarningCircle data-icon="inline-start" />}
          {retryTime ? `Server retry at ${retryTime}` : label}
        </Badge>
      )}
    </>
  );
}
