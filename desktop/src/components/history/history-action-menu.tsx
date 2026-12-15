import { ArrowClockwise as Recover } from "@phosphor-icons/react/ArrowClockwise";
import { Copy } from "@phosphor-icons/react/Copy";
import { Export } from "@phosphor-icons/react/Export";
import { EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { FileText } from "@phosphor-icons/react/FileText";
import { FolderOpen } from "@phosphor-icons/react/FolderOpen";
import { DotsThree as MoreHorizontal } from "@phosphor-icons/react/DotsThree";
import { Trash as Trash2 } from "@phosphor-icons/react/Trash";
import { TextT } from "@phosphor-icons/react/TextT";
import { memo, useRef, useState } from "react";

import { SavedDictationDialog } from "./saved-dictation-dialog";
import type { HistoryEntryActions } from "@/components/history/history-panel-contract";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  canDeleteTranscriptHistoryEntry,
  isAudioOnlySavedRecording,
  isRecoverableTranscriptHistoryEntry,
  isRecoveredAudioRecording,
  savedLiveSessionActionIdentity,
  isUntrustedNativeLiveTranscriptHistoryEntry,
  recoverableLiveSessionActionIdentity,
} from "@/native-history";
import { saveRecordingCopy } from "@/hooks/use-history-actions";
import type { TranscriptHistoryEntry } from "@/history-model";

export const HistoryActionMenu = memo(function HistoryActionMenu({
  actions,
  entry,
  isPrimaryAction,
  name,
}: {
  actions: HistoryEntryActions;
  entry: TranscriptHistoryEntry;
  isPrimaryAction: boolean;
  name: string;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [replayTrigger, setReplayTrigger] = useState<HTMLElement>();
  const saved = savedLiveSessionActionIdentity(entry);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const canDelete = canDeleteTranscriptHistoryEntry(entry);
  const recoverable = isRecoverableTranscriptHistoryEntry(entry);
  const recoverableIdentity = recoverableLiveSessionActionIdentity(entry);
  const audioOnly = isAudioOnlySavedRecording(entry);
  const hideOnly = isUntrustedNativeLiveTranscriptHistoryEntry(entry);

  function hide() {
    if (menuTrigger.current) actions.onHide(entry, menuTrigger.current);
  }

  return (
    <>
      <DropdownMenu onOpenChange={setMenuOpen} open={menuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`Actions for ${name}`}
            data-history-actions
            data-history-result={isPrimaryAction ? "" : undefined}
            ref={menuTrigger}
            onClick={(event) => {
              event.stopPropagation();
              // Radix handles pointer-down and keyboard activation. Assistive
              // technology can send only a click, with no preceding pointer.
              if (event.detail === 0) setMenuOpen(open => !open);
            }}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()} onCloseAutoFocus={(event) => {
          if (confirmDelete || replayTrigger) event.preventDefault();
        }}>
          <DropdownMenuLabel>{recoverable ? "Partial" : audioOnly ? "Recording" : "Transcript"}</DropdownMenuLabel>
          {recoverable ? (
            <DropdownMenuGroup>
              {recoverableIdentity && isRecoveredAudioRecording(entry) ? (
                <>
                  <DropdownMenuItem onSelect={() => actions.onOpen(entry)}>
                    <FileText />
                    Open recovered recording
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => actions.onExportRecovered(recoverableIdentity.sessionId)}>
                    <Export />
                    Export recovered WAV…
                  </DropdownMenuItem>
                </>
              ) : recoverableIdentity ? (
                <DropdownMenuItem onSelect={() => actions.onRecover(entry)}>
                  <Recover />
                  Recover
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={hide}>
                <EyeSlash />
                Hide
              </DropdownMenuItem>
              {recoverableIdentity ? (
                <DropdownMenuItem
                  onSelect={(event) => {
                    event.preventDefault();
                    setMenuOpen(false);
                    setConfirmDelete(true);
                  }}
                  variant="destructive"
                >
                  <Trash2 />
                  Delete
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          ) : hideOnly ? (
            <DropdownMenuItem onSelect={hide}>
              <EyeSlash />
              Hide
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuGroup>
                {!audioOnly && <>
                  <DropdownMenuItem onSelect={() => actions.onPreview(entry)}>
                    <FileText />
                    Preview
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => actions.onCopy(entry)}>
                    <Copy />
                    Copy transcript
                  </DropdownMenuItem>
                </>}
                <DropdownMenuItem onSelect={() => actions.onOpen(entry)}>
                  <FileText />
                  {audioOnly ? "Open recording" : "Open file"}
                </DropdownMenuItem>
                {saved && (
                  <DropdownMenuItem onSelect={() => void saveRecordingCopy(entry)}>
                    <Export />
                    Save WAV copy…
                  </DropdownMenuItem>
                )}
                {saved && (audioOnly || entry.warning) && (
                  <DropdownMenuItem onSelect={() => setReplayTrigger(menuTrigger.current ?? undefined)}>
                    <TextT />
                    Transcribe on this device…
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => actions.onReveal(entry)}>
                  <FolderOpen />
                  Show in folder
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={hide}>
                <EyeSlash />
                Hide
              </DropdownMenuItem>
            </>
          )}
          {!recoverable && canDelete ? (
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault();
                setMenuOpen(false);
                setConfirmDelete(true);
              }}
              variant="destructive"
            >
              <Trash2 />
              Delete
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {replayTrigger && saved && (
        <SavedDictationDialog
          key={saved.sessionId}
          name={name}
          sessionId={saved.sessionId}
          trigger={replayTrigger}
          onClose={() => setReplayTrigger(undefined)}
        />
      )}

      <AlertDialog onOpenChange={setConfirmDelete} open={confirmDelete}>
        <AlertDialogContent onClick={(event) => event.stopPropagation()} onCloseAutoFocus={(event) => {
          event.preventDefault();
          menuTrigger.current?.focus();
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete from device?</AlertDialogTitle>
            <AlertDialogDescription>
              {recoverable
                ? "This deletes the partial recording from this device. It cannot be recovered afterward."
                : "This deletes the saved transcript. If the recording was captured by Yap, that audio file is deleted too."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => recoverable ? actions.onDeleteRecoverable(entry) : actions.onDelete(entry)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
});
