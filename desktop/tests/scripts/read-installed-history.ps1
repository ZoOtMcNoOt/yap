#requires -Version 5.1
param([Parameter(Mandatory)][long]$WindowHandle, [Parameter(Mandatory)][string]$ReferenceFile,
      [Parameter(Mandatory)][string]$BackupDirectory, [Parameter(Mandatory)][string]$ProfileDirectory, [Parameter(Mandatory)][ValidateSet("earlier", "both", "preview")][string]$Recover)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies ([Windows.Automation.AutomationElement].Assembly.Location), ([Windows.Automation.InvokePatternIdentifiers].Assembly.Location) -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;
public static class HistoryDesktop {
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr window);
  private delegate bool EnumWindowCallback(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowCallback callback, IntPtr parameter);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, uint command);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] private static extern int GetWindowTextW(IntPtr window, System.Text.StringBuilder title, int capacity);
  [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr child);
  [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint threadId, ref GuiThreadInfo info);
  [StructLayout(LayoutKind.Sequential)]
  private struct GuiThreadInfo {
    public uint size, flags;
    public IntPtr active, focus, capture, menuOwner, moveSize, caret;
    public int left, top, right, bottom;
  }

  public static IntPtr KeyboardRecipient(IntPtr workspace) {
    // Thread zero asks for the foreground input queue, including WebView2's focused child.
    var info = new GuiThreadInfo { size = (uint)Marshal.SizeOf(typeof(GuiThreadInfo)) };
    if (!GetGUIThreadInfo(0, ref info) || info.active != workspace || !IsWindowEnabled(workspace) ||
        info.menuOwner != IntPtr.Zero || info.moveSize != IntPtr.Zero ||
        !IsChild(workspace, info.focus) || !IsWindowVisible(info.focus) || !IsWindowEnabled(info.focus))
      return IntPtr.Zero;
    return info.focus;
  }

  [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll", SetLastError=true)]
  private static extern uint SendInput(uint count, [In] Input[] inputs, int size);

  // INPUT contains a union. Its stride must include the larger MOUSEINPUT
  // member even when sending only keyboard events.
  [StructLayout(LayoutKind.Sequential)]
  private struct Input { public uint type; public InputData data; }
  [StructLayout(LayoutKind.Explicit)]
  private struct InputData {
    [FieldOffset(0)] public KeyboardInput keyboard;
    [FieldOffset(0)] public MouseInput mouse;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct MouseInput { public int x, y; public uint data, flags, time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)]
  private struct KeyboardInput { public ushort key, scan; public uint flags, time; public UIntPtr extra; }

  public static void PressEnter(IntPtr workspace, IntPtr recipient) {
    const ushort VK_RETURN = 0x0D;
    const uint INPUT_KEYBOARD = 1, KEYEVENTF_KEYUP = 2;
    // A held Enter, Shift, Ctrl, Alt or Windows key changes this gesture.
    foreach (int key in new int[] { VK_RETURN, 0x10, 0x11, 0x12, 0x5B, 0x5C }) {
      if (GetAsyncKeyState(key) < 0)
        throw new InvalidOperationException("Enter or a modifier was already held before the reader action.");
    }
    var down = new Input { type = INPUT_KEYBOARD };
    down.data.keyboard.key = VK_RETURN;
    var up = down;
    up.data.keyboard.flags = KEYEVENTF_KEYUP;
    int size = Marshal.SizeOf(typeof(Input));
    if (recipient == IntPtr.Zero || GetForegroundWindow() != workspace || KeyboardRecipient(workspace) != recipient)
      throw new InvalidOperationException("The keyboard recipient changed before Enter.");
    uint sent = SendInput(2, new Input[] { down, up }, size);
    if (sent != 2) {
      int error = Marshal.GetLastWin32Error();
      // Release a partial keypress without ever repeating the action.
      if (sent == 1) SendInput(1, new Input[] { up }, size);
      throw new InvalidOperationException(String.Format("Windows accepted {0} of 2 Enter events (error {1}).", sent, error));
    }
  }

  public static string[] DescribePickerWindows(IntPtr owner, uint processId, string expectedTitle) {
    var matches = new List<string>();
    var title = new System.Text.StringBuilder(expectedTitle.Length + 2);
    EnumWindows((window, unused) => {
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      if (pid == processId && GetWindowTextW(window, title, title.Capacity) == expectedTitle.Length &&
          String.Equals(title.ToString(), expectedTitle, StringComparison.Ordinal)) {
        matches.Add(String.Format("owned={0} visible={1} enabled={2} foreground={3}",
          GetWindow(window, 4) == owner, IsWindowVisible(window), IsWindowEnabled(window), GetForegroundWindow() == window));
      }
      return true;
    }, IntPtr.Zero);
    return matches.ToArray();
  }
  public static IntPtr[] VisibleOwnedWindows(IntPtr owner) {
    const uint GW_OWNER = 4;
    var windows = new List<IntPtr>();
    EnumWindows((window, unused) => {
      if (GetWindow(window, GW_OWNER) == owner && IsWindowVisible(window) && IsWindowEnabled(window))
        windows.Add(window);
      return true;
    }, IntPtr.Zero);
    return windows.ToArray();
  }
}

// WebView2 can report the scoped button activation even when the clipboard never changes.
public sealed class ReaderCopyActivation : IDisposable {
  private readonly AutomationElement button;
  private readonly AutomationEventHandler handler;
  private int observed;
  public static string State(ReaderCopyActivation listener) {
    if (listener == null) return "unavailable";
    return Interlocked.CompareExchange(ref listener.observed, 0, 0) != 0 ? "observed" : "not observed";
  }

  public ReaderCopyActivation(AutomationElement button) {
    this.button = button;
    handler = (sender, args) => Interlocked.Exchange(ref observed, 1);
    Automation.AddAutomationEventHandler(InvokePattern.InvokedEvent, button, TreeScope.Element, handler);
  }

  public void Dispose() {
    Automation.RemoveAutomationEventHandler(InvokePattern.InvokedEvent, button, handler);
  }
}
"@

$workspace = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
function Find-Control([string]$Name, [Windows.Automation.ControlType]$Type, $Root = $workspace) {
  $byName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
  $byType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
  return $Root.FindFirst([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.AndCondition]::new($byName, $byType))
}
function Show-HistoryControl($Control) {
  if (-not $Control -or -not $Control.Current.IsEnabled) { return $false }
  if ($Control.Current.IsOffscreen) {
    $scrollItem = $null
    if ($Control.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scrollItem)) {
      $scrollItem.ScrollIntoView()
    } elseif ($Control.Current.IsKeyboardFocusable) {
      $Control.SetFocus()
    }
  }
  return -not $Control.Current.IsOffscreen
}
function Wait-Control([string]$Label, [Windows.Automation.ControlType]$Type, $Root = $workspace, [int]$TimeoutSeconds = 30) {
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  while ($deadline.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
    $skip = Find-Control "Skip for now" ([Windows.Automation.ControlType]::Button)
    if ($skip -and $skip.Current.IsEnabled -and -not $skip.Current.IsOffscreen) {
      $skip.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    } else {
      $control = Find-Control $Label $Type $Root
      if (Show-HistoryControl $control) { return $control }
    }
    Start-Sleep -Milliseconds 150
  }
  $control = Find-Control $Label $Type $Root
  if ($control) {
    throw "The installed workspace found '$Label' but could not use it (enabled=$($control.Current.IsEnabled), offscreen=$($control.Current.IsOffscreen))."
  }
  throw "The installed workspace did not expose '$Label'."
}
function Press-Button([string]$Label, [switch]$Expand, $Root = $workspace) {
  $button = Wait-Control $Label ([Windows.Automation.ControlType]::Button) $Root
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
function Focus-HistoryControl($Control, [switch]$PassThru, [switch]$ObserveOnly) {
  if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) {
    throw "The installed workspace lost foreground before focusing '$($Control.Current.Name)'."
  }
  if (-not $ObserveOnly) { $Control.SetFocus() }
  $timer = [Diagnostics.Stopwatch]::StartNew()
  # WebView2 can expose the focused element while Windows is still transferring keyboard input.
  $previous = [IntPtr]::Zero
  $nativeWaits = 0
  do {
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    $ownsFocus = $focused -and $Control.Current.IsEnabled -and -not $Control.Current.IsOffscreen -and
      $Control.Current.HasKeyboardFocus -and [Windows.Automation.Automation]::Compare($Control, $focused)
    $recipient = [HistoryDesktop]::KeyboardRecipient([IntPtr]$WindowHandle)
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { break }
    if ($ownsFocus -and $recipient -ne [IntPtr]::Zero) {
      if ($recipient -eq $previous) {
        if ($PassThru) { return $recipient }
        return
      }
      $previous = $recipient
    } else {
      if ($ownsFocus) {
        if (++$nativeWaits -eq 1) { Write-Host "UI Automation acquired focus before the workspace had an enabled keyboard recipient." }
      }
      $previous = [IntPtr]::Zero
    }
    Start-Sleep -Milliseconds 100
  } while ($timer.Elapsed.TotalSeconds -lt 5)
  throw "The foreground workspace did not give '$($Control.Current.Name)' desktop keyboard focus (UIA ready=$ownsFocus, native waits=$nativeWaits)."
}
function Press-FocusedEnter($Button, $TabFrom) {
  if ($TabFrom) {
    # Observe a real focus change inside the dialog before dispatching Enter.
    # Calling SetFocus on the target would hide a dropped Tab.
    Focus-HistoryControl $TabFrom
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus before Tab." }
    [Windows.Forms.SendKeys]::SendWait("{TAB}")
  }
  $recipient = Focus-HistoryControl $Button -PassThru -ObserveOnly:([bool]$TabFrom)
  if ($TabFrom) { Write-Host "Tab moved keyboard focus from Close to the reader Copy button." }
  [HistoryDesktop]::PressEnter([IntPtr]$WindowHandle, $recipient)
}
function Open-HistoryDialog([string]$Label, [string]$ExpectedTitle, $Root = $workspace) {
  Press-Button $Label -Root $Root
  Wait-HistoryDialog $Label $ExpectedTitle
}
function Wait-HistoryDialog([string]$Label, [string]$ExpectedTitle, $Reader, [string]$PriorMessage) {
  $owner = [IntPtr]$WindowHandle
  $processId = $workspace.Current.ProcessId
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  $sawOwned = $false
  $sawExpected = $false
  while ($deadline.Elapsed.TotalSeconds -lt 15) {
    foreach ($handle in [HistoryDesktop]::VisibleOwnedWindows($owner)) {
      $sawOwned = $true
      try {
        $picker = [Windows.Automation.AutomationElement]::FromHandle($handle)
        if ($picker.Current.ProcessId -ne $processId -or -not $ExpectedTitle.Equals($picker.Current.Name, [StringComparison]::Ordinal)) { continue }
      } catch [Windows.Automation.ElementNotAvailableException] { continue }
      catch [ArgumentException] {
        if ([HistoryDesktop]::IsWindow($handle)) { throw }
        continue
      }
      $sawExpected = $true
      $foreground = [HistoryDesktop]::GetForegroundWindow()
      if ($foreground -eq $handle) { return $handle }
      if ($foreground -eq $owner) { $null = [HistoryDesktop]::SetForegroundWindow($handle) }
    }
    Start-Sleep -Milliseconds 100
  }
  if ($Reader) {
    $windows = [HistoryDesktop]::DescribePickerWindows($owner, $processId, $ExpectedTitle)
    $renderer = "reader unavailable"
    try {
      $text = [Windows.Automation.ControlType]::Text
      if (Find-Control "Waiting for the original recording$([char]0x2026)" $text $Reader) { $renderer = "waiting for native picker" }
      elseif (Find-Control $PriorMessage $text $Reader) { $renderer = "previous chooser message still shown" }
      else { $renderer = "reader state changed" }
    } catch [Windows.Automation.ElementNotAvailableException] {}
    Write-Host "After one Enter on the reader chooser: $renderer; matching native windows=$($windows.Count) [$($windows -join '; ')]; workspaceForeground=$([HistoryDesktop]::GetForegroundWindow() -eq $owner)."
  }
  throw "The installed workspace did not foreground '$ExpectedTitle' after '$Label' (visible owned window=$sawOwned, expected title and process=$sawExpected)."
}

function Invoke-ClipboardOperation([IntPtr]$Owner, [Diagnostics.Stopwatch]$Timer, [scriptblock]$Operation) {
  while ($true) {
    if ([HistoryDesktop]::GetForegroundWindow() -ne $Owner) { throw "The clipboard operation lost its foreground window." }
    try {
      $value = & $Operation
    } catch [System.Runtime.InteropServices.ExternalException] {
      # CLIPBRD_E_CANT_OPEN can occur while another process holds the clipboard.
      if ($_.Exception.GetBaseException().HResult -ne -2147221040 -or $Timer.Elapsed.TotalSeconds -ge 10) { throw }
      Start-Sleep -Milliseconds 80
      continue
    }
    if ([HistoryDesktop]::GetForegroundWindow() -ne $Owner) { throw "The clipboard operation lost its foreground window." }
    return $value
  }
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
    Invoke-ClipboardOperation $Dialog $timer { [Windows.Forms.Clipboard]::SetText($Destination) }
    [Windows.Forms.SendKeys]::SendWait("^a^v")
    $before = [HistoryDesktop]::GetClipboardSequenceNumber()
    [Windows.Forms.SendKeys]::SendWait("^a^c")
    $copyTimer = [Diagnostics.Stopwatch]::StartNew()
    do {
      $selected = Invoke-ClipboardOperation $Dialog $timer { [Windows.Forms.Clipboard]::GetText() }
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
  while ($true) {
    $pickerOpen = [HistoryDesktop]::IsWindow($Dialog)
    $foreground = [HistoryDesktop]::GetForegroundWindow()
    if (-not $pickerOpen -and $foreground -eq [IntPtr]$WindowHandle) { return }
    if ($timer.Elapsed.TotalSeconds -ge 10) {
      if ($pickerOpen) { throw "The native file dialog stayed open after $Action." }
      throw "The native file dialog closed after $Action, but the workspace did not regain foreground."
    }
    # Escape can first dismiss filename suggestions. Only send it again to the same active picker.
    if ($pickerOpen -and $retryCancel -and $timer.Elapsed.TotalSeconds -ge 1 -and $foreground -eq $Dialog) {
      [Windows.Forms.SendKeys]::SendWait("{ESC}")
      $retryCancel = $false
    }
    Start-Sleep -Milliseconds 100
  }
}

function Test-HistoryExport([string]$Label, [string]$Title, [string]$Filename, [byte[]]$Expected, [string]$KeepDirectory,
                            $Root = $workspace, [switch]$ExactTitle) {
  if (-not $ExactTitle) { $Title = "$Title $([char]0x2014) choose a new file" }
  $directory = if ($KeepDirectory) { Get-Item -LiteralPath $KeepDirectory } else {
    [IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ("Yap History " + [Guid]::NewGuid())))
  }
  $destination = Join-Path $directory.FullName $Filename
  $existingCount = $directory.GetFileSystemInfos().Count
  try {
    foreach ($action in "Cancel", "Save") {
      $picker = Open-HistoryDialog $Label $Title -Root $Root
      Set-PickerFilename $picker $destination
      Complete-HistoryDialog $picker $action
      $null = Wait-Control $Label ([Windows.Automation.ControlType]::Button) $Root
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

function Wait-FindState([string]$Description, [scriptblock]$Observe, [switch]$PassThru,
                        [Diagnostics.Stopwatch]$Timer = [Diagnostics.Stopwatch]::StartNew()) {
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

function Test-ReaderCopy($Dialog, [string]$Recording, [string]$SourceText, [switch]$Preview) {
  $button = [Windows.Automation.ControlType]::Button
  $label = if ($Preview) { "Copy transcript" } else { "Copy transcript for $Recording" }
  $copy = Wait-Control $label $button $Dialog
  # The Home preview has its own controls outside the recording dialog.
  $close = if (-not $Preview) { Wait-Control "Close" $button $Dialog }
  $expected = $SourceText.Replace("`r`n", "`n")
  $marker = "Before copying " + [Guid]::NewGuid()
  $prepare = [Diagnostics.Stopwatch]::StartNew()
  Invoke-ClipboardOperation $WindowHandle $prepare { [Windows.Forms.Clipboard]::SetText($marker) }
  $initial = Invoke-ClipboardOperation $WindowHandle $prepare { [Windows.Forms.Clipboard]::GetText() }
  if (-not $marker.Equals($initial, [StringComparison]::Ordinal)) { throw "Could not initialize the disposable clipboard." }
  $before = [HistoryDesktop]::GetClipboardSequenceNumber()
  $activation = $null
  try { $activation = [ReaderCopyActivation]::new($copy) }
  catch { Write-Host "The Windows UI Automation Copy activation observer was unavailable." }
  try {
    Press-FocusedEnter $copy -TabFrom $close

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
              $expected.Equals($copied.Replace("`r`n", "`n"), [StringComparison]::Ordinal)) {
            if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus while copying '$Recording'." }
            Write-Host "Verified the Windows reader clipboard (Copy activation=$([ReaderCopyActivation]::State($activation)))."
            return
          }
        } catch [System.Runtime.InteropServices.ExternalException] {
          # CLIPBRD_E_CANT_OPEN means another process still has the clipboard open.
          if ($_.Exception.GetBaseException().HResult -ne -2147221040 -or $expired) { throw }
        }
      }
      if ($expired) {
        $retainedMarker = $marker.Equals($copied, [StringComparison]::Ordinal)
        throw "Copy from '$Recording' timed out (confirmed=$confirmed, sequence changed=$changed, marker retained=$retainedMarker, button focused=$($copy.Current.HasKeyboardFocus), Copy activation=$([ReaderCopyActivation]::State($activation)), copied length=$($copied.Length), expected length=$($expected.Length))."
      }
      Start-Sleep -Milliseconds 100
    } while ($true)
  } finally {
    if ($activation) {
      try { $activation.Dispose() }
      catch { Write-Host "The Windows UI Automation Copy activation observer could not be released." }
    }
  }
}

function Get-RecordingReader([string]$Recording, [string]$OpenerLabel) {
  $button = [Windows.Automation.ControlType]::Button
  $edit = [Windows.Automation.ControlType]::Edit
  $byName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Recording)
  try {
    Wait-FindState "the visible '$Recording' reader with its own Copy and Find controls" -PassThru {
      foreach ($dialog in $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $byName)) {
        if (-not $dialog.Current.IsEnabled -or $dialog.Current.IsOffscreen) { continue }
        $copy = Find-Control "Copy transcript for $Recording" $button $dialog
        $find = Find-Control "Find in transcript" $edit $dialog
        if (-not $copy -or -not $find -or -not $copy.Current.IsEnabled -or -not $find.Current.IsEnabled) { continue }
        if ((Show-HistoryControl $copy) -and (Show-HistoryControl $find)) { return $dialog }
      }
    }
  } catch {
    $opener = Find-Control $OpenerLabel $button
    $candidates = $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $byName)
    $states = foreach ($candidate in $candidates) {
      try {
        $copy = Find-Control "Copy transcript for $Recording" $button $candidate
        $find = Find-Control "Find in transcript" $edit $candidate
        "visible=$(-not $candidate.Current.IsOffscreen), enabled=$($candidate.Current.IsEnabled), copy=$([bool]$copy), copyEnabled=$($copy -and $copy.Current.IsEnabled), copyVisible=$($copy -and -not $copy.Current.IsOffscreen), find=$([bool]$find), findEnabled=$($find -and $find.Current.IsEnabled), findVisible=$($find -and -not $find.Current.IsOffscreen)"
      } catch [Windows.Automation.ElementNotAvailableException] { "disappeared" }
    }
    $foreground = [HistoryDesktop]::GetForegroundWindow() -eq [IntPtr]$WindowHandle
    Write-Host "After '$OpenerLabel': foreground=$foreground, openerFocused=$($opener -and $opener.Current.HasKeyboardFocus), namedCandidates=$($candidates.Count), states=$($states -join '; ')."
    throw
  }
}

function Test-ReaderFindFocus($Dialog, [hashtable]$Observation) {
  $find = Find-Control "Find in transcript" ([Windows.Automation.ControlType]::Edit) $dialog
  $focused = [Windows.Automation.AutomationElement]::FocusedElement
  $usable = $find -and $find.Current.IsEnabled -and -not $find.Current.IsOffscreen
  $localFocus = $find -and $find.Current.HasKeyboardFocus
  $desktopFocus = $find -and $focused -and [Windows.Automation.Automation]::Compare($find, $focused)
  if ($null -ne $Observation) {
    $recipient = if ($focused) { $focused.Current.ControlType.ProgrammaticName } else { "none" }
    $onClose = $focused -and $focused.Current.Name -eq "Close"
    $Observation.state = "usable=$usable, localFocus=$localFocus, desktopFocus=$desktopFocus, recipient=$recipient, onClose=$onClose"
  }
  $usable -and $localFocus -and $desktopFocus
}

function Focus-ReaderFind($Dialog) {
  $close = Wait-FindState "a visible Close button in the reader" -PassThru {
    $button = Find-Control "Close" ([Windows.Automation.ControlType]::Button) $dialog
    if ($button -and $button.Current.IsEnabled -and -not $button.Current.IsOffscreen) { $button }
  }
  Focus-HistoryControl $close
  [Windows.Forms.SendKeys]::SendWait("^f")
  $observed = @{ state = "unavailable" }
  try {
    Wait-FindState "Ctrl+F focus in the reader" { Test-ReaderFindFocus $dialog $observed }
  } catch {
    Write-Host "After one Ctrl+F from the desktop-focused reader Close button, scoped Find: $($observed.state)."
    throw
  }
}

function Wait-ReaderMatch($Dialog, [string]$Query, [string]$Count) {
  $edit = [Windows.Automation.ControlType]::Edit
  $value = [Windows.Automation.ValuePattern]::Pattern
  $last = @{ field = "absent"; counter = "not observed" }
  try {
    Wait-FindState "reader query '$Query' with match $Count" {
      $last.field = "absent"
      $last.counter = "not observed"
      $inputField = Find-Control "Find in transcript" $edit $dialog
      if (-not $inputField) { return $false }
      $fieldValue = $inputField.GetCurrentPattern($value).Current.Value
      $last.field = "length=$($fieldValue.Length), expected=$($fieldValue -ceq $Query), focused=$($inputField.Current.HasKeyboardFocus)"
      if ($fieldValue -cne $Query) { return $false }
      $group = Find-Control "Transcript search matches" ([Windows.Automation.ControlType]::Group) $dialog
      if (-not $group) { return $false }
      $last.counter = "no count exposed"
      foreach ($text in @(Read-TranscriptRegion $group)) {
        $normalized = ($text -replace '\s+', ' ').Trim()
        if ($normalized -match ("\b" + [regex]::Escape($Count) + "\b")) { return $true }
        if ($normalized -match '\b\d+ of \d+\b|\bNo matches\b') { $last.counter = $Matches[0] }
      }
      return $false
    }
  } catch {
    Write-Host "Reader match observation: field [$($last.field)], counter [$($last.counter)]."
    throw
  }
}

function Test-TimedOriginal([string]$FixtureDirectory, [switch]$Flac) {
  $name = if ($Flac) { "markers.flac" } else { "meeting.wav" }
  $position = if ($Flac) { "0:04" } else { "0:00.005" }
  $source = if ($Flac) { Join-Path $ProfileDirectory "relocated/markers.flac" } else { Join-Path $ProfileDirectory $name }
  $turns = if ($Flac) { "First marker.", "Second marker." } else {
    (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $FixtureDirectory "meeting-timed-speakers.json") | ConvertFrom-Json).turns.text
  }
  $choose = "Choose original recording"
  $button = [Windows.Automation.ControlType]::Button
  Write-Host "Checking the initial original-file choice for $name."
  $byName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $name)
  $target = Wait-FindState "the visible original-file chooser in the $name reader" -PassThru {
    foreach ($reader in $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $byName)) {
      if ($reader.Current.IsOffscreen -or -not $reader.Current.IsEnabled) { continue }
      $chooser = Find-Control $choose $button $reader
      if ($chooser -and $chooser.Current.IsEnabled -and -not $chooser.Current.IsOffscreen) {
        return @{ reader = $reader; button = $chooser }
      }
    }
  }
  $dialog = $target.reader
  $format = if ($Flac) { "FLAC" } else { "WAV" }
  $initialMessage = "Choose the original $format to listen from a timestamp."
  Focus-HistoryControl $target.button
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  $picker = Wait-HistoryDialog $choose $choose $dialog $initialMessage
  if ($Flac) {
    Set-PickerFilename $picker (Join-Path $ProfileDirectory "retagged/markers.flac")
    Complete-HistoryDialog $picker "Open"
    $message = "That file doesn$([char]0x2019)t match this transcript. Choose the original FLAC."
  } else {
    Complete-HistoryDialog $picker "Cancel"
    $message = "Choose the original WAV to listen from a timestamp."
  }
  $null = Wait-Control $message ([Windows.Automation.ControlType]::Text) $dialog
  $timestamp = "Seek to Speaker 2 at $position"
  Write-Host "Checking the matching original-file choice for $name."
  Wait-FindState "the chooser to retain focus and saved turns without granting playback" {
    if ((Find-Control $timestamp $button $dialog) -or (Find-Control "Play recording $name" $button $dialog)) { return $false }
    foreach ($text in $turns) {
      if (-not (Find-Control $text ([Windows.Automation.ControlType]::Text) $dialog)) { return $false }
    }
    $retry = Find-Control $choose $button $dialog
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    $retry -and $retry.Current.IsEnabled -and -not $retry.Current.IsOffscreen -and
      $retry.Current.HasKeyboardFocus -and $focused -and [Windows.Automation.Automation]::Compare($retry, $focused)
  }
  if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The reader lost foreground before reopening the picker." }
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  $picker = Wait-HistoryDialog $choose $choose $dialog $message
  Set-PickerFilename $picker $source
  Complete-HistoryDialog $picker "Open"
  $playLabel = "Play recording $($dialog.Current.Name)"
  Wait-FindState "the chosen recording to return keyboard focus to Play" {
    $play = Find-Control $playLabel $button $dialog
    $play -and $play.Current.IsEnabled -and -not $play.Current.IsOffscreen -and $play.Current.HasKeyboardFocus
  }
  $sinceTab = [Diagnostics.Stopwatch]::new()
  Wait-FindState "Tab from Play to the '$timestamp' button in the reader" {
    $current = Find-Control $timestamp $button $dialog
    $arrived = $current -and $current.Current.IsEnabled -and -not $current.Current.IsOffscreen -and $current.Current.HasKeyboardFocus
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed reader lost focus during keyboard traversal." }
    if ($arrived) {
      [Windows.Forms.SendKeys]::SendWait("{ENTER}")
      return $true
    }
    # Give WebView2 time to expose the next focus before sending another key.
    if (-not $sinceTab.IsRunning -or $sinceTab.ElapsedMilliseconds -ge 350) {
      [Windows.Forms.SendKeys]::SendWait("{TAB}")
      $sinceTab.Restart()
    }
    return $false
  }
  Wait-FindState "the keyboard seek to $position to be confirmed while paused" {
    if (-not (Find-Control "Play recording $name" $button $dialog)) { return $false }
    if ($Flac) {
      $slider = Find-Control "Seek recording $name" ([Windows.Automation.ControlType]::Slider) $dialog
      if (-not $slider) { return $false }
      $range = $null
      if ($slider.TryGetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern, [ref]$range)) {
        if ($range.Current.Value -ne 4) { return $false }
      } elseif (-not (@(Read-TranscriptRegion $dialog) -join " ").Contains("0:04 / 0:07")) { return $false }
    }
    $notice = "Playback position set to $position."
    if (Find-Control $notice ([Windows.Automation.ControlType]::Text) $dialog) { return $true }
    return (@(Read-TranscriptRegion $dialog) -join " ").Contains($notice)
  }
  Write-Host "Verified saved turns and no playback grant after the first choice. The exact original $name opened paused, and keyboard seek reached $position."
}

function Test-RevisionVisible([int]$Expected) {
  $selector = Find-Control "Accepted revision" ([Windows.Automation.ControlType]::ComboBox)
  $saved = Find-Control "Saved accepted revision $Expected" ([Windows.Automation.ControlType]::Text)
  $selector -and (Show-HistoryControl $saved) -and
    $selector.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed
}

function Test-RevisionStep([string]$Label, [int]$Expected) {
  $button = [Windows.Automation.ControlType]::Button
  Press-FocusedEnter (Wait-Control $Label $button)
  Wait-FindState "revision $Expected with focus retained on '$Label'" {
    $action = Find-Control $Label $button
    $action -and $action.Current.HasKeyboardFocus -and (Test-RevisionVisible $Expected)
  }
  Write-Host "Confirmed revision $Expected with focus on '$Label' and the revision list closed."
}

function Test-CorrectionReaderReturn([string]$Reference) {
  $button = [Windows.Automation.ControlType]::Button
  $original = "tone-mono-vorbis.webm"
  Press-FocusedEnter (Wait-Control "Read original transcript" $button)
  $dialog = Get-RecordingReader $original "Read original transcript"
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

function Get-PackageCaptureTitle([string]$Stem, [string]$Reference, [string]$Verb = "Review") {
  $commit = Get-Content -LiteralPath ([IO.Path]::ChangeExtension($Reference, "commit.json")) -Raw | ConvertFrom-Json
  if ($commit.audioFile -cne "$Stem.wav" -or "live-$($commit.sessionId)" -cne $Stem) {
    throw "The saved capture reference does not own the package recording."
  }
  $instant = [DateTimeOffset]$commit.committedAtUtc
  $culture = [Globalization.CultureInfo]::CurrentCulture
  $pattern = $culture.DateTimeFormat.LongTimePattern.Replace("HH","H").Replace("hh","h")
  $clock = $instant.ToLocalTime().ToString($pattern, $culture)
  # ICU and the native formatter can use different spaces before the day period.
  $titles = foreach ($space in " ", [string][char]0x202f, [string][char]0x00a0) {
    ($clock -replace '[\s\u202f\u00a0]+', $space) + " $([char]0x00b7) Recording"
  }
  Wait-FindState "the saved capture at $clock in the installed recording library" -PassThru {
    foreach ($title in ($titles | Select-Object -Unique)) {
      $row = Find-Control "$Verb recording $title" ([Windows.Automation.ControlType]::Button)
      if ($row -and $row.Current.IsEnabled -and -not $row.Current.IsOffscreen) { return $title }
    }
  }
}

function Get-ReaderSelectionCrop($Dialog) {
  $field = Find-Control "Find in transcript" ([Windows.Automation.ControlType]::Edit) $Dialog
  if (-not $field -or -not $field.Current.IsEnabled -or $field.Current.IsOffscreen -or -not $field.Current.HasKeyboardFocus -or
      -not [Windows.Automation.Automation]::Compare($field, [Windows.Automation.AutomationElement]::FocusedElement)) {
    throw "The named installed reader's Find field must own keyboard focus for pixel sampling."
  }
  $ranges = $field.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).GetSelection()
  if ($ranges.Count -ne 1 -or $ranges[0].GetText(9) -cne "portrait") { throw "The Find selection must contain exactly the known fixture word." }
  $bounds = $ranges[0].GetBoundingRectangles()
  if ($bounds.Count -ne 1) { throw "The selected Find word must expose one visible UIA rectangle." }
  $r = $bounds[0]
  $crop = [ReaderSelectionPixels]::Crop($r.X, $r.Y, $r.Width, $r.Height)
  if (-not $field.Current.BoundingRectangle.Contains([Windows.Rect]::new($crop.X, $crop.Y, $crop.Width, $crop.Height))) {
    throw "Selected text and adjacent sample must both be inside the focused Find field."
  }
  $point = [Windows.Point]::new($r.X + $r.Width / 2, $r.Y + $r.Height / 2)
  $hit = [Windows.Automation.AutomationElement]::FromPoint($point)
  for ($level = 0; $hit -and $level -lt 8; $level++) {
    if ([Windows.Automation.Automation]::Compare($field, $hit)) { return $crop }
    $hit = [Windows.Automation.TreeWalker]::RawViewWalker.GetParent($hit)
  }
  throw "The selected word's physical screen point did not hit the scoped Find field."
}

function Test-ReaderSelectionAppearance($Dialog) {
  $elapsed = [Diagnostics.Stopwatch]::StartNew()
  Add-Type -AssemblyName WindowsBase
  Add-Type -Path (Join-Path $PSScriptRoot "reader-selection-pixels.cs") -ReferencedAssemblies System.Drawing.dll,System.Core.dll
  $settings = [Windows.UI.ViewManagement.UISettings,Windows.UI.ViewManagement,ContentType=WindowsRuntime]::new()
  $type = [Windows.UI.ViewManagement.UIColorType,Windows.UI.ViewManagement,ContentType=WindowsRuntime]::Foreground
  if ([Windows.Forms.SystemInformation]::HighContrast) { throw "Current Windows high contrast mode requires separate qualification." }
  $foreground = $settings.GetColorValue($type)
  $dark = 5 * [int]$foreground.G + 2 * [int]$foreground.R + [int]$foreground.B -gt 8 * 128
  $previous = [ReaderSelectionPixels]::SetThreadDpiAwarenessContext([IntPtr](-4)) # PER_MONITOR_AWARE_V2
  if ($previous -eq [IntPtr]::Zero) { throw "Could not establish physical desktop coordinates for the installed reader." }
  try {
    $crop = Get-ReaderSelectionCrop $Dialog
    $observed = [ReaderSelectionPixels]::Capture([IntPtr]$WindowHandle, $crop, $dark)
    if ($crop -ne (Get-ReaderSelectionCrop $Dialog) -or [HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle -or
        -not $foreground.Equals($settings.GetColorValue($type)) -or [Windows.Forms.SystemInformation]::HighContrast) {
      throw "The reader selection, foreground, or desktop setting changed during the sample."
    }
    Write-Host "Installed WebView2 Find selection: $observed ($($elapsed.ElapsedMilliseconds) ms)."
  } finally {
    if ([ReaderSelectionPixels]::SetThreadDpiAwarenessContext($previous) -eq [IntPtr]::Zero) { throw "Could not restore verifier thread DPI awareness." }
  }
}

function Test-HistoryFind([string]$Recording) {
  $edit = [Windows.Automation.ControlType]::Edit
  $button = [Windows.Automation.ControlType]::Button
  $value = [Windows.Automation.ValuePattern]::Pattern
  $search = Wait-Control "Search past transcripts" $edit
  Wait-FindState "previous library search to clear" { $search.GetCurrentPattern($value).Current.Value -ceq "" }
  Focus-HistoryControl $search
  [Windows.Forms.SendKeys]::SendWait("the")
  $rowName = "Review recording $Recording"
  $firstRow = "Review recording tone-mono-vorbis.webm"
  $timer = [Diagnostics.Stopwatch]::StartNew()
  $queryReady = {
    $search.Current.HasKeyboardFocus -and $search.GetCurrentPattern($value).Current.Value -ceq "the"
  }
  Wait-FindState "the complete keyboard query in the focused Library search" $queryReady -Timer $timer
  Wait-FindState "the two original transcripts matching 'the' with Library search focused" {
    (& $queryReady) -and (Find-Control $firstRow $button) -and (Find-Control $rowName $button) -and
      -not (Find-Control "Review recording meeting.wav" $button) -and -not (Find-Control "Review recording markers.flac" $button)
  } -Timer $timer
  foreach ($expected in $firstRow, $rowName) {
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus before Down." }
    [Windows.Forms.SendKeys]::SendWait("{DOWN}")
    Wait-FindState "Down to focus '$expected' in the Library" {
      $row = Find-Control $expected $button
      $row -and $row.Current.IsEnabled -and -not $row.Current.IsOffscreen -and $row.Current.HasKeyboardFocus -and
        -not (Find-Control "Find in transcript" $edit)
    }
  }
  if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus before opening the second result." }
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  $dialog = Get-RecordingReader $Recording $rowName
  Wait-ReaderMatch $dialog "the" "1 of 1"
  Test-ReaderCopy $dialog $Recording ([IO.File]::ReadAllText($ReferenceFile))
  Focus-ReaderFind $dialog
  if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus before searching within the source." }
  [Windows.Forms.SendKeys]::SendWait("portrait")
  Wait-ReaderMatch $dialog "portrait" "1 of 1"
  Focus-ReaderFind $dialog
  Test-ReaderSelectionAppearance $dialog
  if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus before typing the reader query." }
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
      $retained.GetCurrentPattern($value).Current.Value -ceq "the" -and
      -not (Find-Control "Find in transcript" $edit)
  }
  Press-Button "Clear search"
  Wait-FindState "all saved recordings to return" { Find-Control "Review recording meeting.wav" $button }
  Write-Host "Two Down keys focused distinct filtered recordings. Enter opened the second, Copy matched the saved source, Ctrl+F found three matches for 'it', and Escape restored the selected result."
}

function Test-SavedDictation([string]$Stem, [string]$ReferenceText) {
  $button = [Windows.Automation.ControlType]::Button
  $null = Wait-Control "Search past transcripts" ([Windows.Automation.ControlType]::Edit)
  # The model download stages bytes only. Let the installed app check all
  # four digests and write its own verification markers under outbound denial.
  Press-Button "Settings"
  Press-Button "System"
  $model = Wait-Control "On-device dictation" ([Windows.Automation.ControlType]::Group)
  Press-Button "Repair" -Root $model
  $null = Wait-Control "Reinstall" $button $model -TimeoutSeconds 60
  $null = Wait-Control "Ready" ([Windows.Automation.ControlType]::Text) $model
  Write-Host "Installed Settings verified the staged model offline."
  Press-Button "Close settings"
  $title = Get-PackageCaptureTitle $Stem $ReferenceFile "Open"
  # Read the current trigger while the initial catalog settles. Opening the
  # menu transfers focus to its first item, so select Transcribe by keyboard.
  Wait-FindState "focus on the saved recording actions" {
    $trigger = Find-Control "Actions for $title" $button
    if (-not (Show-HistoryControl $trigger)) { return $false }
    if (-not $trigger.Current.HasKeyboardFocus) { $trigger.SetFocus(); return $false }
    [Windows.Automation.Automation]::Compare($trigger, [Windows.Automation.AutomationElement]::FocusedElement)
  }
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $action = "Transcribe on this device$([char]0x2026)"
  Wait-FindState "the recording menu with Open recording focused" {
    $first = Find-Control "Open recording" $menuItem
    $first -and $first.Current.HasKeyboardFocus -and (Find-Control $action $menuItem)
  }
  [Windows.Forms.SendKeys]::SendWait("t")
  Wait-FindState "keyboard selection of Transcribe on this device" {
    $item = Find-Control $action $menuItem
    $item -and $item.Current.HasKeyboardFocus -and
      [Windows.Automation.Automation]::Compare($item, [Windows.Automation.AutomationElement]::FocusedElement)
  }
  [Windows.Forms.SendKeys]::SendWait("{ENTER}")
  $null = Wait-Control "$title $([char]0x00b7) en-US" ([Windows.Automation.ControlType]::Text)
  $before = [HistoryDesktop]::GetClipboardSequenceNumber()
  Press-Button "Transcribe"
  $null = Wait-Control "Copy transcript" $button -TimeoutSeconds 75
  $field = Wait-Control "Transcript preview" ([Windows.Automation.ControlType]::Edit)
  $preview = $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
  if ([HistoryDesktop]::GetClipboardSequenceNumber() -ne $before) {
    throw "The clipboard changed before explicit Copy."
  }
  $words = { param($Value) ([regex]::Matches($Value.ToLowerInvariant(), "[a-z']+").Value -join " ") }
  if (-not $preview -or (& $words $preview) -cne (& $words $ReferenceText)) {
    throw "The offline preview differs from the reference words."
  }
  Test-ReaderCopy $workspace $title $preview -Preview
  Test-HistoryExport "Export text$([char]0x2026)" "Export transcript preview" "dictation-preview.txt" ([Text.Encoding]::UTF8.GetBytes($preview))
  Press-Button "Close"
  Wait-FindState "the temporary preview to close" {
    (Find-Control "Open recording $title" $button) -and
      -not (Find-Control "Transcript preview" ([Windows.Automation.ControlType]::Edit))
  }
  Write-Host "Offline Windows preview matched the reference words and Copy and Export transferred the exact text."
}

$recording = "live-s-package-dictation"
$reference = [IO.File]::ReadAllText($ReferenceFile)
if ($Recover -eq "preview") {
  Test-SavedDictation $recording $reference
  return
}
$search = Wait-Control "Search past transcripts" ([Windows.Automation.ControlType]::Edit)
$search.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue([string][char]0x03A9)
$null = Wait-Control "No recordings match that search." ([Windows.Automation.ControlType]::Text)
Press-Button "Clear search"
$recordingTitle = Get-PackageCaptureTitle $recording $ReferenceFile
if ($Recover -eq "earlier") { Test-HistoryFind $recordingTitle }
Press-Button "Review recording $recordingTitle"
$regionName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, "Transcript text")
$dialogName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $recordingTitle)
$actionName = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, "Open transcript for $recordingTitle")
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

# The initial Save WAV action is replaced when the saved player mounts.
# Wait for this recording's player before taking the UIA handle for Save.
$null = Wait-Control "Play recording $recordingTitle" ([Windows.Automation.ControlType]::Button) $container
if ($Recover -eq "earlier") {
  $sourceWav = Join-Path $ProfileDirectory "live-recordings/$recording.wav"
  Test-HistoryExport "Save WAV copy$([char]0x2026)" "Save a copy of the recording" "dictation-copy.wav" ([IO.File]::ReadAllBytes($sourceWav)) -Root $container -ExactTitle
}
Test-ReaderCopy $container $recordingTitle $reference
Write-Host "Installed Windows History displayed and copied the complete saved transcript."
Test-HistoryExport "Export original transcript for $recordingTitle" "Export original transcript" "transcript-export.txt" ([IO.File]::ReadAllBytes($ReferenceFile))
if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The recording review lost focus before closing." }
[Windows.Forms.SendKeys]::SendWait("{ESC}")
$meetingFixtures = Split-Path (Split-Path $ReferenceFile -Parent) -Parent
if ($Recover -eq "earlier") {
  Press-Button "Review recording markers.flac"
  Test-TimedOriginal $meetingFixtures -Flac
  [Windows.Forms.SendKeys]::SendWait("{ESC}")
}
Press-Button "Review recording meeting.wav"
if ($Recover -eq "earlier") { Test-TimedOriginal $meetingFixtures }
Test-HistoryExport "Export WebVTT subtitles for meeting.wav" "Export subtitles" "transcript.vtt" ([IO.File]::ReadAllBytes((Join-Path $meetingFixtures "meeting.vtt")))
Test-HistoryExport "Export timed speaker transcript for meeting.wav" "Export timed speaker transcript" "transcript-timed-speakers.json" ([IO.File]::ReadAllBytes((Join-Path $meetingFixtures "meeting-timed-speakers.json")))
if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The meeting review lost focus before closing." }
[Windows.Forms.SendKeys]::SendWait("{ESC}")
Press-Button "Review recording tone-mono-vorbis.webm"
if ($Recover -eq "earlier") {
  $dialog = Get-RecordingReader "tone-mono-vorbis.webm" "Review recording tone-mono-vorbis.webm"
  Focus-ReaderFind $dialog
  if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The installed workspace lost focus before typing the correction query." }
  [Windows.Forms.SendKeys]::SendWait("o")
  Wait-ReaderMatch $dialog "o" "1 of 2"
  if (-not (Test-ReaderFindFocus $dialog) -or [HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) {
    throw "The correction source lost Find focus before advancing the match."
  }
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
    if ($Recover -eq "earlier") {
      Test-RevisionStep "Older revision" 1
      Test-RevisionStep "Newer revision" 2
    }
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The correction review lost foreground before locating the revision selector." }
    $selector = Wait-Control "Accepted revision" ([Windows.Automation.ControlType]::ComboBox)
    if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The correction review lost foreground before focusing the revision selector." }
    Focus-HistoryControl $selector
    $disclosure = $selector.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $step = "opening the revision list"
    try {
      if ($disclosure.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Collapsed) {
        if (-not $selector.Current.HasKeyboardFocus -or [HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) {
          throw "The correction review lost selector focus before opening the revision list."
        }
        # Open this selector directly. A Space keystroke can leave it collapsed.
        $disclosure.Expand()
      }
      Wait-FindState "the Accepted revision list to open" {
        $disclosure.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded
      } -Timer $timer
      $step = "choosing the oldest revision"
      if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The revision list lost foreground before End." }
      [Windows.Forms.SendKeys]::SendWait("{END}")
      if ($disclosure.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded) {
        if ([HistoryDesktop]::GetForegroundWindow() -ne [IntPtr]$WindowHandle) { throw "The revision list lost foreground before Enter." }
        [Windows.Forms.SendKeys]::SendWait("{ENTER}")
      }
      $step = "confirming the saved revision"
      Wait-FindState "revision 1 selected with the revision list closed" {
        Test-RevisionVisible 1
      } -Timer $timer
    } catch {
      $selector = Find-Control "Accepted revision" ([Windows.Automation.ControlType]::ComboBox)
      $state = if ($selector) { $selector.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState }
      $previous = Find-Control "Saved accepted revision 2" ([Windows.Automation.ControlType]::Text)
      $first = Find-Control "Saved accepted revision 1" ([Windows.Automation.ControlType]::Text)
      Write-Host "While ${step}: selector=$([bool]$selector), focused=$($selector -and $selector.Current.HasKeyboardFocus), popup=$state, revision1=$([bool]$first), revision2=$([bool]$previous)."
      throw
    }
    Write-Host "Confirmed saved revision 1 with the revision list closed."
  } else {
    $null = Wait-Control "Saved accepted revision $number" ([Windows.Automation.ControlType]::Text)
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
