# Read earlier accepted corrections

**Owner** Grant McNatt

Choose an earlier accepted transcript revision to read, copy or export its exact
text. This works offline with a trusted saved transcript; it runs no correction
model. Reading an older revision leaves your latest acceptance and original
transcript unchanged.

## Choose a revision

1. Open a finished transcript from **History**, then **Review corrections**.
2. The latest accepted revision loads first. If more than one is saved,
   choose **Older** or **Newer** to move one step. Focus stays on the button
   when you reach an end. Use **Accepted revision** to jump directly to any
   saved version. The newest option is marked **Latest**.
3. Compare the selected **Saved revision N** with the original. When a new
   suggestion is also visible, expand **Read the previously accepted revision**
   to read the selected saved text separately.
4. Use **Copy saved correction** or **Export saved correction** for that selected
   revision. Copying a suggestion and saving a new revision remain separate actions.

Choose **Read original transcript** to revisit a passage while comparing versions.
The reader returns to your search and selected match for that recording. Escape
or **Close** returns focus to **Read original transcript**, with the same accepted
revision selected. Changing the recording or organization connection clears the
remembered passage. Playback uses the current permission for the original audio.

There is no history selector when only one revision is saved. If none is saved,
Yap says so. Selection reads existing history; it does not restore an older revision
as latest, accept new edits, delete revisions or repair damaged history. Saving a
new acceptance reloads the latest revision and resets an older selection, even
when its corrected text matches another revision.

## Export the selected text

Choose a new `.txt` file outside Yap's internal data folder. The default filename
is `transcript-corrected-rN.txt`. Export preserves the selected text's exact UTF-8
bytes and adds `.txt` if you omit an extension. Existing destinations are preserved.
Yap retains the native folder during the export. An unavailable or changed folder
can leave completion unconfirmed; inspect the destination before explicitly retrying.

The native worker reads the selected revision before the picker and again after
selection. A changed original, changed revision/count, or invalid history prevents
export. Selection stays disabled during export; finish or cancel the native picker
there. A saved receipt identifies the exported revision and destination.

A warning about an unconfirmed export means a file may already exist. Inspect the selected destination before trying again.

## Review the source word times for a saved revision

Open **Word timings for revision N** to see the selected words and their original start and end times. When every word has one possible match in source order, **Export word timings** saves the full set as JSON, including source indices, millisecond intervals and the revision digests. The table shows 20 words per page. The export includes all pages.

Schema version 1 identifies the source result (`sourceRevisionSha256`), the saved revision (`revision` and `acceptedRevisionSha256`) and its text (`correctedSha256`). Each word retains its accepted spelling, zero-based `sourceWordIndex`, `startMs` and `endMs`.

Omitting words, changing sentence punctuation or capitalizing the first letter can preserve a unique match. Substitutions, ambiguous repeated words and recordings without stored word times leave the timing export unavailable. The accepted text can still be read or exported offline.

## If saved history is unavailable

| What happens | Recovery |
| --- | --- |
| One or more revisions are missing | Choose **Restore revision N from backup…** and open its original correction JSON backup. Cancel leaves History ready to try again. |
| A revision is damaged and its expected bytes can be identified | Choose **Check backup for revision N…**. After it matches, move only the displayed damaged file to a private folder outside the recording. Leave its receipt in place, choose **Retry saved corrections**, then restore the exact backup. |
| History cannot be read | Use **Retry saved corrections** after checking the original and its revision files. |
| History changes while choosing an export destination | Use **Refresh saved corrections**, review the selected text, then export again. |
| Destination already exists or is unavailable | Choose another new filename or folder. |
| Export could not be confirmed | Check the chosen destination first; a file may exist. Retry only explicitly. |
| You switch transcripts or revisions during a read | Yap hides stale text and ignores that read's late result. |

Use **Back up saved revision** to keep the exact correction JSON. The local receipt or a retained successor records its digest. History names the next revision to restore and verifies the selected file, including renamed copies. A mismatch leaves the files untouched. After each restore, History checks the chain again before enabling Copy and Export.

## Source and history checks

Native recovery validates the complete ordered hash chain and binds **every entry**
to the current original transcript's source revision and text hash. It rereads the
trusted source before returning the selected entry and total revision count.
Limits remain **64 revisions**, **192 KiB per artifact** and **32,768 corrected
Unicode characters**. Linked, nonregular, oversized, malformed, incomplete or
staged histories are refused without cleanup.

The renderer sends an original transcript path and optional revision number;
it cannot supply corrected text or a revision-file path as authority. Existing
native source owners and the shared new-file export owner retain those decisions.

## Verification and remaining work

[Directory ownership](../evidence/export-directory-ownership/2026-10-03/verification.md)
records actual folder-substitution checks and platform limits.
[Selection evidence](../evidence/accepted-correction-selection/2026-10-03/verification.md)
records local checks and screen captures. [Export recovery](../evidence/transcript-export-recovery/2026-10-03/verification.md) records its separate verification status. Earlier
[latest-only recovery](../evidence/accepted-correction-recovery/2026-10-03/verification.md)
and [export](../evidence/accepted-correction-export/2026-10-03/verification.md)
receipts cover the earlier implementations. The [active queue](../plans/active/2026-10-02-yap-project-hill-climb.md) tracks installed checks and further recovery work.
