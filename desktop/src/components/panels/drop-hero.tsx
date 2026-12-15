import { type DragEvent, type Ref } from "react";
import { CloudArrowUp as UploadCloud } from "@phosphor-icons/react/CloudArrowUp";
import { FileAudio } from "@phosphor-icons/react/FileAudio";
import { HardDrives } from "@phosphor-icons/react/HardDrives";
import { PlugsConnected } from "@phosphor-icons/react/PlugsConnected";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  fixedBatchQualityLabel,
  type RecordingImportLanguageOption,
} from "@/language-preference";
import { formatLanguageTag } from "@/lib/language-display";
import type { ServerConnectionState } from "@/lib/setup-model";
import { acceptedFormats } from "@/lib/media-file";
import { cn } from "@/lib/utils";

type ImportServerState = ServerConnectionState | "noRecordingService";

function recordingImportPrompt(
  state: ImportServerState,
  loadingLanguages: boolean,
  openSettings: () => void,
  retryConnection: () => void,
  reloadLanguages: () => void,
  inspectServerSettings: () => void,
) {
  switch (state) {
    case "retrying":
    case "offline":
      return {
        title: "Recording server unavailable",
        description: "Your queue is saved on this device. Adding recordings requires a connection.",
        label: "Retry connection",
        action: retryConnection,
        canCheckServerSettings: true,
      };
    case "noRecordingService":
      return {
        title: "Recording transcription unavailable",
        description: "Your organization server is connected but does not offer recording transcription.",
        label: "Review server settings",
        action: inspectServerSettings,
      };
    case "connecting":
      return { title: "Connecting to your recording server", description: "Recording languages will load when the server responds." };
    case "ready":
      return loadingLanguages
        ? { title: "Loading recording languages" }
        : { title: "Recording languages unavailable", description: "Your server is connected. Reload its recording languages to add files.", label: "Reload languages", action: reloadLanguages };
    case "sign_in_required":
      return {
        title: "Sign in to add recordings",
        description: "Open Settings → System and sign in to your organization server.",
        label: "Open settings",
        action: openSettings,
      };
    case "access_denied":
      return {
        title: "Recording server access denied",
        description: "Check your organization account and server in Settings → System.",
        label: "Open settings",
        action: openSettings,
      };
    case "disabled":
    case "not_set":
      return {
        title: "Set up recording imports",
        description: "Connect to your organization server in Settings → System to load recording languages.",
        label: "Set up transcription",
        action: openSettings,
      };
  }
}

export function DropHero({
  canPickFiles,
  headingRef,
  dragging,
  onDragLeave,
  onDragOver,
  onDrop,
  onOpenHelp,
  onInspectServerSettings,
  onOpenSettings,
  onRetryConnection,
  onReloadLanguages,
  serverState,
  loadingLanguages,
  onLanguageChange,
  onPickFiles,
  languageOptions,
  selectedLanguageOptionId,
}: {
  canPickFiles: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  dragging: boolean;
  onDragLeave: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onOpenHelp?: () => void;
  onInspectServerSettings: () => void;
  onOpenSettings: () => void;
  onRetryConnection: () => void;
  onReloadLanguages: () => void;
  serverState: ImportServerState;
  loadingLanguages: boolean;
  onLanguageChange: (optionId: string) => void;
  onPickFiles: () => void;
  languageOptions: RecordingImportLanguageOption[];
  selectedLanguageOptionId: string | null;
}) {
  const prompt = languageOptions.length ? null : recordingImportPrompt(
    serverState, loadingLanguages, onOpenSettings, onRetryConnection, onReloadLanguages, onInspectServerSettings,
  );

  return (
    <section
      className={cn(
        "@container/import mt-5 w-full rounded-[28px] border bg-muted transition-colors duration-200 motion-reduce:transition-none",
        !prompt && "border-dashed border-primary/45 bg-accent/25",
        dragging && !prompt && "border-primary bg-accent",
      )}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="grid items-center gap-5 p-5 @2xl/import:grid-cols-[minmax(0,1fr)_minmax(13rem,0.65fr)] @2xl/import:gap-8 @2xl/import:p-7">
        <div className="min-w-0">
          <div className="mb-3 flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-primary">
              {prompt ? <PlugsConnected aria-hidden="true" className="size-6" /> : <FileAudio aria-hidden="true" className="size-6" weight="duotone" />}
            </span>
            <h2 aria-live="polite" className={cn("text-2xl leading-tight", prompt ? "font-semibold" : "font-serif text-3xl")} ref={headingRef} tabIndex={-1}>
              {prompt?.title ?? "Drop recordings here"}
            </h2>
          </div>
          {(!prompt || prompt.description) && (
            <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
              {prompt ? prompt.description : `Supported files: ${acceptedFormats}. Dropped files use your primary language.`}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col items-start gap-3">
          {!prompt && (
            <>
              <label className="text-sm font-medium" htmlFor="recording-import-language">Recording language</label>
              <Select
                onValueChange={onLanguageChange}
                value={selectedLanguageOptionId ?? undefined}
              >
                <SelectTrigger id="recording-import-language"
                  className="h-auto min-h-9 w-full min-w-0 bg-card text-left whitespace-normal [&>span]:line-clamp-none">
                  <SelectValue placeholder="Choose recording language" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {languageOptions.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.mode === "dynamic"
                          ? `Auto-detect per segment · ${fixedBatchQualityLabel(option.qualityTier)}`
                          : `${formatLanguageTag(option.languageBcp47)} · ${fixedBatchQualityLabel(option.qualityTier)}`}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button disabled={!canPickFiles} onClick={onPickFiles} type="button">
                <UploadCloud aria-hidden="true" data-icon="inline-start" />
                Choose files
              </Button>
              {!canPickFiles && <p className="text-sm text-muted-foreground">Choose a recording language to add files.</p>}
            </>
          )}
          {prompt?.action && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={prompt.action} type="button">{prompt.label}</Button>
              {prompt.canCheckServerSettings && (
                <Button onClick={onInspectServerSettings} type="button" variant="outline">Check server settings</Button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-2 text-xs text-muted-foreground @2xl/import:px-7">
        <span className="inline-flex items-center gap-2"><HardDrives aria-hidden="true" className="size-4" />Organization server queue</span>
        {onOpenHelp && (
          <Button className="text-muted-foreground" onClick={onOpenHelp} size="sm" type="button" variant="link">
            Recording help
          </Button>
        )}
      </div>
    </section>
  );
}
