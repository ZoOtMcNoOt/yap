import { artifacts } from "../../model-artifacts.lock.json";
import {
  type AuxiliaryModelControl,
  useAuxiliaryModelControl,
} from "@/hooks/use-auxiliary-model-control";
import type { AcousticLanguageDetectorView } from "@/lib/setup-model";
import {
  acousticLanguageDetectorStatus,
  cancelAcousticLanguageDetectorImport,
  importAcousticLanguageDetector,
  removeAcousticLanguageDetector,
  verifyAcousticLanguageDetector,
} from "@/settings";

type BaseControl = AuxiliaryModelControl<AcousticLanguageDetectorView>;

export type AcousticLanguageDetectorControl = Omit<BaseControl, "install"> & {
  importModel: BaseControl["install"];
};

const acousticLanguageDetectorPort = {
  cancelInstall: cancelAcousticLanguageDetectorImport,
  install: importAcousticLanguageDetector,
  remove: removeAcousticLanguageDetector,
  status: acousticLanguageDetectorStatus,
  verify: verifyAcousticLanguageDetector,
};

const classifier = artifacts.find(({ role }) => role === "client-acoustic-language-identification")!.distribution.files![0];
export const languageDetectorFileName = classifier.fileName;

function errorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function requiredFileMessage() {
  return `Choose ${classifier.fileName} (${classifier.sizeBytes.toLocaleString()} bytes) with SHA-256 ${classifier.sha256}.`;
}

const acousticLanguageDetectorCopy = {
  inlineFailure: true,
  installFailure(error: unknown) {
    const code = errorCode(error);
    if (code === "MODEL_INSTALL_CANCELLED") return null;
    if (code === "MODEL_CORRUPT") return `This file failed verification. ${requiredFileMessage()}`;
    return "Language detector import failed. Try choosing the local ONNX file again.";
  },
  installed: "Offline language detector imported",
  noun: "Language detector",
  removeFailure: "Language detector removal did not finish. Check its current status.",
  removed: "Offline language detector removed",
  verificationFailure: (error: unknown) => errorCode(error) === "MODEL_CORRUPT"
    ? `The installed detector failed verification. ${requiredFileMessage()}`
    : "The language detector could not be verified. Check its status and try again.",
  verified: "Offline language detector verified",
};

export function useAcousticLanguageDetectorControl(): AcousticLanguageDetectorControl {
  const { install, ...control } = useAuxiliaryModelControl(
    acousticLanguageDetectorPort,
    acousticLanguageDetectorCopy,
  );
  return { ...control, importModel: install };
}
