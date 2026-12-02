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
  installFailure: (error: unknown) => string | null;
  installed: string;
  noun: string;
  removeFailure: string;
  removed: string;
  verificationFailure: string;
  verified: string;
};

export function useAuxiliaryModelControl<View extends AuxiliaryModelView>(
  port: AuxiliaryModelPort<View>,
  copy: AuxiliaryModelCopy,
): AuxiliaryModelControl<View> {
  const [action, setAction] = useState<AuxiliaryModelAction>(null);
  const [progress, setProgress] = useState<AuxiliaryModelDownloadProgress | null>(null);
  const [view, setView] = useState<View | null>(null);

  const viewRevision = useRef(0);

  const refresh = useCallback(async (reportFailure = false) => {
    if (!isTauri()) return;
    const revision = ++viewRevision.current;
    try {
      const next = await port.status();
      if (revision === viewRevision.current) setView(next);
    } catch (error) {
      if (reportFailure && revision === viewRevision.current) {
        toast.error(`${copy.noun} check failed: ${String(error)}`);
      }
    }
  }, [copy, port]);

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
    }).catch((error) => {
      if (!cancelled) {
        toast.error(`${copy.noun} progress listener failed: ${String(error)}`);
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
      if (message) toast.error(message);
    } finally {
      setAction(null);
      setProgress(null);
      void refresh();
    }
  }, [action, copy, port, refresh]);

  const cancelInstall = useCallback(async () => {
    if (!isTauri() || action !== "install") return;
    const revision = viewRevision.current;
    try {
      await port.cancelInstall();
      if (revision === viewRevision.current) toast.info(`${copy.noun} cancellation requested`);
    } catch (error) {
      if (revision === viewRevision.current) toast.error(`Cancel failed: ${String(error)}`);
    }
  }, [action, copy, port]);

  const verify = useCallback(async () => {
    if (!isTauri() || action !== null) return;
    viewRevision.current++;
    setAction("verify");
    try {
      setView(await port.verify());
      toast.success(copy.verified);
    } catch (error) {
      toast.error(`${copy.verificationFailure}: ${String(error)}`);
      void refresh();
    } finally {
      setAction(null);
    }
  }, [action, copy, port, refresh]);

  const remove = useCallback(async () => {
    if (!isTauri() || action !== null) return;
    viewRevision.current++;
    setAction("remove");
    try {
      setView(await port.remove());
      toast.success(copy.removed);
    } catch (error) {
      toast.error(`${copy.removeFailure}: ${String(error)}`);
      void refresh();
    } finally {
      setAction(null);
    }
  }, [action, copy, port, refresh]);

  return { action, cancelInstall, install, progress, remove, verify, view };
}
