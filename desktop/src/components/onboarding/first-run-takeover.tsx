import { ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { AppIcon } from "@/components/app/app-icon";
import { LocalDictationIcon, RecordingFileIcon } from "@/components/app/voice-glyphs";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fixedBatchLanguageOptions, type PrimaryLanguageStatus } from "@/language-preference";
import { serverRetryTime } from "@/lib/display-format";
import { formatLanguageTag } from "@/lib/language-display";
import type { FallbackModelView } from "@/lib/setup-model";
import type { SettingsTarget } from "@/lib/workspace";
import { serverCanRouteImportedRecording, type ServerConnectionSnapshot } from "@/server";

type Destination = "home" | "transcribe" | SettingsTarget;

type TaskRoute = {
  detail: string;
  label: string;
  destination: Destination;
};

function recordingRoute(server: ServerConnectionSnapshot): TaskRoute {
  switch (server.state) {
    case "ready":
      return serverCanRouteImportedRecording(server)
        ? { detail: "Choose the recording language, then select audio or video for your organization’s server.", label: "Import a recording", destination: "transcribe" }
        : { detail: "Your server is connected but does not offer recording transcription.", label: "Review server settings", destination: "server" };
    case "sign_in_required":
      return { detail: "Your organization’s server requires you to sign in before it can transcribe files.", label: "Open sign-in settings", destination: "server" };
    case "access_denied":
      return { detail: "Your account does not have access to this recording server.", label: "Review server access", destination: "server" };
    case "offline":
      return { detail: "Your recording server is offline. Retry from Transcribe when you’re ready.", label: "View recording queue", destination: "transcribe" };
    case "retrying": {
      const retryTime = serverRetryTime(server);
      return { detail: retryTime ? `Yap will retry the recording server at ${retryTime}. You can retry sooner from Transcribe.` : "Yap is reconnecting to your recording server. Track the connection in Transcribe.", label: "View recording queue", destination: "transcribe" };
    }
    case "connecting":
      return { detail: "Yap is checking your recording server. Track the connection in Transcribe.", label: "View recording queue", destination: "transcribe" };
    case "disabled":
    case "not_set":
      return { detail: "Connect your organization’s server to turn audio or video files into transcripts.", label: "Set up recording imports", destination: "server" };
  }
}

function dictationRoute(model: FallbackModelView | null, localLanguage: boolean, languageName: string): TaskRoute {
  switch (model?.status) {
    case "ready":
      return localLanguage
        ? { detail: "The local model is installed. Check your microphone before speaking on this device.", label: "Set up microphone", destination: "microphone" }
        : { detail: `The model is installed. Check on-device language support for ${languageName} before using the microphone.`, label: "Review dictation language", destination: "language" };
    case "downloading":
    case "verifying":
      return { detail: "Your local model is being prepared. View its progress in on-device settings.", label: "View model progress", destination: "model" };
    case "corrupted":
    case "error":
      return { detail: "Your local model needs attention before it can transcribe speech on this device.", label: "Review local model", destination: "model" };
    case "disabled":
      return { detail: "On-device dictation is switched off. Review the local model and enable it when you’re ready.", label: "Review local model", destination: "model" };
    case "missing":
      return { detail: "Install a local model to dictate with your microphone, even when you’re offline.", label: "Set up local model", destination: "model" };
    default:
      return { detail: "Check the local model on this device before setting up your microphone.", label: "Check local model", destination: "model" };
  }
}

type LanguageControl = {
  confirm: (languageBcp47: string) => Promise<boolean>;
  error: string;
  localLanguages: string[];
  pending: boolean;
  reload: () => Promise<PrimaryLanguageStatus | null>;
  status: PrimaryLanguageStatus | null;
};

export function FirstRunTakeover({
  fallbackModel, language, onFinish, serverSnapshot,
}: {
  fallbackModel: FallbackModelView | null;
  language: LanguageControl;
  onFinish: (destination?: Destination) => void;
  serverSnapshot: ServerConnectionSnapshot;
}) {
  const [phase, setPhase] = useState<"language" | "routes">("language");
  const [dismissed, setDismissed] = useState(false);
  const [retryingCheck, setRetryingCheck] = useState(false);
  const retryButton = useRef<HTMLButtonElement>(null);
  const languageTrigger = useRef<HTMLButtonElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const [choice, setChoice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const destination = useRef<Destination | undefined>(undefined);
  const languages = useMemo(() => {
    const merged = [...new Set([
      ...language.localLanguages,
      ...fixedBatchLanguageOptions(language.status?.capabilityCatalog).map((option) => option.languageBcp47),
    ])];
    const suggestion = language.status?.suggestedLanguageBcp47;
    return suggestion && merged.includes(suggestion)
      ? [suggestion, ...merged.filter((tag) => tag !== suggestion)]
      : merged;
  }, [language.localLanguages, language.status]);
  const preferred = choice || language.status?.suggestedLanguageBcp47 || "";
  const selectedLanguage = languages.includes(preferred) ? preferred : "";
  const incompatiblePreference = language.status?.preferenceIssue === "incompatibleSchema";
  const open = isTauri() && !dismissed && (phase === "routes"
    || language.status?.requiresConfirmation === true
    || (!language.status && (Boolean(language.error) || retryingCheck)));
  const isLanguageStep = phase === "language";
  const savedLanguage = language.status?.confirmedLanguageBcp47 || selectedLanguage;
  const languageName = formatLanguageTag(savedLanguage);
  const recording = recordingRoute(serverSnapshot);
  const dictation = dictationRoute(fallbackModel, language.localLanguages.includes(savedLanguage), languageName);

  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open, phase]);

  useEffect(() => {
    if (!retryingCheck || !language.status || language.pending) return;
    // A user who tabbed to Skip while waiting keeps their place.
    if (open && document.activeElement === retryButton.current) {
      const trigger = languageTrigger.current;
      (trigger && !trigger.disabled ? trigger : skipButton.current)?.focus();
    }
    setRetryingCheck(false);
  }, [language.status, language.pending, open, retryingCheck]);

  function finish(next?: Destination) {
    destination.current = next;
    setDismissed(true);
  }

  return (
    <Dialog onOpenChange={(next) => { if (!next) finish(); }} open={open}>
      <DialogContent
        className="inset-0 flex h-full w-full max-w-none translate-x-0 translate-y-0 flex-col overflow-x-hidden overflow-y-auto rounded-none border-0 bg-background p-0 shadow-none data-[state=closed]:animate-none data-[state=open]:animate-none sm:max-w-none"
        data-testid="first-run-welcome"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onFinish(destination.current);
        }}
        showCloseButton={false}
      >
        <div className="mx-auto my-auto w-full max-w-3xl px-5 py-5 sm:px-9 sm:py-8 [@media(max-height:540px)]:py-3">
          <header data-tauri-drag-region className="mb-6 flex items-center justify-between gap-4 border-b pb-4 [@media(max-height:540px)]:mb-3 [@media(max-height:540px)]:pb-2">
            <div className="flex items-center gap-2 font-semibold"><AppIcon className="size-8" />Yap</div>
            <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground">
              <span>Step {isLanguageStep ? "1" : "2"} of 2</span>
              <span aria-hidden="true" className="flex gap-1">
                <span className="h-1 w-6 rounded-full bg-primary" />
                <span className={`h-1 w-6 rounded-full ${isLanguageStep ? "bg-border" : "bg-primary"}`} />
              </span>
            </div>
          </header>
          <DialogTitle asChild>
            <h1 className="text-balance font-['Katagami_Sans',sans-serif] text-3xl font-semibold tracking-tight outline-none sm:text-4xl" ref={heading} tabIndex={-1}>
              {isLanguageStep ? "Welcome to Yap" : "Choose how to transcribe"}
            </h1>
          </DialogTitle>
          <DialogDescription className="mt-2 max-w-prose text-sm leading-6 text-muted-foreground sm:text-base">
            {isLanguageStep ? "Choose the language you use most. Next, pick what you want to transcribe."
              : `${languageName} is your primary language. You can change it in Settings.`}
          </DialogDescription>
          {isLanguageStep ? (
            <div className="mt-5 rounded-2xl border bg-card p-5 sm:p-6">
              <label className="text-base font-semibold" htmlFor="first-run-language">Primary language</label>
              <Select disabled={!languages.length || language.pending || incompatiblePreference} onValueChange={setChoice} value={selectedLanguage}>
                <SelectTrigger aria-label="Primary language" className="mt-3 w-full sm:max-w-sm" data-testid="first-run-language" id="first-run-language" ref={languageTrigger}>
                  <SelectValue placeholder="Choose language" />
                </SelectTrigger>
                <SelectContent><SelectGroup>
                  {languages.map((tag) => <SelectItem key={tag} value={tag}>{formatLanguageTag(tag)}</SelectItem>)}
                </SelectGroup></SelectContent>
              </Select>
              {incompatiblePreference ? (
                <p className="mt-3 text-sm text-destructive" role="alert">Your language setting was saved by a newer version of Yap. Update the app before changing it.</p>
              ) : language.error ? (
                <p className="mt-3 text-sm text-destructive" role="alert">{language.error}</p>
              ) : !languages.length ? (
                <p className="mt-3 text-sm text-muted-foreground" role="status">
                  {language.pending ? "Checking available languages…" : "Languages are unavailable. You can skip this step and retry in Settings."}
                </p>
              ) : null}
              <p className="mt-3 text-sm leading-5 text-muted-foreground">Confirming saves only this preference. Setup never records audio or installs a model for you.</p>
              <div className="mt-5 flex flex-wrap gap-2">
                {!language.status || retryingCheck ? (
                  <Button aria-disabled={language.pending} className="aria-disabled:cursor-wait" ref={retryButton} type="button" onClick={() => {
                    if (language.pending) return;
                    setRetryingCheck(true);
                    void language.reload().catch(() => null);
                  }}>Retry setup check</Button>
                ) : (
                  <Button disabled={!selectedLanguage || language.pending || incompatiblePreference}
                    onClick={() => void language.confirm(selectedLanguage).then((saved) => { if (saved) setPhase("routes"); })}
                    type="button">
                    {language.pending ? "Saving…" : "Confirm language"}<ArrowRight aria-hidden="true" />
                  </Button>
                )}
                <Button onClick={() => finish()} ref={skipButton} type="button" variant="ghost">Skip for now</Button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 [@media(max-height:540px)]:mt-3">
                {[{ title: "Transcribe a recording", Icon: RecordingFileIcon, route: recording },
                  { title: "Dictate on this device", Icon: LocalDictationIcon, route: dictation }].map(({ title, Icon, route }) => (
                  <section aria-label={title} className="flex min-w-0 flex-col items-start rounded-2xl border bg-card p-4 sm:p-5" key={title}>
                    <div className="flex items-center gap-3 sm:flex-col sm:items-start sm:gap-2">
                      <Icon className="size-7 shrink-0 text-primary" />
                      <h2 className="text-lg font-semibold leading-tight">{title}</h2>
                    </div>
                    <p className="mb-4 mt-2 flex-1 text-sm leading-5 text-muted-foreground">{route.detail}</p>
                    <Button className="max-w-full" onClick={() => finish(route.destination)} type="button" variant="outline">
                      {route.label}<ArrowRight aria-hidden="true" />
                    </Button>
                  </section>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                <Button onClick={() => finish("home")} type="button" variant="ghost">Browse recording library</Button>
                {recording.destination === "server" &&
                  <Button onClick={() => finish("transcribe")} type="button" variant="ghost">View recording queue</Button>}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
