import { useLayoutEffect, useRef } from "react";

import { SettingsRow } from "@/components/settings/settings-primitives";
import type { ServerSettingsDraftController } from "@/components/settings/use-server-settings-draft";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function ServerSettingsRows({
  server,
}: {
  server: ServerSettingsDraftController;
}) {
  const accountRow = useRef<HTMLElement | null>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const signInButton = useRef<HTMLButtonElement>(null);
  const signOutButton = useRef<HTMLButtonElement>(null);

  // The initiating button can disappear or become disabled during the native call.
  // Keep keyboard focus in the sign-in row until its available actions are known.
  function retainAccountFocus(button: HTMLButtonElement) {
    if (document.activeElement !== button) return;
    const row = button.closest<HTMLElement>('[role="group"]');
    accountRow.current = row;
    row?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const row = accountRow.current;
    if (!row || server.pending || (!server.identity && !server.identityError)) return;
    accountRow.current = null;
    if (document.activeElement !== row) return;
    const next = retryButton.current ?? (server.identity?.signedIn ? signOutButton.current : signInButton.current);
    if (next && !next.disabled) next.focus();
  });

  if (server.loadState !== "ready") {
    return server.loadState === "loading" ? (
      <p className="py-3 text-sm text-muted-foreground" role="status">Loading server settings…</p>
    ) : (
      <div className="grid gap-3 py-3" role="alert">
        <p className="text-sm">{server.error}</p>
        <Button className="w-fit" onClick={server.retryLoad} type="button" variant="outline">Retry server settings</Button>
      </div>
    );
  }
  const providerDisabled = server.identity?.providerEnabled === false;
  const canSignOut = server.identity
    ? server.identity.signedIn || server.canForgetSavedSignIn
    : Boolean(server.identityError);
  return (
    <>
      <SettingsRow
        detail={server.notice || "Optional organization connection. On-device dictation can be set up and used when this is empty, disabled, offline, or awaiting sign-in."}
        error={server.error}
        label="Organization server"
        liveStatus
        value={server.pending ? "Checking" : server.enabled ? "Enabled" : "Disabled"}
      >
        <div className="flex w-full max-w-[520px] flex-wrap justify-end gap-2">
          <Input
            aria-label="Server URL"
            className="min-w-[240px] flex-1"
            disabled={server.pending}
            onChange={(event) => server.setUrl(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void server.save();
            }}
            placeholder="https://server.example"
            value={server.url}
          />
          <Button
            aria-checked={server.enabled}
            disabled={server.pending}
            onClick={server.toggleEnabled}
            role="switch"
            type="button"
            variant={server.enabled ? "default" : "secondary"}
          >
            {server.enabled ? "Enabled" : "Disabled"}
          </Button>
          <Button
            disabled={server.pending}
            onClick={() => void server.save()}
            type="button"
            variant="secondary"
          >
            Save
          </Button>
          <Button
            disabled={server.pending || !server.enabled || !server.url.trim()}
            onClick={() => void server.testConnection()}
            type="button"
          >
            Test Connection
          </Button>
        </div>
      </SettingsRow>
      <SettingsRow
        detail={providerDisabled
          ? "This desktop has no enabled organization sign-in provider. You can save the registration details and use on-device dictation."
          : "Sign in to authorize this server address and registration for your work account. Changing either requires signing in again."}
        error={server.identityError}
        id="settings-organization-sign-in"
        label="Organization sign-in"
        liveStatus
        value={server.identityError ? "Status unavailable"
          : !server.identity ? "Checking sign-in status…"
          : !server.identity.configured ? "Not configured"
          : providerDisabled ? "Provider unavailable"
          : server.identity.accountChanged ? "Work account changed"
          : server.identity.signedIn ? "Signed in" : "Sign-in required"}
      >
        <div className="grid w-full max-w-[520px] gap-2">
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Microsoft Entra tenant ID
            <Input
              className="font-normal text-foreground"
              disabled={server.pending}
              onChange={(event) => server.setTenantId(event.currentTarget.value)}
              spellCheck={false}
              value={server.tenantId}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Microsoft Entra native client ID
            <Input
              className="font-normal text-foreground"
              disabled={server.pending}
              onChange={(event) => server.setClientId(event.currentTarget.value)}
              spellCheck={false}
              value={server.clientId}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-muted-foreground">
            Yap API access scope
            <Input
              className="font-normal text-foreground"
              disabled={server.pending}
              onChange={(event) => server.setApiScope(event.currentTarget.value)}
              placeholder="api://…/access_as_user"
              spellCheck={false}
              value={server.apiScope}
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            {server.identityError && (
              <Button disabled={server.pending} onClick={(event) => {
                retainAccountFocus(event.currentTarget);
                server.retryIdentity();
              }} ref={retryButton} type="button" variant="outline">
                Retry sign-in status
              </Button>
            )}
            <Button
              disabled={
                server.pending || providerDisabled || (!server.identity && !server.identityError) || server.identity?.signedIn ||
                !server.url.trim() || !server.tenantId.trim() || !server.clientId.trim() || !server.apiScope.trim()
              }
              onClick={(event) => {
                retainAccountFocus(event.currentTarget);
                void server.signIn();
              }}
              ref={signInButton}
              type="button"
            >
              Sign in
            </Button>
            <Button
              disabled={server.pending || !canSignOut}
              onClick={(event) => {
                retainAccountFocus(event.currentTarget);
                void server.signOut();
              }}
              ref={signOutButton}
              type="button"
              variant="secondary"
            >
              {server.canForgetSavedSignIn ? "Forget sign-in on this device" : "Sign out"}
            </Button>
          </div>
        </div>
      </SettingsRow>
    </>
  );
}
