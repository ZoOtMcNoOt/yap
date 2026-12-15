import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import type {
  AuxiliaryModelDownloadProgress,
  AuxiliaryModelInstallResult,
  AuxiliaryModelView,
} from "@/lib/setup-model";

export type AuxiliaryModelAction = "install" | "verify" | "remove" | null;

export type AuxiliaryModelControl<View extends AuxiliaryModelView = AuxiliaryModelView> = {
  action: AuxiliaryModelAction;
  statusCheck: "unavailable" | "retrying" | null;
  retryStatus: () => Promise<void>;
  failure: string | null;
  cancelInstall: () => Promise<void>;
  install: () => Promise<void>;
  progress: AuxiliaryModelDownloadProgress | null;
  remove: () => Promise<void>;
  verify: () => Promise<void>;
  view: View | null;
};

type AuxiliaryModelPort<View extends AuxiliaryModelView> = {
  cancelInstall: () => Promise<View>;
  install: () => Promise<AuxiliaryModelInstallResult<View>>;
  listenProgress?: (
    onProgress: (progress: AuxiliaryModelDownloadProgress) => void,
  ) => Promise<() => void>;
  remove: () => Promise<View>;
  status: () => Promise<View>;
  verify: () => Promise<View>;
};

type AuxiliaryModelCopy = {
  inlineFailure?: boolean;
  installFailure: (error: unknown) => string | null;
  installed: string;
  noun: string;
  removeFailure: string;
  removed: string;
  verificationFailure: (error: unknown) => string;
  verified: string;
};

export function useAuxiliaryModelControl<View extends AuxiliaryModelView>(
  port: AuxiliaryModelPort<View>,
  copy: AuxiliaryModelCopy,
): AuxiliaryModelControl<View> {
  const [action, setAction] = useState<AuxiliaryModelAction>(null);
  const [statusCheck, setStatusCheck] = useState<"unavailable" | "retrying" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [progress, setProgress] = useState<AuxiliaryModelDownloadProgress | null>(null);
  const [view, setView] = useState<View | null>(null);

  const viewRevision = useRef(0);

  const reportFailure = useCallback((message: string) => {
    if (copy.inlineFailure) setFailure(message);
    else toast.error(message);
  }, [copy]);

  const refresh = useCallback(async (notifyOnFailure = false) => {
    if (!isTauri()) return;
    const revision = ++viewRevision.current;
    try {
      const next = await port.status();
      if (revision !== viewRevision.current) return;
      setView(next);
      setStatusCheck(null);
    } catch {
      if (revision !== viewRevision.current) return;
      setView(null);
      setStatusCheck("unavailable");
      if (notifyOnFailure) toast.error(`${copy.noun} status could not be checked.`);
    }
  }, [copy, port]);

  const retryStatus = useCallback(async () => {
    if (statusCheck !== "unavailable") return;
    setStatusCheck("retrying");
    await refresh();
  }, [refresh, statusCheck]);

  useEffect(() => {
    void refresh(true);
    return () => { viewRevision.current++; };
  }, [refresh]);

  useEffect(() => {
    if (!isTauri() || !port.listenProgress) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void port.listenProgress((next) => {
      if (!cancelled) setProgress(next);
    }).then((stop) => {
      if (cancelled) {
        stop();
      } else {
        unlisten = stop;
      }
    }).catch(() => {
      if (!cancelled) {
        toast.error(`${copy.noun} progress could not be read.`);
      }
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [copy, port]);

  const install = useCallback(async () => {
    if (!isTauri() || action !== null) return;
    viewRevision.current++;
    setFailure(null);
    setAction("install");
    setProgress(null);
    try {
      const result = await port.install();
      if (result.outcome === "installed") {
        setView(result.view);
        toast.success(copy.installed);
      }
    } catch (error) {
      const message = copy.installFailure(error);
      if (message) reportFailure(message);
    } finally {
      setAction(null);
      setProgress(null);
      void refresh();
    }
  }, [action, copy, port, refresh, reportFailure]);

  const cancelInstall = useCallback(async () => {
    if (!isTauri() || action !== "install") return;
    const revision = viewRevision.current;
    try {
      await port.cancelInstall();
      if (revision === viewRevision.current) toast.info(`${copy.noun} cancellation requested`);
    } catch {
      if (revision === viewRevision.current) reportFailure(`${copy.noun} cancellation failed. Try again.`);
    }
  }, [action, copy, port, reportFailure]);

  const verify = useCallback(async () => {
    if (!isTauri() || action !== null) return;
    viewRevision.current++;
    setFailure(null);
    setAction("verify");
    try {
      setView(await port.verify());
      toast.success(copy.verified);
    } catch (error) {
      reportFailure(copy.verificationFailure(error));
      await refresh();
    } finally {
      setAction(null);
    }
  }, [action, copy, port, refresh, reportFailure]);

  const remove = useCallback(async () => {
    if (!isTauri() || action !== null) return;
    viewRevision.current++;
    setFailure(null);
    setAction("remove");
    try {
      setView(await port.remove());
      toast.success(copy.removed);
    } catch {
      reportFailure(copy.removeFailure);
      await refresh();
    } finally {
      setAction(null);
    }
  }, [action, copy, port, refresh, reportFailure]);

  return { action, failure, cancelInstall, install, progress, remove, retryStatus, statusCheck, verify, view };
}
