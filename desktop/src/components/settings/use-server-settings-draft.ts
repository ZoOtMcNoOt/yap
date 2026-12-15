import { useCallback, useEffect, useRef, useState } from "react";

import {
  projectServerConnectionTestMessage,
  saveServerSettings,
  serverIdentityStatus,
  serverSettings,
  signInToServer,
  signOutOfServer,
  testServerConnection,
  type ServerIdentityStatus,
  type ServerSettings,
} from "@/settings";

export type ServerSettingsDraftController = {
  apiScope: string;
  clientId: string;
  enabled: boolean;
  error: string;
  identity: ServerIdentityStatus | null;
  identityError: string;
  canForgetSavedSignIn: boolean;
  retryIdentity: () => void;
  notice: string;
  loadState: "loading" | "ready" | "error";
  retryLoad: () => void;
  pending: boolean;
  save: () => Promise<ServerSettings | null>;
  setApiScope: (scope: string) => void;
  setClientId: (clientId: string) => void;
  setTenantId: (tenantId: string) => void;
  setUrl: (url: string) => void;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  tenantId: string;
  testConnection: () => Promise<void>;
  toggleEnabled: () => void;
  url: string;
};

function terseSettingsError(error: unknown, fallback: string) {
  const message = typeof error === "string"
    ? error
    : error instanceof Error
      ? error.message
      : "";
  return message.trim().split(/\r?\n/, 1)[0]?.slice(0, 160) || fallback;
}

function draftFromSettings(settings?: ServerSettings) {
  return {
    url: settings?.baseUrl ?? "",
    enabled: settings?.enabled ?? false,
    tenantId: settings?.authentication?.tenantId ?? "",
    clientId: settings?.authentication?.clientId ?? "",
    apiScope: settings?.authentication?.apiScope ?? "",
  };
}

export function useServerSettingsDraft(open: boolean): ServerSettingsDraftController {
  const [draft, setDraft] = useState(() => draftFromSettings());
  const { url, enabled, tenantId, clientId, apiScope } = draft;
  const [persistedSettings, setPersistedSettings] = useState<ServerSettings | null>(null);
  const connectionCheck = useRef(0);
  const [identity, setIdentity] = useState<ServerIdentityStatus | null>(null);
  const [identityError, setIdentityError] = useState("");
  const identityRead = useRef(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);

  const retryIdentity = useCallback(() => {
    const read = ++identityRead.current;
    setIdentity(null);
    setIdentityError("");
    void serverIdentityStatus().then(
      (status) => {
        if (read === identityRead.current) setIdentity(status);
      },
      (cause: unknown) => {
        if (read === identityRead.current) {
          setIdentityError(terseSettingsError(cause, "Could not read sign-in status."));
        }
      },
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setPending(true);
    setLoadState("loading");
    setError("");
    setNotice("");
    retryIdentity();
    void serverSettings()
      .then((settings) => {
        if (!active) return;
        setPersistedSettings(settings);
        setDraft(draftFromSettings(settings));
        setLoadState("ready");
      })
      .catch((loadError: unknown) => {
        if (active) {
          setLoadState("error");
          setError(terseSettingsError(loadError, "Could not load server settings."));
        }
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
      connectionCheck.current++;
      identityRead.current++;
    };
  }, [open, loadAttempt, retryIdentity]);

  function editDraft(fields: Partial<typeof draft>) {
    connectionCheck.current++;
    setDraft((current) => ({ ...current, ...fields }));
    setNotice("");
    setError("");
  }

  async function save(refreshIdentity = true) {
    const read = refreshIdentity ? ++identityRead.current : identityRead.current;
    let saved: ServerSettings | null = null;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const hasAuthenticationInput = [tenantId, clientId, apiScope]
        .some((value) => value.trim().length > 0);
      saved = await saveServerSettings({
        schemaVersion: 2,
        enabled,
        baseUrl: url.trim() || null,
        authentication: hasAuthenticationInput
          ? {
            tenantId: tenantId.trim(),
            clientId: clientId.trim(),
            apiScope: apiScope.trim(),
          }
          : null,
      });
      if (read !== identityRead.current) return null;
      setPersistedSettings(saved);
      setDraft(draftFromSettings(saved));
      setNotice("Saved.");
      return saved;
    } catch (saveError) {
      if (read !== identityRead.current) return null;
      setError(terseSettingsError(saveError, "Could not save server settings."));
      return null;
    } finally {
      if (read === identityRead.current) {
        // Sign in continues directly from a saved registration into its provider call.
        if (refreshIdentity || !saved?.authentication) setPending(false);
        if (refreshIdentity || !saved) retryIdentity();
      }
    }
  }

  async function testConnection() {
    const check = ++connectionCheck.current;
    const saved = await save();
    if (!saved?.enabled || check !== connectionCheck.current) return;
    setPending(true);
    setNotice("Checking connection.");
    try {
      const state = await testServerConnection();
      if (check === connectionCheck.current) setNotice(projectServerConnectionTestMessage(state));
    } catch (connectionError) {
      if (check !== connectionCheck.current) return;
      setError(terseSettingsError(connectionError, "Connection check failed."));
      setNotice("");
    } finally {
      if (check === connectionCheck.current) setPending(false);
    }
  }

  async function signIn() {
    const read = ++identityRead.current;
    const saved = await save(false);
    if (!saved?.authentication || read !== identityRead.current) return;
    setError("");
    setNotice("Opening Microsoft sign-in.");
    try {
      const status = await signInToServer(saved);
      if (read !== identityRead.current) return;
      setIdentityError("");
      setIdentity(status);
      setNotice(status.signedIn ? "Signed in." : "Sign-in did not complete.");
    } catch (signInError) {
      if (read !== identityRead.current) return;
      setError(terseSettingsError(signInError, "Could not sign in."));
      setNotice("");
      setPending(false);
      retryIdentity();
    } finally {
      if (read === identityRead.current) setPending(false);
    }
  }

  const generation = identity?.signedIn ? null : identity?.savedSignInGeneration;
  const canForgetSavedSignIn = generation != null && persistedSettings !== null &&
    url.trim() === persistedSettings.baseUrl && tenantId.trim() === persistedSettings.authentication?.tenantId &&
    clientId.trim() === persistedSettings.authentication?.clientId && apiScope.trim() === persistedSettings.authentication?.apiScope;

  async function signOut() {
    if (generation != null && !canForgetSavedSignIn) return;
    const read = ++identityRead.current;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const local = canForgetSavedSignIn ? { settings: persistedSettings, generation } : undefined;
      const status = await signOutOfServer(local);
      if (read !== identityRead.current) return;
      setIdentityError("");
      setIdentity(status);
      setNotice(local ? "Forgot the saved sign-in on this device."
        : status.signedIn ? "The account is still signed in." : "Signed out.");
    } catch (signOutError) {
      if (read !== identityRead.current) return;
      setError(terseSettingsError(signOutError, "Could not sign out."));
      setPending(false);
      retryIdentity();
    } finally {
      if (read === identityRead.current) setPending(false);
    }
  }

  return {
    ...draft,
    error,
    identity,
    identityError: identity?.providerStatusError ?? identityError,
    canForgetSavedSignIn,
    retryIdentity,
    notice,
    loadState,
    retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
    pending,
    save,
    setApiScope: (apiScope) => editDraft({ apiScope }),
    setClientId: (clientId) => editDraft({ clientId }),
    setTenantId: (tenantId) => editDraft({ tenantId }),
    setUrl: (url) => editDraft({ url }),
    signIn,
    signOut,
    testConnection,
    toggleEnabled: () => editDraft({ enabled: !enabled }),
  };
}
