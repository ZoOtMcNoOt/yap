import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  confirmPrimaryLanguage,
  fixedBatchLanguageOptions,
  localDictationLanguages,
  primaryLanguageStatus,
  type PrimaryLanguageStatus,
} from "@/language-preference";

export function usePrimaryLanguage(authorityRevision: string, serverReady: boolean) {
  const connection = useMemo(() => ({ authorityRevision, serverReady }), [authorityRevision, serverReady]);
  const [loaded, setLoaded] = useState<{
    connection: typeof connection;
    status: PrimaryLanguageStatus;
  } | null>(null);
  // Keep local preferences usable while replacing a former server's catalog.
  const status = loaded && (loaded.connection === connection
    ? loaded.status
    : { ...loaded.status, capabilityCatalog: null, lastKnownCapabilities: null, confirmedLanguageAvailable: null });
  const [localLanguages, setLocalLanguages] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestGeneration = useRef(0);

  const load = useCallback(async () => {
    if (!isTauri()) return null;
    const generation = ++requestGeneration.current;
    setPending(true);
    setError("");
    try {
      const [next, languages] = await Promise.all([
        primaryLanguageStatus(),
        localDictationLanguages().catch(() => []),
      ]);
      if (requestGeneration.current === generation) {
        setLoaded(next ? { connection, status: next } : null);
        setLocalLanguages(Array.isArray(languages) ? languages : []);
      }
      return next;
    } catch (reason) {
      if (requestGeneration.current === generation) setError(String(reason));
      throw reason;
    } finally {
      if (requestGeneration.current === generation) setPending(false);
    }
  }, [connection]);

  const previousConnection = useRef(connection);
  useEffect(() => {
    if (previousConnection.current === connection) return;
    previousConnection.current = connection;
    void load().catch(() => null);
  }, [connection, load]);

  const confirm = useCallback(async (languageBcp47: string) => {
    // A server-supported choice names its current catalog. A local-only
    // choice is validated against the native dictation catalog; it does not
    // grant a batch route or rewrite per-recording choices.
    const serverSupportsLanguage = fixedBatchLanguageOptions(status?.capabilityCatalog)
      .some((option) => option.languageBcp47 === languageBcp47);
    const catalogRevision = serverSupportsLanguage
      ? status?.capabilityCatalog?.catalogRevision ?? null
      : null;
    if (!isTauri()) {
      throw new Error("Language confirmation requires the desktop app.");
    }
    const generation = ++requestGeneration.current;
    setPending(true);
    setError("");
    try {
      const next = await confirmPrimaryLanguage(languageBcp47, catalogRevision);
      if (requestGeneration.current === generation) setLoaded({ connection, status: next });
      return next;
    } catch (reason) {
      if (requestGeneration.current === generation) setError(String(reason));
      throw reason;
    } finally {
      if (requestGeneration.current === generation) setPending(false);
    }
  }, [connection, status?.capabilityCatalog]);

  return { confirm, error, load, localLanguages, pending, status };
}
