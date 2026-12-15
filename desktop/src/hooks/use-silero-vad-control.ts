import {
  type AuxiliaryModelControl,
  useAuxiliaryModelControl,
} from "@/hooks/use-auxiliary-model-control";
import type { AuxiliaryModelInstallResult, SileroVadView } from "@/lib/setup-model";
import {
  cancelSileroVadInstall,
  installSileroVad,
  listenSileroVadProgress,
  removeSileroVad,
  sileroVadStatus,
  verifySileroVad,
} from "@/settings";

export type SileroVadControl = AuxiliaryModelControl<SileroVadView>;

const sileroVadPort = {
  cancelInstall: cancelSileroVadInstall,
  install: async (): Promise<AuxiliaryModelInstallResult<SileroVadView>> => ({
    outcome: "installed",
    view: await installSileroVad(),
  }),
  listenProgress: listenSileroVadProgress,
  remove: removeSileroVad,
  status: sileroVadStatus,
  verify: verifySileroVad,
};

const sileroVadCopy = {
  installFailure: () => "Speech detection install failed. Try installing the model again.",
  installed: "Speech detection model installed",
  noun: "Speech detection",
  removeFailure: "Speech detection removal failed. Try removing the model again.",
  removed: "Speech detection model removed",
  verificationFailure: () => "Speech detection verification failed. Verify the model again.",
  verified: "Speech detection model verified",
};

export function useSileroVadControl(): SileroVadControl {
  return useAuxiliaryModelControl(sileroVadPort, sileroVadCopy);
}
