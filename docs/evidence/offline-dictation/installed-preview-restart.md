# Offline preview after reinstall and restart

**Software verified on 15 December 2026.** [PR #437](https://github.com/ZoOtMcNoOt/yap/pull/437) merged at [a4919d08](https://github.com/ZoOtMcNoOt/yap/commit/a4919d088d763262dbb9b4b8b6bf85e9b2bb91f8). The merged source tree matched the reviewed test tree `825b96c5a25f1c3c1dc069e61d4d46dda24353b8`.

The pinned recognizer check explicitly ran the worker test on [Linux](https://github.com/ZoOtMcNoOt/yap/actions/runs/49617794525/job/152804992479), [Windows](https://github.com/ZoOtMcNoOt/yap/actions/runs/49617794210/job/152804562568) and [macOS](https://github.com/ZoOtMcNoOt/yap/actions/runs/49617794525/job/152804992516) at `7df4d2b0`. The two speech sessions in each of those native jobs had zero word errors. Each silence check returned an empty transcript.

## Installed Debian client

The standard debug build used locked dependencies without the WDIO feature. The initial bundle exceeded temporary disk space. Tauri bundled the same compiled executable on a larger volume. A disposable Debian 13 container installed the package using apt. After disconnecting the network, the harness checked for loopback only. A non-root user ran the installed client with a private Xvfb display, keyboard, clipboard, PulseAudio monitor and read-only model directory.

- Package `Yap_0.1.0_amd64.deb` SHA-256 `aed97ea417535993ac71a990e056fe20c83763096db03dc04342aee4cfdd02ce`
- Original, bundled and installed `/usr/bin/yap-desktop` SHA-256 `37ebfe81509e99a02e975b885cb848f0171551c141d99605d019d33900211e6d`

Follow the [live shortcut and saved preview procedure](https://github.com/ZoOtMcNoOt/yap/blob/a4919d088d763262dbb9b4b8b6bf85e9b2bb91f8/docs/evidence/offline-dictation/reusing-live-recognizer.md) with the pinned Nemotron 3.5 ASR streaming 0.6B 1120 ms INT8 model. Start with a fresh en-US profile per row. Interrupt at 15%, retry, then dictate again.

| Interruption | Live sessions | Retry to Copy | Loads in first process | Files verified after restart |
| --- | ---: | ---: | ---: | ---: |
| Live shortcut | 3 | 2.087 s | 1 | 18 |
| Cancel | 2 | 2.304 s | 1 | 13 |

The shortcut stopped the preview. Cancel returned focus to the same recording’s Actions menu. Both retries copied all 23 reference words. Each original set of three files remained byte-identical. All ten recording and recognition sink reports had zero drops.

For each profile, run the [installed dictation receipt check](https://github.com/ZoOtMcNoOt/yap/blob/a4919d088d763262dbb9b4b8b6bf85e9b2bb91f8/verification/check-installed-dictation.py) on every new live session, and hash every file in the recordings directory. Relaunch offline with the same profile, open the original audio-only row, transcribe, copy and close it. Check receipts and all file hashes again.

The five live sessions had 124,907, 125,049, 124,701, 124,974 and 124,140 frames. All had complete first revisions, complete language coverage and zero word errors on LibriSpeech 2086-149220-0033. Both restarted processes loaded the model once and copied the same 23 words. All receipts and all 31 file hashes matched.

This exercise used a virtual microphone and a short English fixture. It leaves physical input, production installers, representative recordings, device performance and enterprise qualification open.

## Windows startup and Copy

The [first Windows job](https://github.com/ZoOtMcNoOt/yap/actions/runs/49621014303/job/152815986243) copied from the filtered reader and exported the exact WAV. A subsequent reader Copy retained the disposable marker. The sequence number did not change and UI Automation reported a focused button with no activation event. [Two](https://github.com/ZoOtMcNoOt/yap/actions/runs/49508950673/job/152418339795) [earlier jobs](https://github.com/ZoOtMcNoOt/yap/actions/runs/49513168151/job/152432907476) had the same timeout at different points in the flow. Save alone does not account for the observations.

In the [second Windows job](https://github.com/ZoOtMcNoOt/yap/actions/runs/49621014303/job/152823319709), startup logged at 2,100 ms. At 32,856 ms the process remained alive with the main window hidden and no direct WebView2 child observed. These observations precede the preview flow and do not identify a cause. Investigate input delivery and WebView2 readiness separately. Preserve the keyboard action, exact clipboard comparison and existing startup limit during diagnosis.

The [third Windows job](https://github.com/ZoOtMcNoOt/yap/actions/runs/49621014303/job/152831663861) passed with unchanged code and assertions. The three windows appeared at 3,689 ms, 730 ms and 754 ms. The observer recorded all five Copy activations, and the offline preview matched the reference with exact clipboard transfer. The aggregate [desktop package workflow](https://github.com/ZoOtMcNoOt/yap/actions/runs/49621014303) passed on attempt three. The earlier failures remain intermittent and unexplained.

### Checking the Windows keyboard recipient

In the [installed reader test](../../../desktop/tests/scripts/read-installed-history.ps1), UI Automation identifies the intended control. [GetGUIThreadInfo](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-getguithreadinfo) identifies the window receiving keyboard input in the foreground queue. The shared focus check now requires the same visible, enabled child of the active Yap workspace in both samples, 100 ms apart. A menu, a window move or a missing native recipient breaks the sequence. Copy still sends Enter once. The five-second focus limit, clipboard marker, source comparison and failure handling remain in place.

On Linux with PowerShell 7.4.19, a simulation held both UI Automation focus observations on Copy while the native recipient was absent. The previous helper sent one Enter. The revised helper sent none. It also sent none for a disabled control, a different focused button or a foreign foreground window.

To repeat the decision checks, substitute a sequence of handles for the native lookup and count calls to SendWait from Press-FocusedEnter. With A and B representing different eligible children, expect one Enter after the last sample of each sequence below.

| Native observations | Samples before Enter |
| --- | ---: |
| A, A | 2 |
| absent, absent, A, A | 4 |
| A, B, B | 3 |
| A, absent, A, A | 4 |

A second simulation ran the embedded C# against a substitute native library. Only a visible, enabled child in the expected workspace passed. It rejected a failed query, a different active window, missing focus, focus on the outer frame, an unrelated window, menu ownership, moving the window, a disabled workspace, a disabled child and a hidden child.

These simulations establish a gap in the test. They cannot explain which window received the historical keypresses. In hosted runs look for the message “UI Automation acquired focus before the workspace had an enabled keyboard recipient.” Compare it with activation, clipboard sequence and marker state. Keep the startup investigation separate.

### Verify a single Enter press in the installed reader

On December 16 the [first Windows run](https://github.com/ZoOtMcNoOt/yap/actions/runs/49745580324/job/153247445518) copied from the filtered reader and exported the expected WAV. The next Copy timed out with the button focused, no observed invocation and an unchanged clipboard marker. On an [unchanged retry](https://github.com/ZoOtMcNoOt/yap/actions/runs/49745580324/job/153249854472) both copies passed. After selecting revision 1 the focused **Read original transcript** button did not open a visible reader. Both actions used Press-FocusedEnter. Those observations leave the cause of the two timeouts open.

The [Windows verifier](../../../desktop/tests/scripts/read-installed-history.ps1) now checks for a held Enter or modifier and rechecks the foreground workspace and stable keyboard recipient immediately before one [SendInput](https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-sendinput) call. Windows must accept both events. If only the key down enters the queue, the driver attempts a release and fails without pressing Enter again. Queue acceptance does not prove that the control activated. The original clipboard, reader, focus and saved-file assertions still decide whether the operation succeeded.

A PowerShell simulation on Linux substituted an input provider that discarded Enter. The old helper returned normally and the new helper reported the rejection. The stable, late, changing and temporarily missing recipient sequences above still requested Enter after 2, 4, 3 and 4 samples. Missing focus, a different control, another foreground application and a disabled control all blocked the press.

A separate native substitute checked the embedded C# and the size and contents of both input records on x64. The stable recipient got one key down and one key up. Replacing that recipient, changing the foreground application, holding Enter or Ctrl, or failing the existing window checks prevented dispatch. Returning zero failed after one call. Returning one failed after the release-only cleanup. These simulated results do not establish how often Windows drops an activation.

### Follow Tab to Copy before pressing Enter

In the [December 16 Windows run on main](https://github.com/ZoOtMcNoOt/yap/actions/runs/49761019809/job/153295657275), both revision buttons kept focus, the list selected the older version and both exports matched. After a separate restart the foreground recording reader passed the focus checks. Windows accepted both Enter events, but UI Automation observed no Copy invocation. The marker remained on the clipboard without a sequence change. An [unchanged retry](https://github.com/ZoOtMcNoOt/yap/actions/runs/49761019809/job/153303913303) recorded all five activations. The point of failure remains unknown.

The [installed check](../../../desktop/tests/scripts/read-installed-history.ps1) now focuses **Close** inside each recording reader and sends Tab once. Copy is the first control in the dialog’s tab order. Both UI Automation and the desktop must report Copy as focused, and the workspace must have the same enabled keyboard recipient twice. The driver observes this transition without setting focus on Copy. A missing transition stops the test before Enter. A successful transition is logged separately from Enter acceptance, invocation and the clipboard comparison. The Home preview uses a different set of controls and keeps its existing direct focus check. The driver still sends just one Enter and requires the exact source text in every case.

A Linux PowerShell simulation previously went straight to Copy with zero Tabs. The updated driver sent one Tab, never assigned Copy focus and pressed Enter once for stable, delayed and changing keyboard recipients after they stabilized. A dropped Tab, a different focused control, a disabled or hidden Copy button, foreign foreground or a missing native recipient prevented Enter. The installed Windows check exercises WebView2 itself.

In the extracted Debian development package at 640×480 and 960×700 under Xvfb, Tab from Close followed by Enter copied the exact original transcript in both History and the original reader reopened from revision 1. Copying revision 1 between those checks replaced the clipboard with different text. Escape returned to the same revision with focus on **Read original transcript**. The disposable signed-out profile passed verification. [Chromium coverage](../../../desktop/tests/e2e/recording-journey.spec.ts) includes copying a long Unicode transcript while retaining match 2 of 2 in forced colors, and [returning to an older correction](../../../desktop/tests/e2e/accepted-correction-selection.spec.ts) checks the same tab order.

### Opening the accepted revision list on Windows

The [December 15 Windows installer run](https://github.com/ZoOtMcNoOt/yap/actions/runs/49647354916/job/152910351463) exported the text and timings for revision 2. After the driver sent Space, UI Automation still reported keyboard focus on **Accepted revision** with its list collapsed. Revision 2 remained visible and the test stopped before End. This observation does not establish where the key went.

On December 16 a [Windows run on main](https://github.com/ZoOtMcNoOt/yap/actions/runs/49751688586/job/153264394991) exported `transcript-corrected-r2.txt` and timed out waiting for the list to open. Even with Expand in the driver, the selector still reported focus, the popup was collapsed and only revision 2 was visible. The [unchanged retry](https://github.com/ZoOtMcNoOt/yap/actions/runs/49751688586/job/153269804935) passed. The cause remains open.

After restoring the earlier backup and exporting revision 2, the driver now presses Enter on **Older revision** and then **Newer revision**. Each step must keep focus on that button, show the expected saved revision and leave the list closed. A Linux PowerShell simulation exercised both directions and rejected lost focus, an open list, a missing selector and an incorrect revision. Both recovery cases still exercise the list and check the exported bytes.

The [installed reader check](../../../desktop/tests/scripts/read-installed-history.ps1) now calls [Expand](https://learn.microsoft.com/dotnet/api/system.windows.automation.expandcollapsepattern.expand) on the focused selector when it is collapsed. It requires an expanded list before sending End, sends Enter only if the list remains open and requires a visible **Saved accepted revision 1** with the selector closed. The foreground checks and shared ten-second deadline remain. This checks UI Automation expansion and keyboard selection. It does not test Space as an opening shortcut.

A PowerShell simulation on Linux ignored Space with the selector focused and reproduced the collapsed list. The updated driver requested one expansion, then sent End and Enter. An already-open list received no expansion. A list that closed on End received no Enter. Lost focus, foreign foreground and a refused expansion all blocked navigation. Keeping revision 2 visible failed confirmation. This simulation checks the driver’s decisions. The stock Windows installer exercises WebView2 and the real UI Automation provider.
