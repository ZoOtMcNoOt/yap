import { savedLiveSessionActionIdentity } from "@/native-history";
import { saveRecordingCopy } from "@/hooks/use-history-actions";
import type { TranscriptReviewFailure } from "@/hooks/use-transcript-file-actions";
import type { TimedExportFormat } from "@/speaker-transcript-export";
import type { ComponentProps } from "react";
import { toast } from "sonner";

import { HelpSheet } from "@/components/panels/help-sheet";
import { LanguageLabelCorrections } from "@/components/language-label-corrections";
import { SettingsSheet } from "@/components/panels/settings-sheet";
import { TranscriptPreviewDialog } from "@/components/transcript-preview-dialog";
import { TranscriptReviewDialog } from "@/components/transcript-review-dialog";
import type { useSettingsControl } from "@/hooks/use-settings-control";
import { historyCatalogEntryKey } from "@/history-catalog";
import type { TranscriptHistoryEntry } from "@/history-model";
import type { RecordingJobView } from "@/lib/recording-job";
import type { SpeakerTranscriptDetailState } from "@/lib/speaker-transcript";
import type { FixedBatchLanguageOption } from "@/language-preference";
import type { RailAction, SettingsTarget } from "@/lib/workspace";

const unavailableHistoryRetry = () => undefined;

type AppOverlaysProps = {
  closeHistoryReview: () => void;
  closeTranscriptPreview: () => void;
  copyTranscript: (item: RecordingJobView) => unknown;
  exportTranscript: (item: RecordingJobView) => unknown;
  exportBusy: boolean;
  onExportTimed?: (format: TimedExportFormat) => void;
  speakerFailure?: TranscriptReviewFailure;
  exportFailure?: { path: string; message: string };
  detailsOpen: boolean;
  settingsTarget?: SettingsTarget;
  helpOpen: boolean;
  historyJob: (entry: TranscriptHistoryEntry) => RecordingJobView;
  historyReviewOpen: boolean;
  onReviewCorrections?: () => void;
  originalPlaybackRequest?: ComponentProps<typeof TranscriptReviewDialog>["originalPlaybackRequest"];
  originalReaderOpener?: HTMLButtonElement;
  languageOptions: FixedBatchLanguageOption[];
  onDetailsOpenChange: (open: boolean) => void;
  onHelpOpenChange: (open: boolean) => void;
  openAppPath: (path: string) => unknown;
  openWorkspace: (action: RailAction) => void;
  previewEntry?: TranscriptHistoryEntry;
  previewTitle?: string;
  previewError: string;
  previewHistoryEntry: (entry: TranscriptHistoryEntry) => Promise<void>;
  previewText?: string;
  revealPath: (path: string) => unknown;
  reviewSearchQuery?: string;
  findVisit?: ComponentProps<typeof TranscriptReviewDialog>["findVisit"];
  knowledgeStaging?: ComponentProps<typeof TranscriptReviewDialog>["knowledgeStaging"];
  selectedHistoryItem?: RecordingJobView;
  selectedHistoryEntry?: TranscriptHistoryEntry;
  settings: ReturnType<typeof useSettingsControl>;
  speakerTranscript: SpeakerTranscriptDetailState;
  status: string;
  transcriptText: Record<string, string>;
  transcriptTextErrors: Record<string, string>;
  reloadTranscriptText: (path: string) => void;
};

export function AppOverlays({
  closeHistoryReview,
  closeTranscriptPreview,
  copyTranscript,
  exportTranscript,
  exportBusy,
  onExportTimed,
  speakerFailure,
  exportFailure,
  detailsOpen,
  settingsTarget,
  helpOpen,
  historyJob,
  historyReviewOpen,
  onReviewCorrections,
  originalReaderOpener,
  originalPlaybackRequest,
  languageOptions,
  onDetailsOpenChange,
  onHelpOpenChange,
  openAppPath,
  openWorkspace,
  previewEntry,
  previewError,
  previewTitle,
  previewHistoryEntry,
  previewText,
  revealPath,
  reviewSearchQuery,
  findVisit,
  knowledgeStaging,
  selectedHistoryItem,
  selectedHistoryEntry,
  settings,
  speakerTranscript,
  status,
  transcriptText,
  transcriptTextErrors,
  reloadTranscriptText,
}: AppOverlaysProps) {
  return (
    <>
      <SettingsSheet
        auth={settings.auth}
        busy={settings.busy}
        fallbackActionPending={settings.fallback.actionPending}
        fallbackInstallError={settings.fallback.installError}
        fallbackModel={settings.fallback.model}
        liveBusy={settings.live.busy}
        microphoneCheckPending={settings.live.microphoneCheckPending}
        liveStartPending={settings.live.startPending}
        liveLanguageRouting={settings.languageRouting}
        liveSettingsError={settings.live.settingsError}
        liveView={settings.live.view}
        localComputeTargets={settings.compute.targets}
        primaryLanguageError={settings.language.error}
        localDictationLanguages={settings.language.localLanguages}
        primaryLanguagePending={settings.language.pending}
        primaryLanguageStatus={settings.language.status}
        onCancelFallbackInstall={() => void settings.fallback.cancelInstall()}
        onConfirmPrimaryLanguage={async (languageBcp47) => {
          if (await settings.language.confirm(languageBcp47)) toast.success("Primary language saved");
        }}
        onInstallFallback={(options) => void settings.fallback.install(options)}
        onOpenChange={onDetailsOpenChange}
        onOpenFallbackFolder={() => void settings.fallback.openFolder()}
        languageDetector={settings.languageDetector}
        onPreflightLiveInput={settings.live.preflightInput}
        onRemoveFallback={() => void settings.fallback.remove()}
        onResetLiveHotkey={settings.live.resetHotkey}
        onResetLivePasteHotkey={settings.live.resetPasteHotkey}
        onSetFallbackEnabled={(enabled) => void settings.fallback.setEnabled(enabled)}
        onSetInputDevice={settings.live.updateInputDevice}
        onSetLiveCaptureMode={settings.live.updateCaptureMode}
        onSetLiveHotkey={settings.live.updateHotkey}
        onSetLiveOverlayEnabled={settings.live.updateOverlay}
        onSetLivePasteHotkey={settings.live.updatePasteHotkey}
        onSetLocalComputeTarget={(targetId) => void settings.compute.updateTarget(targetId)}
        onStartLive={settings.live.start}
        onStopLive={settings.live.stop}
        onVerifyFallback={() => void settings.fallback.verify()}
        open={detailsOpen}
        settingsTarget={settingsTarget}
        serverLabel={settings.serverLabel}
        serverSnapshot={settings.serverSnapshot}
        sileroVad={settings.vad}
        status={status}
      />
      <HelpSheet onOpenChange={onHelpOpenChange} onOpenSettings={() => openWorkspace("details")} open={helpOpen} />
      <TranscriptReviewDialog
        key={JSON.stringify([settings.serverSnapshot.authorityRevision, selectedHistoryEntry && historyCatalogEntryKey(selectedHistoryEntry)])}
        knowledgeStaging={knowledgeStaging}
        onSaveAudio={selectedHistoryEntry && savedLiveSessionActionIdentity(selectedHistoryEntry)
          ? () => void saveRecordingCopy(selectedHistoryEntry) : undefined}
        onExportTimed={onExportTimed}
        speakerFailure={speakerFailure}
        exportBusy={exportBusy}
        exportError={exportFailure?.path === selectedHistoryItem?.outputPath ? exportFailure?.message : undefined}
        onExport={exportTranscript}
        elapsedSeconds={0}
        item={selectedHistoryItem}
        languageLabelReview={selectedHistoryEntry?.origin === "remote" &&
          (selectedHistoryEntry.resultSummary?.languageStatus === "dynamic" ||
            selectedHistoryEntry.resultSummary?.languageStatus === "unknownSegments") ? (
            <LanguageLabelCorrections
              entry={selectedHistoryEntry}
              languageOptions={languageOptions}
            />
          ) : undefined}
        searchQuery={reviewSearchQuery}
        findVisit={findVisit}
        onCopy={copyTranscript}
        onCorrect={onReviewCorrections}
        originalPlaybackRequest={originalPlaybackRequest}
        returnFocusTo={originalReaderOpener}
        onOpen={(path) => void openAppPath(path)}
        onOpenChange={(open) => {
          if (!open) closeHistoryReview();
        }}
        onOpenHelp={() => openWorkspace("help")}
        onRetry={unavailableHistoryRetry}
        onReloadText={reloadTranscriptText}
        onReveal={(path) => void revealPath(path)}
        open={historyReviewOpen}
        running={false}
        speakerTranscript={speakerTranscript}
        text={selectedHistoryItem?.outputPath ? transcriptText[selectedHistoryItem.outputPath] : undefined}
        textError={selectedHistoryItem?.outputPath ? transcriptTextErrors[selectedHistoryItem.outputPath] : undefined}
      />
      <TranscriptPreviewDialog
        displayTitle={previewTitle}
        error={previewError}
        entry={!detailsOpen && !helpOpen && !historyReviewOpen ? previewEntry : undefined}
        onCopy={(entry) => void copyTranscript(historyJob(entry))}
        onOpen={(entry) => void openAppPath(entry.outputPath)}
        onOpenChange={(open) => {
          if (!open) closeTranscriptPreview();
        }}
        onReveal={(entry) => void revealPath(entry.outputPath)}
        onRetry={(entry) => void previewHistoryEntry(entry)}
        text={previewText}
      />
    </>
  );
}
