#requires -Version 5.1
param([Parameter(Mandatory)][long]$WindowHandle, [Parameter(Mandatory)][string]$ReferenceFile,
      [Parameter(Mandatory)][string]$BackupDirectory, [Parameter(Mandatory)][string]$ProfileDirectory, [Parameter(Mandatory)][ValidateSet("earlier", "both")][string]$Recover)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System.Runtime.InteropServices;
public static class HistoryDesktop {
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr window);
  [DllImport("user32.dll")] public static extern System.IntPtr GetLastActivePopup(System.IntPtr owner);
}
"@

$workspace = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
function Find-Control([string]$Name, [Windows.Automation.ControlType]$Type, $Root = $workspace) {
  $byName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
  $byType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
  return $Root.FindFirst([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.AndCondition]::new($byName, $byType))
}
function Wait-Control([string]$Label, [Windows.Automation.ControlType]$Type, $Root = $workspace) {
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  while ($deadline.Elapsed.TotalSeconds -lt 30) {
    $skip = Find-Control "Skip for now" ([Windows.Automation.ControlType]::Button)
    if ($skip -and $skip.Current.IsEnabled -and -not $skip.Current.IsOffscreen) {
      $skip.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    } else {
      $control = Find-Control $Label $Type $Root
      if ($control -and $control.Current.IsEnabled) {
        if ($control.Current.IsOffscreen) {
          $scrollItem = $null
          if ($control.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scrollItem)) {
            $scrollItem.ScrollIntoView()
          } elseif ($control.Current.IsKeyboardFocusable) {
            $control.SetFocus()
          }
        }
        if (-not $control.Current.IsOffscreen) { return $control }
      }
    }
    Start-Sleep -Milliseconds 150
  }
  $control = Find-Control $Label $Type $Root
  if ($control) {
    throw "The installed workspace found '$Label' but could not use it (enabled=$($control.Current.IsEnabled), offscreen=$($control.Current.IsOffscreen))."
  }
  throw "The installed workspace did not expose '$Label'."
}
function Press-Button([string]$Label, [switch]$Expand) {
  $button = Wait-Control $Label ([Windows.Automation.ControlType]::Button)
  if ($Expand) {
    $disclosure = $null
    if ($button.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$disclosure)) {
      $state = $disclosure.Current.ExpandCollapseState
      if ($state -eq [Windows.Automation.ExpandCollapseState]::Expanded) { return }
      if ($state -ne [Windows.Automation.ExpandCollapseState]::LeafNode) {
        $disclosure.Expand()
        return
      }
    }
  } else {
    $invoke = $null
    if ($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
      $invoke.Invoke()
      return
    }
  }
  Press-FocusedEnter $button
}
function Press-FocusedEnter($Button) {
  $Button.SetFocus()
  $timer = [Diagnostics.Stopwatch]::StartNew()
  while (-not $Button.Current.HasKeyboardFocus -and $timer.Elapsed.TotalSeconds -lt 5) {
    Start-Sleep -Milliseconds 100
  }
  if (-not $Button.Current.HasKeyboardFocus -or [HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) {
    throw "The installed workspace did not give '$($Button.Current.Name)' keyboard focus."
  }
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
}
function Open-HistoryDialog([string]$Label, [string]$ExpectedTitle, [switch]$Keyboard) {
  if ($Keyboard) { Press-FocusedEnter (Wait-Control $Label ([Windows.Automation.ControlType]::Button)) }
  else { Press-Button $Label }
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  while ($deadline.Elapsed.TotalSeconds -lt 15) {
    $handle = [HistoryDesktop]::GetLastActivePopup([IntPtr]$WindowHandle)
    if ($handle -ne [IntPtr]::Zero -and $handle -ne [IntPtr]$WindowHandle) {
      $picker = [Windows.Automation.AutomationElement]::FromHandle($handle)
      if ($ExpectedTitle.Equals($picker.Current.Name, [StringComparison]::Ordinal) -and $picker.Current.ProcessId -eq $workspace.Current.ProcessId) {
        if ([HistoryDesktop]::GetForegroundWindow() -eq $handle) { return $handle }
        $null = [HistoryDesktop]::SetForegroundWindow($handle)
      }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "The installed workspace did not open its native file dialog."
}

function Set-PickerFilename([IntPtr]$Dialog, [string]$Destination) {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  do {
    if ([HistoryDesktop]::GetForegroundWindow() -ne $Dialog) { throw "The native file dialog lost focus." }
    [Windows.Forms.SendKeys]::SendWait("%n")
    $focusTimer = [Diagnostics.Stopwatch]::StartNew()
    do {
      $focused = [Windows.Automation.AutomationElement]::FocusedElement
      if ($focused -and $focused.Current.ControlType -in @([Windows.Automation.ControlType]::Edit, [Windows.Automation.ControlType]::ComboBox)) { break }
      Start-Sleep -Milliseconds 80
    } while ($focusTimer.ElapsedMilliseconds -lt 700)
    if ([HistoryDesktop]::GetForegroundWindow() -ne $Dialog) { throw "The native file dialog lost focus." }
    [Windows.Forms.Clipboard]::SetText($Destination)
    [Windows.Forms.SendKeys]::SendWait("^a^v")
    $before = [HistoryDesktop]::GetClipboardSequenceNumber()
    [Windows.Forms.SendKeys]::SendWait("^a^c")
    $copyTimer = [Diagnostics.Stopwatch]::StartNew()
    do {
      $selected = [Windows.Forms.Clipboard]::GetText()
      if ($Destination.Equals($selected, [StringComparison]::Ordinal) -and [HistoryDesktop]::GetClipboardSequenceNumber() -ne $before) { return }
      Start-Sleep -Milliseconds 80
    } while ($copyTimer.ElapsedMilliseconds -lt 700)
  } while ($timer.Elapsed.TotalSeconds -lt 10)
  $focused = [Windows.Automation.AutomationElement]::FocusedElement
  throw "The native filename selection did not match the chosen path (focused control: $($focused.Current.ControlType.ProgrammaticName), ID $($focused.Current.AutomationId))."
}

function Complete-HistoryDialog([IntPtr]$Dialog, [string]$Action) {
  if ([HistoryDesktop]::GetForegroundWindow() -ne $Dialog) { throw "The native file dialog lost focus before $Action." }
  $key = if ($Action -eq "Cancel") { "{ESC}" } else { "{ENTER}" }
  [Windows.Forms.SendKeys]::SendWait($key)
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $retryCancel = $Action -eq "Cancel"
  while ([HistoryDesktop]::IsWindow($Dialog) -and $timer.Elapsed.TotalSeconds -lt 10) {
    # Escape can first dismiss filename suggestions. Only send it again to the same active picker.
    if ($retryCancel -and $timer.Elapsed.TotalSeconds -ge 1 -and [HistoryDesktop]::GetForegroundWindow() -eq $Dialog) {
      [Windows.Forms.SendKeys]::SendWait("{ESC}")
      $retryCancel = $false
    }
    Start-Sleep -Milliseconds 100
  }
  if ([HistoryDesktop]::IsWindow($Dialog)) { throw "The native file dialog stayed open after $Action." }
}

function Test-HistoryExport([string]$Label, [string]$Title, [string]$Filename, [byte[]]$Expected, [string]$KeepDirectory) {
  $directory = if ($KeepDirectory) { Get-Item -LiteralPath $KeepDirectory } else {
    [IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ("Yap History " + [Guid]::NewGuid())))
  }
  $destination = Join-Path $directory.FullName $Filename
  $existingCount = $directory.GetFileSystemInfos().Count
  try {
    foreach ($action in "Cancel", "Save") {
      $picker = Open-HistoryDialog $Label "$Title $([char]0x2014) choose a new file"
      Set-PickerFilename $picker $destination
      Complete-HistoryDialog $picker $action
      $null = Wait-Control $Label ([Windows.Automation.ControlType]::Button)
      if ($action -eq "Cancel") {
        if ($directory.GetFileSystemInfos().Count -ne $existingCount -or [IO.File]::Exists($destination)) { throw "Cancelling export changed the destination." }
        Write-Host "Cancelled the selected Windows destination and returned to the review."
      }
    }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (-not [IO.File]::Exists($destination) -and $timer.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 100 }
    $bytes = [IO.File]::ReadAllBytes($destination)
    if (-not [Collections.StructuralComparisons]::StructuralEqualityComparer.Equals($bytes, $Expected)) {
      throw "The exported $Filename differs from its reference file."
    }
    Write-Host "The Windows native Save dialog exported the expected $Filename bytes."
  } finally {
    if (-not $KeepDirectory) {
      if ([IO.File]::Exists($destination)) { [IO.File]::Delete($destination) }
      $directory.Delete()
    }
  }
}

function Read-TranscriptRegion($Region) {
  $ancestor = $Region
  while ($ancestor) {
    $pattern = $null
    if ($ancestor.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
      if ($ancestor.Equals($Region)) {
        $pattern.DocumentRange.GetText(-1)
      } else {
        try {
          $range = $pattern.RangeFromChild($Region)
          if ($range) { $range.GetText(-1) }
        } catch [System.ArgumentException] {
          # The provider can still expose text through the region's children.
        }
      }
    }
    if ($ancestor.Current.ControlType -eq [Windows.Automation.ControlType]::Document) { break }
    $ancestor = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($ancestor)
  }
  $textType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Text)
  $leaves = $Region.FindAll([Windows.Automation.TreeScope]::Descendants, $textType)
  return ($leaves | ForEach-Object { $_.Current.Name }) -join " "
}

function Wait-FindState([string]$Description, [scriptblock]$Observe, [switch]$PassThru) {
  $timer = [Diagnostics.Stopwatch]::StartNew()
  do {
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus while checking $Description." }
    try {
      $observation = & $Observe
      if ($observation) {
        if ($PassThru) { return $observation }
        return
      }
    } catch [Windows.Automation.ElementNotAvailableException] {}
    Start-Sleep -Milliseconds 100
  } while ($timer.Elapsed.TotalSeconds -lt 10)
  throw "The installed reader did not reach $Description."
}

function Test-ReaderCopy($Dialog, [string]$Recording, [string]$SourceText) {
  $copy = Wait-Control "Copy transcript for $Recording" ([Windows.Automation.ControlType]::Button) $Dialog
  $expected = $SourceText.Replace("`r`n", "`n")
  $marker = "Before copying " + [Guid]::NewGuid()
  [Windows.Forms.Clipboard]::SetText($marker)
  if (-not $marker.Equals([Windows.Forms.Clipboard]::GetText(), [StringComparison]::Ordinal)) { throw "Could not initialize the disposable clipboard." }
  $before = [HistoryDesktop]::GetClipboardSequenceNumber()
  Press-FocusedEnter $copy

  $timer = [Diagnostics.Stopwatch]::StartNew()
  $copied = $marker
  do {
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus while copying '$Recording'." }
    $failure = Find-Control "Copy failed" ([Windows.Automation.ControlType]::Text)
    if ($failure -and -not $failure.Current.IsOffscreen) { throw "The installed reader reported Copy failed for '$Recording'." }
    $receipt = Find-Control "Transcript copied" ([Windows.Automation.ControlType]::Text)
    $confirmed = $receipt -and -not $receipt.Current.IsOffscreen
    $changed = [HistoryDesktop]::GetClipboardSequenceNumber() -ne $before
    $expired = $timer.Elapsed.TotalSeconds -ge 10
    # Let WebView2 finish writing before opening the clipboard. Request the final
    # data even without a sequence change, since Windows can delay rendering it.
    if ($confirmed -or $changed -or $expired) {
      try {
        $copied = [Windows.Forms.Clipboard]::GetText([Windows.Forms.TextDataFormat]::UnicodeText)
        if (-not $marker.Equals($copied, [StringComparison]::Ordinal) -and
            $expected.Equals($copied.Replace("`r`n", "`n"), [StringComparison]::Ordinal)) { return }
      } catch [System.Runtime.InteropServices.ExternalException] {
        # CLIPBRD_E_CANT_OPEN means another process still has the clipboard open.
        if ($_.Exception.HResult -ne -2147221040 -or $expired) { throw }
      }
    }
    if ($expired) {
      $retainedMarker = $marker.Equals($copied, [StringComparison]::Ordinal)
      throw "Copy from '$Recording' timed out (confirmed=$confirmed, sequence changed=$changed, marker retained=$retainedMarker, button focused=$($copy.Current.HasKeyboardFocus), copied length=$($copied.Length), expected length=$($expected.Length))."
    }
    Start-Sleep -Milliseconds 100
  } while ($true)
}

function Get-RecordingReader([string]$Recording) {
  $byName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Recording)
  Wait-FindState "the visible '$Recording' reader with its own Copy and Find controls" -PassThru {
    foreach ($dialog in $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $byName)) {
      if (-not $dialog.Current.IsEnabled -or $dialog.Current.IsOffscreen) { continue }
      $copy = Find-Control "Copy transcript for $Recording" ([Windows.Automation.ControlType]::Button) $dialog
      $find = Find-Control "Find in transcript" ([Windows.Automation.ControlType]::Edit) $dialog
      if ($copy -and $copy.Current.IsEnabled -and -not $copy.Current.IsOffscreen -and
          $find -and $find.Current.IsEnabled -and -not $find.Current.IsOffscreen) { return $dialog }
    }
  }
}

function Wait-ReaderMatch($Dialog, [string]$Query, [string]$Count) {
  $edit = [Windows.Automation.ControlType]::Edit
  $value = [Windows.Automation.ValuePattern]::Pattern
  Wait-FindState "reader query '$Query' with match $Count" {
    $inputField = Find-Control "Find in transcript" $edit $dialog
    if (-not $inputField -or $inputField.GetCurrentPattern($value).Current.Value -cne $Query) { return $false }
    $group = Find-Control "Transcript search matches" ([Windows.Automation.ControlType]::Group) $dialog
    if (-not $group) { return $false }
    foreach ($text in @(Read-TranscriptRegion $group)) {
      if ((($text -replace '\s+', ' ').Trim()) -match ("\b" + [regex]::Escape($Count) + "\b")) { return $true }
    }
    return $false
  }
}

function Test-TimedOriginal([string]$FixtureDirectory) {
  $choose = "Choose original recording"
  $button = [Windows.Automation.ControlType]::Button
  $chooser = Wait-Control $choose $button
  $dialog = $chooser
  while ($dialog -and $dialog.Current.Name -cne "meeting.wav") {
    $dialog = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($dialog)
  }
  if (-not $dialog) { throw "The original recording chooser was outside the meeting review." }

  $picker = Open-HistoryDialog $choose $choose -Keyboard
  Complete-HistoryDialog $picker "Cancel"
  $null = Wait-Control "Choose the original WAV to listen from a timestamp." ([Windows.Automation.ControlType]::Text) $dialog
  $timestamp = "Seek to Speaker 2 at 0:00.005"
  $saved = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $FixtureDirectory "meeting-timed-speakers.json") | ConvertFrom-Json
  Wait-FindState "Cancel to restore the chooser, its keyboard focus and the saved passages" {
    $retry = Find-Control $choose $button $dialog
    if (-not $retry -or -not $retry.Current.HasKeyboardFocus -or (Find-Control $timestamp $button $dialog)) { return $false }
    foreach ($turn in $saved.turns) {
      if (-not (Find-Control $turn.text ([Windows.Automation.ControlType]::Text) $dialog)) { return $false }
    }
    return $true
  }

  $picker = Open-HistoryDialog $choose $choose -Keyboard
  Set-PickerFilename $picker (Join-Path $ProfileDirectory "meeting.wav")
  Complete-HistoryDialog $picker "Open"
  $play = Wait-Control "Play recording meeting.wav" $button $dialog
  $turn = Wait-Control $timestamp $button $dialog
  $play.SetFocus()
  Wait-FindState "keyboard focus on Play" { $play.Current.HasKeyboardFocus }
  $tabTimer = [Diagnostics.Stopwatch]::StartNew()
  while (-not $turn.Current.HasKeyboardFocus) {
    if ($tabTimer.Elapsed.TotalSeconds -ge 10) { throw "Tab did not reach '$timestamp' from Play." }
    $previous = [Windows.Automation.AutomationElement]::FocusedElement.GetRuntimeId() -join "."
    [Windows.Forms.SendKeys]::SendWait("{TAB}")
    Wait-FindState "Tab to move to the next reader control" {
      ([Windows.Automation.AutomationElement]::FocusedElement.GetRuntimeId() -join ".") -cne $previous
    }
  }
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Wait-FindState "the keyboard seek to 5 ms to be confirmed while paused" {
    if (-not (Find-Control "Play recording meeting.wav" $button $dialog)) { return $false }
    $notice = "Playback position set to 0:00.005."
    if (Find-Control $notice ([Windows.Automation.ControlType]::Text) $dialog) { return $true }
    return (@(Read-TranscriptRegion $dialog) -join " ").Contains($notice)
  }
  Write-Host "Cancel preserved the saved passages and chooser focus. The original 10 ms WAV opened with Play, and Enter on speaker 2 confirmed the 5 ms seek."
}

function Test-CorrectionReaderReturn([string]$Reference) {
  $button = [Windows.Automation.ControlType]::Button
  $original = "tone-mono-vorbis.webm"
  Press-FocusedEnter (Wait-Control "Read original transcript" $button)
  try {
    $dialog = Get-RecordingReader $original
  } catch {
    $opener = Find-Control "Read original transcript" $button
    $named = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $original)
    $candidates = $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $named)
    $states = foreach ($candidate in $candidates) {
      try {
        $copy = Find-Control "Copy transcript for $original" $button $candidate
        $find = Find-Control "Find in transcript" ([Windows.Automation.ControlType]::Edit) $candidate
        "visible=$(-not $candidate.Current.IsOffscreen), enabled=$($candidate.Current.IsEnabled), copy=$([bool]$copy), copyVisible=$($copy -and -not $copy.Current.IsOffscreen), find=$([bool]$find), findVisible=$($find -and -not $find.Current.IsOffscreen)"
      } catch [Windows.Automation.ElementNotAvailableException] { "disappeared" }
    }
    Write-Host "After Enter on Read original transcript: openerFocused=$($opener -and $opener.Current.HasKeyboardFocus), namedCandidates=$($candidates.Count), states=$($states -join '; ')."
    throw
  }
  Wait-ReaderMatch $dialog "o" "2 of 2"
  Test-ReaderCopy $dialog $original ([IO.File]::ReadAllText($Reference))
  [Windows.Forms.SendKeys]::SendWait("{ESC}")
  Wait-FindState "Escape to restore Read original transcript and accepted revision 1" {
    $opener = Find-Control "Read original transcript" $button
    $revision = Find-Control "Saved accepted revision 1" ([Windows.Automation.ControlType]::Text)
    $opener -and $opener.Current.HasKeyboardFocus -and $revision
  }
  Write-Host "Revision 1 reopened its original at the second Find occurrence. Copy matched the saved source and Escape restored focus to Read original transcript."
}

function Test-HistoryFind([string]$Recording) {
  $edit = [Windows.Automation.ControlType]::Edit
  $button = [Windows.Automation.ControlType]::Button
  $value = [Windows.Automation.ValuePattern]::Pattern
  $search = Wait-Control "Search past transcripts" $edit
  Wait-FindState "previous library search to clear" { $search.GetCurrentPattern($value).Current.Value -ceq "" }
  $search.GetCurrentPattern($value).SetValue("portrait")
  $rowName = "Review recording $Recording"
  Wait-FindState "the filtered portrait recording" {
    (Find-Control $rowName $button) -and -not (Find-Control "Review recording meeting.wav" $button)
  }
  Press-FocusedEnter (Wait-Control $rowName $button)
  $dialog = Get-RecordingReader $Recording
  $find = Wait-Control "Find in transcript" $edit $dialog

  Wait-ReaderMatch $dialog "portrait" "1 of 1"
  $close = Wait-Control "Close" $button $dialog
  $close.SetFocus()
  Wait-FindState "keyboard focus on the review's Close button" { $close.Current.HasKeyboardFocus }
  [Windows.Forms.SendKeys]::SendWait("^f")
  Wait-FindState "Ctrl+F focus in the reader" { $find.Current.HasKeyboardFocus }
  [Windows.Forms.SendKeys]::SendWait("it")
  Wait-ReaderMatch $dialog "it" "1 of 3"
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Wait-ReaderMatch $dialog "it" "2 of 3"
  [Windows.Forms.SendKeys]::SendWait("+{ENTER}")
  Wait-ReaderMatch $dialog "it" "1 of 3"
  [Windows.Forms.SendKeys]::SendWait("{ESC}")
  Wait-FindState "Escape to clear the reader and retain find focus" {
    $inputField = Find-Control "Find in transcript" $edit $dialog
    $inputField -and $inputField.Current.HasKeyboardFocus -and $inputField.GetCurrentPattern($value).Current.Value -ceq ""
  }
  [Windows.Forms.SendKeys]::SendWait("{ESC}")
  Wait-FindState "focus on the original filtered recording" {
    $row = Find-Control $rowName $button
    $retained = Find-Control "Search past transcripts" $edit
    $row -and $row.Current.HasKeyboardFocus -and $retained -and
      $retained.GetCurrentPattern($value).Current.Value -ceq "portrait" -and
      -not (Find-Control "Find in transcript" $edit)
  }
  Press-Button "Clear search"
  Wait-FindState "all saved recordings to return" { Find-Control "Review recording meeting.wav" $button }
  Write-Host "Installed library filter 'portrait' seeded the reader. Ctrl+F found three matches for 'it', and Escape restored focus to the filtered recording."
}

$recording = "live-s-package-dictation"
$reference = [IO.File]::ReadAllText($ReferenceFile)
$search = Wait-Control "Search past transcripts" ([Windows.Automation.ControlType]::Edit)
$search.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue([string][char]0x03A9)
$null = Wait-Control "No recordings match that search." ([Windows.Automation.ControlType]::Text)
Press-Button "Clear search"
if ($Recover -eq "earlier") { Test-HistoryFind $recording }
Press-Button "Review recording $recording"
$regionName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, "Transcript text")
$dialogName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $recording)
$actionName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, "Open transcript for $recording")
$buttonType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
$openAction = [Windows.Automation.AndCondition]::new($actionName, $buttonType)
$expected = ($reference -replace '\s+', ' ').Trim()
$deadline = [Diagnostics.Stopwatch]::StartNew()
$foundAction = $false
$foundRegion = $false
$observedLength = 0
$matched = $false
:ReadReview while ($deadline.Elapsed.TotalSeconds -lt 30) {
  try {
    $containers = $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $dialogName)
    foreach ($container in $containers) {
      if ($container.Current.IsOffscreen) { continue }
      $action = $container.FindFirst([Windows.Automation.TreeScope]::Descendants, $openAction)
      if (-not $action -or -not $action.Current.IsEnabled -or $action.Current.IsOffscreen) { continue }
      $foundAction = $true
      $region = $container.FindFirst([Windows.Automation.TreeScope]::Descendants, $regionName)
      if (-not $region -or $region.Current.IsOffscreen) { continue }
      $foundRegion = $true
      foreach ($candidate in @(Read-TranscriptRegion $region)) {
        $actual = (([string]$candidate) -replace '\s+', ' ').Trim()
        $observedLength = [Math]::Max($observedLength, $actual.Length)
        if ($expected.Equals($actual, [StringComparison]::Ordinal)) {
          $matched = $true
          break ReadReview
        }
      }
    }
  } catch [Windows.Automation.ElementNotAvailableException] {
    # WebView2 replaced the accessible subtree during navigation.
  }
  Start-Sleep -Milliseconds 150
}
if (-not $matched) {
  throw "History verification timed out. Open action=$foundAction, visible transcript region=$foundRegion, text length=$observedLength, expected length=$($expected.Length)."
}

Test-ReaderCopy $container $recording $reference
Write-Host "Installed Windows History displayed and copied the complete saved transcript."
Test-HistoryExport "Export original transcript for $recording" "Export original transcript" "transcript-export.txt" ([IO.File]::ReadAllBytes($ReferenceFile))
if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The recording review lost focus before closing." }
[Windows.Forms.SendKeys]::SendWait("{ESC}")
Press-Button "Review recording meeting.wav"
$meetingFixtures = Split-Path (Split-Path $ReferenceFile -Parent) -Parent
if ($Recover -eq "earlier") { Test-TimedOriginal $meetingFixtures }
Test-HistoryExport "Export WebVTT subtitles for meeting.wav" "Export subtitles" "transcript.vtt" ([IO.File]::ReadAllBytes((Join-Path $meetingFixtures "meeting.vtt")))
Test-HistoryExport "Export timed speaker transcript for meeting.wav" "Export timed speaker transcript" "transcript-timed-speakers.json" ([IO.File]::ReadAllBytes((Join-Path $meetingFixtures "meeting-timed-speakers.json")))
if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The meeting review lost focus before closing." }
[Windows.Forms.SendKeys]::SendWait("{ESC}")
Press-Button "Review recording tone-mono-vorbis.webm"
if ($Recover -eq "earlier") {
  $dialog = Get-RecordingReader "tone-mono-vorbis.webm"
  $find = Wait-Control "Find in transcript" ([Windows.Automation.ControlType]::Edit) $dialog
  $find.SetFocus()
  Wait-FindState "focus in the correction source's Find field" { $find.Current.HasKeyboardFocus }
  [Windows.Forms.SendKeys]::SendWait("o")
  Wait-ReaderMatch $dialog "o" "1 of 2"
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Wait-ReaderMatch $dialog "o" "2 of 2"
}
Press-Button "Review corrections"
$revisions = Join-Path $PSScriptRoot "../../src-tauri/tests/fixtures/accepted-word-timings/transcript-corrections"
$missing = if ($Recover -eq "both") { 2, 1 } else { 1 }
$folder = if ($Recover -eq "both") { $BackupDirectory } else { $revisions }
if ($Recover -eq "earlier") {
  $action = "Check backup for revision 1$([char]0x2026)"
  $title = "Choose the backup for correction revision 1"
  $picker = Open-HistoryDialog $action $title
  Complete-HistoryDialog $picker "Cancel"
  foreach ($candidate in 2, 1) {
    $picker = Open-HistoryDialog $action $title
    Set-PickerFilename $picker (Join-Path $revisions ("correction-{0:D20}.json" -f $candidate))
    Complete-HistoryDialog $picker "Open"
    if ($candidate -eq 2) {
      $null = Wait-Control "The selected backup does not match the exact bytes recorded for revision 1." ([Windows.Automation.ControlType]::Text)
    }
  }
  $field = Wait-Control "Damaged file for revision 1" ([Windows.Automation.ControlType]::Edit)
  $shown = $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
  & python (Join-Path $PSScriptRoot "../../../verification/package-profile.py") preserve-damage $ProfileDirectory --backups $BackupDirectory --shown-path $shown
  if ($LASTEXITCODE) { throw "The selected damaged file was not preserved." }
  Press-Button "Retry saved corrections"
}
foreach ($number in $missing) {
  $restore = "Restore revision $number from backup$([char]0x2026)"
  $title = "Choose the backup for correction revision $number"
  if ($number -eq 2) {
    $null = Wait-Control "2 saved revisions are missing. Restore revision 2 next." ([Windows.Automation.ControlType]::Text)
    $picker = Open-HistoryDialog $restore $title
    Set-PickerFilename $picker (Join-Path $BackupDirectory "correction-00000000000000000001.json")
    Complete-HistoryDialog $picker "Open"
    $null = Wait-Control "The selected backup does not match the exact bytes recorded for revision 2." ([Windows.Automation.ControlType]::Text)
  }
  $backupFile = Join-Path $folder ("correction-{0:D20}.json" -f $number)
  foreach ($action in "Cancel", "Open") {
    $picker = Open-HistoryDialog $restore $title
    Set-PickerFilename $picker $backupFile
    Complete-HistoryDialog $picker $action
  }
}
foreach ($number in 2, 1) {
  if ($number -eq 1) {
    $selector = Wait-Control "Accepted revision" ([Windows.Automation.ControlType]::ComboBox)
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The correction review lost focus before choosing an earlier revision." }
    $disclosure = $selector.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
    $disclosure.Expand()
    $option = Wait-Control "Revision 1" ([Windows.Automation.ControlType]::ListItem) $selector
    $option.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
    $selector = Wait-Control "Accepted revision" ([Windows.Automation.ControlType]::ComboBox)
    $disclosure = $selector.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
    if ($disclosure.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Collapsed) {
      if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The correction review lost focus before closing the revision selector." }
      $disclosure.Collapse()
    }
  }
  $null = Wait-Control "Saved accepted revision $number" ([Windows.Automation.ControlType]::Text)
  if ($number -eq 1) {
    Wait-FindState "revision 1 selected with the revision list closed" {
      $selector = Find-Control "Accepted revision" ([Windows.Automation.ControlType]::ComboBox)
      $saved = Find-Control "Saved accepted revision 1" ([Windows.Automation.ControlType]::Text)
      $selector -and $saved -and -not $saved.Current.IsOffscreen -and
        $selector.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed
    }
    Write-Host "Confirmed saved revision 1 with the revision list closed."
  }
  if ($number -eq 1 -and $Recover -eq "earlier") {
    $originalFile = Join-Path (Split-Path $revisions -Parent) "result-00000000000000000001/transcript.txt"
    Test-CorrectionReaderReturn $originalFile
  }
  $file = Join-Path $revisions ("correction-{0:D20}.json" -f $number)
  if ($Recover -eq "earlier") {
    Test-HistoryExport "Back up saved revision" "Back up saved revision" ([IO.Path]::GetFileName($file)) ([IO.File]::ReadAllBytes($file)) $BackupDirectory
  }
  $revision = Get-Content -Raw -Encoding utf8 -LiteralPath $file | ConvertFrom-Json
  Test-HistoryExport "Export saved correction" "Export saved correction" "transcript-corrected-r$number.txt" ([Text.Encoding]::UTF8.GetBytes($revision.correctedText))
  if ($Recover -eq "both") {
    Press-Button "Word timings for revision $number" -Expand
    $expected = Join-Path $meetingFixtures "correction-r$number-words.json"
    Test-HistoryExport "Export word timings" "Export saved word timings" "transcript-corrected-r$number-words.json" ([IO.File]::ReadAllBytes($expected))
  }
}
if ($Recover -eq "both") {
    Write-Host "Verified both word timing exports against the original word indices, intervals and revision digests."
    Write-Host "Rejected the wrong backup, restored revision 2 then revision 1 offline and exported both revisions."
} else {
    Write-Host "Restored revision 1 offline, saved both backups and exported both revisions."
}
