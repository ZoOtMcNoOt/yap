import { type DragEvent, type Ref } from "react";
import { CloudArrowUp as UploadCloud } from "@phosphor-icons/react/CloudArrowUp";

import { Badge } from "@/components/ui/badge";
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

function recordingImportPrompt(
  state: ServerConnectionState,
  loadingLanguages: boolean,
  openSettings: () => void,
  retryConnection: () => void,
  reloadLanguages: () => void,
) {
  switch (state) {
    case "retrying":
    case "offline":
      return {
        title: "Recording server unavailable",
        description: "Reconnect to add recordings. Your existing queue is saved on this device.",
        label: "Retry connection",
        action: retryConnection,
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
  onOpenSettings: () => void;
  onRetryConnection: () => void;
  onReloadLanguages: () => void;
  serverState: ServerConnectionState;
  loadingLanguages: boolean;
  onLanguageChange: (optionId: string) => void;
  onPickFiles: () => void;
  languageOptions: RecordingImportLanguageOption[];
  selectedLanguageOptionId: string | null;
}) {
  const prompt = languageOptions.length ? null : recordingImportPrompt(
    serverState, loadingLanguages, onOpenSettings, onRetryConnection, onReloadLanguages,
  );

  return (
    <section
      className={cn(
        "surface-workspace-inset mt-5 w-full border-2 border-dashed bg-[var(--surface-transcript)] transition-[border-color,background-color,box-shadow] duration-200 motion-reduce:transition-none",
        dragging && !prompt ? "border-primary bg-[var(--primary-soft)] shadow-sm" : "border-border",
      )}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="flex min-h-[168px] flex-col items-center justify-center gap-4 px-6 py-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-secondary">
          <UploadCloud className="text-primary" />
        </div>
        <div aria-live="polite" className="max-w-md">
          <h2 className="text-lg font-semibold tracking-tight" ref={headingRef} tabIndex={-1}>{prompt?.title ?? "Drop recordings here"}</h2>
          {(!prompt || prompt.description) && <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
            {prompt ? prompt.description : `Supported files: ${acceptedFormats}. Dropped files use your primary language.`}
          </p>}
        </div>
        {languageOptions.length ? <div className="flex w-full max-w-md flex-wrap items-center justify-center gap-2">
          <Select
            onValueChange={onLanguageChange}
            value={selectedLanguageOptionId ?? undefined}
          >
            <SelectTrigger aria-label="Recording language" className="min-w-[220px] flex-1">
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
        </div> : null}
        {prompt?.action ? <Button onClick={prompt.action} type="button">{prompt.label}</Button> : null}
        {!prompt && !canPickFiles ? (
          <p className="text-sm text-muted-foreground">Choose a recording language to add files.</p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {languageOptions.length ? <Button disabled={!canPickFiles} onClick={onPickFiles} type="button">
            <UploadCloud data-icon="inline-start" />
            Choose files
          </Button> : null}
          <Badge className="border-primary/20 bg-[var(--primary-soft)] text-primary hover:bg-[var(--primary-soft)]" variant="outline">
            <UploadCloud data-icon="inline-start" />
            Organization server queue
          </Badge>
          {onOpenHelp ? (
            <Button
              className="h-auto px-0 text-muted-foreground"
              onClick={onOpenHelp}
              size="sm"
              type="button"
              variant="link"
            >
              How this works
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
