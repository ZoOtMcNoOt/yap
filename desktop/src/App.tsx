import { localCaptureTitles } from "@/lib/local-capture-titles";
import { useHistoryCalendar } from "@/hooks/use-history-calendar";
import type { TimedExportFormat } from "@/speaker-transcript-export";
import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { AppChrome } from "@/components/app/app-chrome";
import { AppOverlays } from "@/components/app/app-overlays";
import { AppSidebar } from "@/components/app/app-sidebar";
import { LocalServerOfferBanner } from "@/components/app/local-server-offer-banner";
import { FirstRunTakeover } from "@/components/onboarding/first-run-takeover";
import { DropHero } from "@/components/panels/drop-hero";
import { HistoryPanel } from "@/components/panels/history-panel";
import { TranscriptCorrectionPanel } from "@/components/panels/transcript-correction-panel";
import { LibrarianPanel } from "@/components/panels/librarian-panel";
import { QueuePanel } from "@/components/panels/queue-panel";
import { TranscriptPanel } from "@/components/panels/transcript-panel";
import { WorkspaceHeader } from "@/components/panels/workspace-header";
import { useHistoryActions } from "@/hooks/use-history-actions";
import { useArchivistIngestion } from "@/components/archivist/use-archivist-ingestion";
import { useRecordingJobs } from "@/hooks/use-imported-recording-queue";
import { useHistoryCatalogSync } from "@/hooks/use-history-catalog-sync";
import { useHistorySpeakerTranscript } from "@/hooks/use-history-speaker-transcript";
import { useRecordingSelection } from "@/hooks/use-recording-selection";
import { useRecordingDrop } from "@/hooks/use-recording-drop";
import { useLocalServerOffer } from "@/hooks/use-local-server-offer";
import { useSettingsControl } from "@/hooks/use-settings-control";
import { useTranscriptFileActions } from "@/hooks/use-transcript-file-actions";
import { useTranscriptPreview } from "@/hooks/use-transcript-preview";
import { useTranscriptText } from "@/hooks/use-transcript-text";
import { useTranscriptHistory } from "@/hooks/use-transcript-history";
import { useWorkspaceNavigation } from "@/hooks/use-workspace-navigation";
import { type TranscriptHistoryEntry } from "@/history-model";
import { isAudioOnlySavedRecording, isRecoverableTranscriptHistoryEntry, savedLiveSessionActionIdentity } from "@/native-history";
import { isRecordingFinished } from "@/lib/recording-job";
import { workspaceCopy } from "@/lib/workspace";
import { fireAndReport } from "@/lib/fire-and-report";
import { historyCatalogEntryKey, nativeHistoryIdentity } from "@/history-catalog";
import type { TranscriptFindPlace } from "@/components/transcript-reading";
import { cn } from "@/lib/utils";
import { serverCanRouteImportedRecording } from "@/server";
import {
  fixedBatchLanguageOptions,
  recordingImportLanguageOptions,
} from "@/language-preference";

function reportRecordingAction(action: () => unknown, message: string) {
  fireAndReport(action, (error) => toast.error(`${message}: ${error.message}`));
}

export default function App() {
  const [status, setStatus] = useState("Starting");
  const [recordingLanguageOptionId, setRecordingLanguageOptionId] = useState<string | null>(null);
  const workspaceHeadingRef = useRef<HTMLHeadingElement>(null);
  const importHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusImportsOnMount = useRef(false);
  const activeFindPlace = useRef<TranscriptFindPlace>(undefined);
  const correctionPassage = useRef<{ entryKey: string; authority: string; place: TranscriptFindPlace }>(undefined);
  const focusCorrectionsOnMount = useRef(false);
  const attachCorrectionHeading = useCallback((heading: HTMLDivElement | null) => {
    if (heading && focusCorrectionsOnMount.current) {
      focusCorrectionsOnMount.current = false;
      heading.focus();
    }
  }, []);
  const attachImportHeading = useCallback((heading: HTMLHeadingElement | null) => {
    importHeadingRef.current = heading;
    if (heading && focusImportsOnMount.current) {
      focusImportsOnMount.current = false;
      heading.focus();
    }
  }, []);
  const queueFailureRef = useRef<HTMLDivElement>(null);
  const queueHeadingRef = useRef<HTMLHeadingElement>(null);
  const retryFocus = useRef<HTMLButtonElement | null>(null);
  const settingsRefreshRef = useRef<() => Promise<void>>(async () => undefined);
  const {
    clearTranscriptText,
    forgetTranscriptText,
    loadTranscriptPreviewText,
    loadTranscriptText,
    transcriptText,
    transcriptTextErrors,
  } = useTranscriptText();
  const {
    addRecordings: pickImportedRecordings,
    clearQueue,
    clearing,
    confirmLanguage,
    queue,
    queueStatus,
    retryQueue,
    removeItem,
    retryItem,
  } = useRecordingJobs(clearTranscriptText);
  const {
    copyTranscript,
    exportTranscript,
    exportBusy,
    exportFailure,
    exportAcceptedCorrection,
    exportTimedSpeakerTranscript,
    speakerExportFailure,
    acceptedExportFailure,
    openAppPath,
    revealPath,
  } = useTranscriptFileActions();
  const {
    captureNativeHistoryReconciliation,
    forgetHistoryEntry,
    history,
    replaceRecoveredHistoryEntry,
    rememberHiddenHistoryEntry,
  } = useTranscriptHistory();
  const calendar = useHistoryCalendar();
  const captureTitles = useMemo(() => localCaptureTitles(history, calendar), [history, calendar]);
  const {
    activeRail,
    detailsOpen,
    settingsTarget,
    helpOpen,
    onDetailsOpenChange,
    onHelpOpenChange,
    openWorkspace,
    showDetails,
    workspaceView,
  } = useWorkspaceNavigation({
    onOpenDetails: () => void settingsRefreshRef.current(),
  });
  const settings = useSettingsControl({
    onStatusChange: setStatus,
  });
  const {
    clearHistorySelectionIf,
    closeHistoryReview,
    displayedHistoryEntry,
    historyJob,
    historyReviewOpen,
    citedPassages,
    reviewSearchQuery,
    selectHistoryEntry,
    selectQueueItem,
    recordingForMeeting,
    readOriginalFromCorrection,
    originalReaderOpener,
    originalPlaybackRequest,
    reviewItem,
    reviewEntry,
    selectedHistoryOutput,
    selectedId,
    selectedItem,
  } = useRecordingSelection({
    captureTitles,
    history, queue, authorityRevision: settings.serverSnapshot.authorityRevision,
    reviewWorkspace: !detailsOpen && !helpOpen && (workspaceView === "home" || workspaceView === "correct" || workspaceView === "knowledge") ? workspaceView : undefined,
  });
  const { detail: speakerTranscript, refresh: refreshSpeakerTranscript, invalidate: invalidateSpeakerTranscript } = useHistorySpeakerTranscript(displayedHistoryEntry);
  const speakerExportIdentity = displayedHistoryEntry?.origin === "remote" && displayedHistoryEntry.sessionId && speakerTranscript.status === "ready"
    ? { outputPath: displayedHistoryEntry.outputPath, sessionId: displayedHistoryEntry.sessionId, sourceResultSha256: speakerTranscript.sourceResultSha256 }
    : undefined;
  const speakerExportKey = JSON.stringify([speakerExportIdentity, workspaceView, historyReviewOpen, detailsOpen, helpOpen]);
  const speakerExportSelection = useRef({ key: speakerExportKey, version: 0 });
  if (speakerExportSelection.current.key !== speakerExportKey) {
    speakerExportSelection.current = { key: speakerExportKey, version: speakerExportSelection.current.version + 1 };
  }
  const speakerExportScope = `${speakerExportKey}:${speakerExportSelection.current.version}`;
  const onExportTimed = speakerExportIdentity ? (format: TimedExportFormat) => {
    const selection = speakerExportSelection.current;
    void exportTimedSpeakerTranscript(speakerExportIdentity, format, speakerExportScope, () => speakerExportSelection.current === selection, invalidateSpeakerTranscript);
  } : undefined;
  const speakerFailure = speakerTranscript.status === "error" || speakerTranscript.status === "invalidated"
    ? { message: speakerTranscript.message, refresh: refreshSpeakerTranscript }
    : speakerExportFailure?.scope === speakerExportScope ? speakerExportFailure : undefined;
  const stagingRecordingId = selectedItem?.route === "serverBatch" && isRecordingFinished(selectedItem.status)
    ? queue.find(job => job.id === selectedItem.id)?.id ?? displayedHistoryEntry?.recordingId
    : undefined;
  const recordingDrop = useRecordingDrop();
  const onNativeTranscriptSaved = useCallback((entry: TranscriptHistoryEntry) => {
    const audioOnly = isAudioOnlySavedRecording(entry);
    const partial = isRecoverableTranscriptHistoryEntry(entry);
    toast[entry.warning ? "warning" : "success"](
      entry.warning ?? (audioOnly ? "Recording saved" : entry.origin === "remote" ? "Server transcript saved" : "Live transcript saved"),
      {
        duration: 10000,
        description: entry.name,
        action: {
          label: audioOnly ? "Open recording" : partial ? "View in Home" : "Review transcript",
          onClick: () => {
            if (audioOnly) { void openAppPath(entry.sourcePath); return; }
            if (partial) { openWorkspace("home"); return; }
            selectHistoryEntry(entry);
            openWorkspace("home");
            void loadTranscriptText(entry.outputPath).catch(() => undefined);
          },
        },
      },
    );
  }, [loadTranscriptText, openAppPath, openWorkspace, selectHistoryEntry]);
  const { catalogState, retryCatalog } = useHistoryCatalogSync({
    captureNativeHistoryReconciliation,
    onSaved: onNativeTranscriptSaved,
  });
  const historyActions = useHistoryActions({
    clearHistorySelectionIf,
    forgetHistoryEntry,
    forgetTranscriptText,
    replaceRecoveredHistoryEntry,
    rememberHiddenHistoryEntry,
    selectHistoryEntry,
  });
  const localServer = useLocalServerOffer({ serverState: settings.serverState });
  const stagingAvailable = settings.serverState === "ready" && settings.serverSnapshot.capabilities.archivistIngestions;
  const stagingCanReconnect = settings.serverState === "connecting" || settings.serverState === "retrying" || settings.serverState === "offline";
  const archivist = useArchivistIngestion({
    authorityRevision: settings.serverSnapshot.authorityRevision,
    available: stagingAvailable,
    recordingId: stagingAvailable || stagingCanReconnect ? stagingRecordingId : undefined,
  });
  const languageCatalog = settings.language.status?.capabilityCatalog;
  const languageOptions = useMemo(
    () => fixedBatchLanguageOptions(languageCatalog),
    [languageCatalog],
  );
  const recordingServiceUnavailable = settings.serverState === "ready"
    && !serverCanRouteImportedRecording(settings.serverSnapshot);
  const importLanguageOptions = useMemo(
    () => recordingImportLanguageOptions(recordingServiceUnavailable ? null : languageCatalog),
    [languageCatalog, recordingServiceUnavailable],
  );
  const primaryLanguageBcp47 = settings.language.status?.confirmedLanguageBcp47 ?? null;
  useEffect(() => {
    setRecordingLanguageOptionId((current) => {
      if (current && importLanguageOptions.some((option) => option.id === current)) {
        return current;
      }
      const primaryId = primaryLanguageBcp47 ? `fixed:${primaryLanguageBcp47}` : null;
      return importLanguageOptions.some((option) => option.id === primaryId)
        ? primaryId
        : null;
    });
  }, [importLanguageOptions, primaryLanguageBcp47]);
  const selectedImportLanguage = importLanguageOptions.find(({ id }) => id === recordingLanguageOptionId);
  const canPickFiles = Boolean(selectedImportLanguage && languageCatalog?.catalogRevision);
  const addRecordings = useCallback(async () => {
    const catalogRevision = languageCatalog?.catalogRevision;
    const option = selectedImportLanguage;
    if (!option || !catalogRevision) {
      throw new Error("Confirm a currently supported recording language in Settings first.");
    }
    const selectedQueueId = await pickImportedRecordings(option.mode === "dynamic"
      ? { mode: "dynamic", catalogRevision }
      : { mode: "fixed", languageBcp47: option.languageBcp47, catalogRevision });
    if (selectedQueueId === undefined) return;
    openWorkspace("transcribe");
    selectQueueItem(selectedQueueId);
  }, [
    languageCatalog?.catalogRevision,
    openWorkspace,
    pickImportedRecordings,
    selectedImportLanguage,
    selectQueueItem,
  ]);
  const confirmQueuedLanguage = useCallback(async (jobId: string, languageBcp47: string) => {
    const catalogRevision = languageCatalog?.catalogRevision;
    if (!catalogRevision) {
      throw new Error("Current server language capabilities are unavailable.");
    }
    await confirmLanguage(jobId, languageBcp47, catalogRevision);
  }, [confirmLanguage, languageCatalog?.catalogRevision]);
  settingsRefreshRef.current = settings.refresh;
  const workspace = workspaceCopy[workspaceView];
  const showQueue = workspaceView === "transcribe";
  const showHistory = workspaceView === "home";
  const showTranscript = workspaceView === "transcribe" || workspaceView === "correct";
  const showCorrection = workspaceView === "correct";
  const correctionEntryKey = displayedHistoryEntry && historyCatalogEntryKey(displayedHistoryEntry);
  const authority = settings.serverSnapshot.authorityRevision;
  const sameCorrection = showCorrection && correctionPassage.current?.entryKey === correctionEntryKey
    && correctionPassage.current?.authority === authority;
  useEffect(() => {
    if (!sameCorrection) correctionPassage.current = undefined;
  }, [sameCorrection]);

  const showKnowledge = workspaceView === "knowledge";

  useEffect(() => {
    if ((showTranscript || historyReviewOpen) && selectedItem?.outputPath && !transcriptTextErrors[selectedItem.outputPath]
      && !Object.prototype.hasOwnProperty.call(transcriptText, selectedItem.outputPath)) {
      void loadTranscriptText(selectedItem.outputPath).catch(() => toast.error("Preview unavailable"));
    }
  }, [historyReviewOpen, loadTranscriptText, selectedItem?.outputPath, showTranscript, transcriptText, transcriptTextErrors]);

  function goToTranscribe() {
    openWorkspace("transcribe");
  }

  function showImportOptions() {
    goToTranscribe();
    if (importHeadingRef.current) importHeadingRef.current.focus();
    else focusImportsOnMount.current = true;
  }

  async function pickFiles() {
    if (!isTauri()) {
      toast.info("Preview only");
      return;
    }

    try {
      await addRecordings();
    } catch (error) {
      toast.error(`Picker failed: ${String(error)}`);
    }
  }

  const loadHistoryPreviewText = useCallback(
    (entry: TranscriptHistoryEntry) => loadTranscriptPreviewText(entry.outputPath),
    [loadTranscriptPreviewText],
  );
  const {
    closeTranscriptPreview,
    previewEntry,
    previewError,
    previewHistoryEntry,
    previewText,
  } = useTranscriptPreview(loadHistoryPreviewText);

  function rememberCorrectionPassage() {
    const place = activeFindPlace.current;
    correctionPassage.current = correctionEntryKey && place ? { entryKey: correctionEntryKey, authority, place } : undefined;
  }

  function openHistoryEntry(entry: TranscriptHistoryEntry, searchQuery?: string) {
    selectHistoryEntry(entry, searchQuery);
    openWorkspace("home");
  }

  useEffect(() => () => { retryFocus.current = null; }, [authority, workspaceView, detailsOpen, helpOpen]);

  async function retryFromPanel(id: string, opener: HTMLButtonElement) {
    const heading = queueHeadingRef.current;
    if (!heading || opener !== document.activeElement || workspaceView !== "transcribe") {
      return retryItem(id);
    }

    retryFocus.current = opener;
    function leave() {
      if (retryFocus.current === opener) retryFocus.current = null;
    }
    function moved(event: FocusEvent) {
      if (event.target !== opener) leave();
    }
    document.addEventListener("focusin", moved);
    window.addEventListener("blur", leave);
    try {
      await retryItem(id);
      if (retryFocus.current === opener && heading.isConnected &&
          (document.activeElement === opener || (!opener.isConnected && document.activeElement === document.body))) {
        heading.focus();
      }
    } finally {
      leave();
      document.removeEventListener("focusin", moved);
      window.removeEventListener("blur", leave);
    }
  }

  const workspaceLeftPane = (
    <>
      {showQueue ? (
        <QueuePanel
          clearing={clearing}
          headingRef={queueHeadingRef}
          queueStatus={queueStatus}
          onRetryQueue={retryQueue}
          onClear={(items) => reportRecordingAction(() => clearQueue(items), "Could not clear queue")}
          onConfirmLanguage={confirmQueuedLanguage}
          onRemove={(id) => reportRecordingAction(() => removeItem(id), "Could not remove recording")}
          onReveal={(path) => void revealPath(path)}
          onSelect={(id) => {
            retryFocus.current = null;
            if (queue.some((item) => item.id === id && item.status === "failed")) {
              // Focus the newly mounted alert before the user can move elsewhere.
              flushSync(() => selectQueueItem(id));
              queueFailureRef.current?.focus();
            } else {
              selectQueueItem(id);
            }
          }}
          queue={queue}
          languageOptions={languageOptions}
          selectedId={selectedId}
        />
      ) : null}

      {showHistory ? (
        <HistoryPanel
          calendar={calendar}
          captureTitles={captureTitles}
          authorityRevision={authority}
          catalogState={catalogState}
          entries={history}
          onCopy={(entry) => void copyTranscript(historyJob(entry))}
          onDelete={(entry) => void historyActions.deleteHistoryEntry(entry)}
          onDeleteRecoverable={(entry) => void historyActions.deleteRecoverableHistoryEntry(entry)}
          onHide={historyActions.hideHistoryEntry}
          onLoadPreviewText={loadHistoryPreviewText}
          onOpen={(entry) => void openAppPath(entry.outputPath)}
          onOpenHelp={() => openWorkspace("help")}
          onPreview={(entry) => void previewHistoryEntry(entry)}
          onReveal={(entry) => void revealPath(entry.outputPath)}
          onExportRecovered={historyActions.exportRecoveredWav}
          onRecover={(entry) => void historyActions.recoverHistoryEntry(entry)}
          onRetryCatalog={retryCatalog}
          onSelect={openHistoryEntry}
          onTranscribe={goToTranscribe}
          selectedOutputPath={selectedHistoryOutput}
        />
      ) : null}

      {showCorrection ? (
        <TranscriptCorrectionPanel
          key={JSON.stringify([authority, correctionEntryKey])}
          headingRef={attachCorrectionHeading}
          exportBusy={exportBusy}
          exportFailure={acceptedExportFailure}
          onExportAccepted={exportAcceptedCorrection}
          available={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.transcriptCorrection}
          item={selectedItem}
          onOpenHelp={() => openWorkspace("help")}
          onOpenHistory={() => openWorkspace("home")}
          onListenToOriginal={displayedHistoryEntry && !displayedHistoryEntry.warning
            && displayedHistoryEntry.sourcePath !== displayedHistoryEntry.outputPath && savedLiveSessionActionIdentity(displayedHistoryEntry)
            ? opener => readOriginalFromCorrection(opener, "playback") : undefined}
          onFindOriginalWord={displayedHistoryEntry?.origin === "remote" && !displayedHistoryEntry.warning
            && displayedHistoryEntry.resultSummary?.timingStatus === "available"
            && !displayedHistoryEntry.speakerTranscriptAvailable && /[.]wav$/i.test(displayedHistoryEntry.sourcePath)
            ? (opener, sourceResultSha256) => {
              const identity = nativeHistoryIdentity(displayedHistoryEntry);
              if (identity) readOriginalFromCorrection(opener, { identity, sourceResultSha256 });
            } : undefined}
          onReadOriginal={displayedHistoryEntry ? readOriginalFromCorrection : undefined}
          onOpenSettings={() => openWorkspace("details", "server")}
          originalText={selectedItem?.outputPath ? transcriptText[selectedItem.outputPath] : undefined}
        />
      ) : null}

      {showKnowledge ? (
        <LibrarianPanel
          recordingForMeeting={recordingForMeeting}
          serverSnapshot={settings.serverSnapshot}
          auditorAvailable={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.auditorReports}
          analystAvailable={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.analystAnswers}
          available={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.librarianQueries}
          coordinatorAvailable={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.coordinatorBundles}
          curatorAvailable={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.curatorProposals}
          onOpenSettings={() => openWorkspace("details", "server")}
          studentAvailable={settings.serverSnapshot.state === "ready"
            && settings.serverSnapshot.capabilities.studentQuestions}
        />
      ) : null}
    </>
  );
  const workspaceTranscriptPane = showTranscript ? (
    <div className="h-full min-w-0">
      <TranscriptPanel
        failureRef={queueFailureRef}
        replacementAction={canPickFiles
          ? { label: "Choose another file", run: pickFiles }
          : { label: "Show import options", run: showImportOptions }}
        exportBusy={exportBusy}
        onExportTimed={onExportTimed}
        speakerFailure={speakerFailure}
        exportError={exportFailure?.path === selectedItem?.outputPath ? exportFailure?.message : undefined}
        onExport={exportTranscript}
        elapsedSeconds={0}
        item={selectedItem}
        knowledgeStaging={stagingRecordingId ? archivist : undefined}
        onCopy={copyTranscript}
        onOpen={(path) => void openAppPath(path)}
        onOpenHelp={() => openWorkspace("help")}
        onRetry={(id, opener) => reportRecordingAction(() => retryFromPanel(id, opener), "Could not retry recording")}
        onReloadText={(path) => void loadTranscriptText(path).catch(() => toast.error("Transcript unavailable"))}
        onReveal={(path) => void revealPath(path)}
        running={false}
        speakerTranscript={speakerTranscript}
        text={selectedItem?.outputPath ? transcriptText[selectedItem.outputPath] : undefined}
        textError={selectedItem?.outputPath ? transcriptTextErrors[selectedItem.outputPath] : undefined}
      />
    </div>
  ) : null;
  const workspaceMain = (
    <div
      className={cn(
        "grid w-full min-w-0 gap-5",
        showTranscript
          ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.78fr)]"
          : "grid-cols-1",
      )}
    >
      {workspaceLeftPane}
      {workspaceTranscriptPane}
    </div>
  );
  const appWorkspace = (
    <section className="surface-workspace scrollbar-none h-full min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-card p-4">
      <WorkspaceHeader
        auth={settings.auth}
        description={workspace.description}
        historyCount={history.length}
        headingRef={workspaceHeadingRef}
        onOpenDetails={() => openWorkspace("details")}
        serverSnapshot={settings.serverSnapshot}
        status={status}
        title={workspace.title}
      />

      <LocalServerOfferBanner
        busy={localServer.busy}
        error={localServer.error}
        offer={localServer.offer}
        onConnect={() => void localServer.connect()}
        onDismiss={localServer.dismiss}
      />

      {workspaceView === "transcribe" ? (
        <DropHero
          canPickFiles={canPickFiles}
          headingRef={attachImportHeading}
          dragging={recordingDrop.dragging}
          onDragLeave={recordingDrop.onDragLeave}
          onDragOver={recordingDrop.onDragOver}
          onDrop={recordingDrop.onDrop}
          languageOptions={importLanguageOptions}
          onLanguageChange={setRecordingLanguageOptionId}
          onOpenHelp={() => openWorkspace("help")}
          onPickFiles={() => void pickFiles()}
          onInspectServerSettings={() => showDetails("server")}
          onOpenSettings={() => openWorkspace("details", "server")}
          serverState={recordingServiceUnavailable ? "noRecordingService" : settings.serverState}
          loadingLanguages={settings.language.pending}
          onRetryConnection={() => reportRecordingAction(settings.refreshServerState, "Could not retry the connection")}
          onReloadLanguages={() => reportRecordingAction(settings.language.reload, "Could not load recording languages")}
          selectedLanguageOptionId={recordingLanguageOptionId}
        />
      ) : null}

      <section className="mt-7 w-full min-w-0">
        {workspaceMain}
      </section>
    </section>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background text-foreground">
      <AppSidebar active={activeRail} onAction={openWorkspace} />
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <AppChrome />
        <div className="min-h-0 w-full min-w-0 flex-1 overflow-hidden bg-background pb-4 pr-4 pt-0">
          {appWorkspace}
        </div>
      </main>
      <AppOverlays
        onExportTimed={onExportTimed}
        speakerFailure={speakerFailure}
        closeHistoryReview={() => {
          if (showCorrection && historyReviewOpen) rememberCorrectionPassage();
          closeHistoryReview();
        }}
        closeTranscriptPreview={closeTranscriptPreview}
        copyTranscript={copyTranscript}
        exportTranscript={exportTranscript}
        exportBusy={exportBusy}
        exportFailure={exportFailure}
        detailsOpen={detailsOpen}
        settingsTarget={settingsTarget}
        helpOpen={helpOpen}
        historyJob={historyJob}
        historyReviewOpen={historyReviewOpen}
        originalReaderOpener={originalReaderOpener}
        originalPlaybackRequest={originalPlaybackRequest}
        findVisit={{ citedPassages, current: activeFindPlace, initial: sameCorrection ? correctionPassage.current?.place : undefined }}
        onReviewCorrections={showHistory && historyReviewOpen ? () => {
          rememberCorrectionPassage();
          focusCorrectionsOnMount.current = true;
          closeHistoryReview();
          openWorkspace("correct");
        } : undefined}
        languageOptions={languageOptions}
        onDetailsOpenChange={onDetailsOpenChange}
        onHelpOpenChange={onHelpOpenChange}
        openAppPath={openAppPath}
        openWorkspace={openWorkspace}
        previewEntry={previewEntry}
        previewTitle={previewEntry && captureTitles.get(previewEntry.outputPath)}
        previewError={previewError}
        previewHistoryEntry={previewHistoryEntry}
        previewText={previewText}
        revealPath={revealPath}
        reviewSearchQuery={reviewSearchQuery}
        knowledgeStaging={(stagingAvailable || archivist.active) && stagingRecordingId && reviewEntry?.recordingId === stagingRecordingId
          ? archivist : undefined}
        selectedHistoryItem={reviewItem}
        selectedHistoryEntry={reviewEntry}
        speakerTranscript={speakerTranscript}
        settings={settings}
        status={status}
        transcriptText={transcriptText}
        transcriptTextErrors={transcriptTextErrors}
        reloadTranscriptText={(path) => void loadTranscriptText(path).catch(() => toast.error("Transcript unavailable"))}
      />
      <FirstRunTakeover
        language={settings.language}
        fallbackModel={settings.fallback.model}
        onFinish={(destination) => {
          workspaceHeadingRef.current?.focus();
          if (destination === "transcribe") {
            showImportOptions();
          } else if (destination === "home") {
            openWorkspace(destination);
          } else if (destination) {
            openWorkspace("details", destination);
          }
        }}
        serverSnapshot={settings.serverSnapshot}
      />
    </div>
  );
}
