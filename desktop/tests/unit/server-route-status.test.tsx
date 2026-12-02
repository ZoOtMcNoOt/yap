import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { WorkspaceHeader } from "@/components/panels/workspace-header";
import type { ServerConnectionState } from "@/lib/setup-model";

it.each<[ServerConnectionState, string, string]>([
  ["not_set", "Server not configured", "On-device dictation remains independent"],
  ["offline", "Server offline", "On-device dictation remains independent"],
  ["disabled", "Server disabled", "On-device dictation remains independent"],
  ["ready", "Org server", "Connected to the org server."],
  ["connecting", "Connecting", "Connecting to the org server."],
  ["retrying", "Reconnecting", "Reconnecting to the org server."],
  ["sign_in_required", "Server sign-in", "Sign in to use server features."],
  ["access_denied", "Server access denied", "On-device setup remains independent"],
])("Home shows and announces the %s connection state", (state, label, announcement) => {
  const markup = renderToStaticMarkup(
    <WorkspaceHeader auth="" description="" historyCount={0} onOpenDetails={() => {}}
      serverSnapshot={{ state, retryAtMs: null }} status="" title="Home" />,
  );
  expect(markup).toContain(`>${label}<`);
  expect(markup).toContain(announcement);
});
