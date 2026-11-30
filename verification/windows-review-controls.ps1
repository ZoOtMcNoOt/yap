#requires -Version 7.4
#requires -PSEdition Core
param([int]$AppPid, [string]$Action, [string]$Value, [string]$Expected)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ReviewWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
"@
function Wait-For([string]$Description, [scriptblock]$Read) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        try { $found = & $Read; if ($found) { return $found } }
        catch [Windows.Automation.ElementNotAvailableException] {}
        catch [Runtime.InteropServices.ExternalException] {
            # WebView2 can still own the clipboard immediately after a copy.
            if ($_.Exception.GetBaseException().HResult -ne -2147221040) { throw }
        }
        Start-Sleep -Milliseconds 150
    } while ($timer.Elapsed.TotalSeconds -lt 22)
    if ($workspace) {
        $buttons = $workspace.FindAll([Windows.Automation.TreeScope]::Descendants,
            [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button))
        $labels = ($buttons | Select-Object -First 24 | ForEach-Object { $_.Current.Name }) -join ", "
        Write-Host "Installed window '$($workspace.Current.Name)' has buttons [$labels]"
    }
    throw "Timed out waiting for $Description"
}
function TopWindow([string]$Title) {
    $top = [Windows.Automation.AutomationElement]::RootElement
    $pidCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $AppPid)
    $nameCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Title)
    $window = $top.FindFirst([Windows.Automation.TreeScope]::Children, [Windows.Automation.AndCondition]::new($pidCondition, $nameCondition))
    if ($window) { return [IntPtr]$window.Current.NativeWindowHandle }
}
$handle = Wait-For "installed Yap workspace" {
    $process = Get-Process -Id $AppPid
    if ($process.MainWindowTitle -ceq "Yap") { return $process.MainWindowHandle.ToInt64() }
    TopWindow "Yap"
}
$workspace = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$handle)
function Element($Root, [string]$Name, $Type) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
    if ($Type) {
        $typeCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
        $condition = [Windows.Automation.AndCondition]::new($condition, $typeCondition)
    }
    $Root.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
}
function Focus-Window([IntPtr]$HandleToFocus) {
    if ([ReviewWindow]::GetForegroundWindow() -ne $HandleToFocus) { $null = [ReviewWindow]::SetForegroundWindow($HandleToFocus) }
    $null = Wait-For "foreground review window" { [ReviewWindow]::GetForegroundWindow() -eq $HandleToFocus }
}
function Press($Control) {
    $pattern = $null
    if ($Control.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke(); return }
    if ($Control.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) { $pattern.Select(); return }
    $Control.SetFocus()
    $null = Wait-For "focused review control" { $Control.Current.HasKeyboardFocus }
    [Windows.Forms.SendKeys]::SendWait("{ENTER}")
}
function Press-Key($Control) {
    $Control.SetFocus()
    $null = Wait-For "keyboard focus on $($Control.Current.Name)" { $Control.Current.HasKeyboardFocus }
    [Windows.Forms.SendKeys]::SendWait(" ")
}
function Confirm-ButtonAction($Control, [string]$Description, [scriptblock]$Observed) {
    Press-Key $Control
    $sinceKey = [Diagnostics.Stopwatch]::StartNew()
    $state = @{ invoked = $false }
    $null = Wait-For $Description {
        if (& $Observed) { return $true }
        # WebView2 can report focus and still miss the synthetic Space.
        # Only the exact Copy button or confirmation opener can be invoked twice.
        if (-not $state.invoked -and $sinceKey.Elapsed.TotalSeconds -ge 2) {
            $state.invoked = $true
            $pattern = $null
            if ($Control.Current.IsEnabled -and
                $Control.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
                $pattern.Invoke()
            }
        }
    }
}
function Picker([string]$Title = "Export connection review $([char]0x2014) choose a new file") {
    Wait-For "owned $Title dialog" {
        $popup = [ReviewWindow]::GetLastActivePopup([IntPtr]$handle)
        if ($popup -eq [IntPtr]::Zero -or $popup -eq [IntPtr]$handle) { return TopWindow $Title }
        $dialog = [Windows.Automation.AutomationElement]::FromHandle($popup)
        if ($dialog.Current.Name -ceq $Title -and $dialog.Current.ProcessId -eq $AppPid) { return $popup }
        TopWindow $Title
    }
}
switch ($Action) {
    { $_ -in "press", "openClearConfirmation" } {
        Focus-Window $handle
        $firstRun = @{ dismissed = $false }
        $control = Wait-For $Value {
            if (-not $firstRun.dismissed -and $Value -cin @("Knowledge", "Transcribe", "Home")) {
                $skip = Element $workspace "Skip for now"
                if ($skip -and $skip.Current.IsEnabled -and -not $skip.Current.IsOffscreen) { Press $skip; $firstRun.dismissed = $true; return }
            }
            $item = Element $workspace $Value ([Windows.Automation.ControlType]::Button)
            if (-not $item) { $item = Element $workspace $Value }
            if ($item -and $item.Current.IsOffscreen -and $item.Current.IsKeyboardFocusable) { $item.SetFocus() }
            if ($item -and $item.Current.IsEnabled) { $item }
        }
        if ($Action -eq "openClearConfirmation") {
            Confirm-ButtonAction $control "visible Clear queue confirmation" {
                $confirm = Element $workspace "Clear queue" ([Windows.Automation.ControlType]::Button)
                $confirm -and -not $confirm.Current.IsOffscreen
            }
        } else {
            Press $control
        }
    }
    "copyTranscript" {
        Focus-Window $handle
        $recording = $Value -creplace '^Copy (?:plain-text )?transcript for ', ''
        $name = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $recording)
        $button = Wait-For "transcript Copy inside the $recording review dialog" {
            foreach ($candidate in $workspace.FindAll([Windows.Automation.TreeScope]::Descendants, $name)) {
                if (-not (Element $candidate "Close" ([Windows.Automation.ControlType]::Button))) { continue }
                $copy = Element $candidate $Value ([Windows.Automation.ControlType]::Button)
                if ($copy -and $copy.Current.IsEnabled) { return $copy }
            }
        }
        $pending = "Pending import review"
        $null = Wait-For "writable clipboard" { [Windows.Forms.Clipboard]::SetText($pending); return $true }
        Confirm-ButtonAction $button "saved transcript on the independent Windows clipboard" {
            $copied = [Windows.Forms.Clipboard]::GetText().TrimEnd([char[]]"`r`n")
            if ($copied -ceq $Expected) { return $true }
            if ($copied -and $copied -cne $pending) { throw "Copy returned different text for $recording" }
            return $false
        }
    }
    "text" { $null = Wait-For $Value { Element $workspace $Value } }
    "cancel" { $dialog = Picker $Value; Focus-Window $dialog; [Windows.Forms.SendKeys]::SendWait("{ESC}") }
    { $_ -in "save", "replace", "open" } {
        $dialog = if ($Action -ceq "open") { Picker "Choose recordings" } else { Picker }
        Focus-Window $dialog
        [Windows.Forms.SendKeys]::SendWait("%n")
        $null = Wait-For "filename field" {
            [Windows.Automation.AutomationElement]::FocusedElement.Current.ControlType -in
                [Windows.Automation.ControlType]::Edit, [Windows.Automation.ControlType]::ComboBox
        }
        $null = Wait-For "writable clipboard" { [Windows.Forms.Clipboard]::SetText($Value); return $true }
        [Windows.Forms.SendKeys]::SendWait("^a")
        [Windows.Forms.SendKeys]::SendWait("^v")
        if ($Action -ceq "open") {
            $null = Wait-For "selected path in Choose recordings" {
                $field = [Windows.Automation.AutomationElement]::FocusedElement
                $pattern = $null
                [ReviewWindow]::GetForegroundWindow() -eq $dialog -and $field.Current.ProcessId -eq $AppPid -and
                    $field.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$pattern) -and
                    $pattern.Current.Value -ceq $Value
            }
        }
        [Windows.Forms.SendKeys]::SendWait("{ENTER}")
        if ($Action -ceq "open") {
            $null = Wait-For "completed Choose recordings dialog" { -not [ReviewWindow]::IsWindowVisible($dialog) }
        }
        if ($Action -ceq "replace") {
            $confirmation = Wait-For "existing-file confirmation" {
                $top = [ReviewWindow]::GetForegroundWindow()
                if ($top -ne $dialog -and $top -ne [IntPtr]::Zero -and $top -ne [IntPtr]$handle) {
                    $prompt = [Windows.Automation.AutomationElement]::FromHandle($top)
                    if ($prompt.Current.ProcessId -eq $AppPid) { Element $prompt "Yes" }
                }
            }
            Press $confirmation
        }
    }
    { $_ -in "copyReference", "copyChecksum", "copyPath" } {
        Focus-Window $handle
        $null = Wait-For "writable clipboard" { [Windows.Forms.Clipboard]::Clear(); return $true }
        if ($Action -ceq "copyReference") {
            Press (Wait-For "Copy proposal reference" { Element $workspace "Copy proposal reference" ([Windows.Automation.ControlType]::Button) })
            $result = Wait-For "copied reference or keyboard copy field" {
                if ([Windows.Forms.Clipboard]::GetText() -ceq $Value) { return "copied" }
                if (Element $workspace "Proposal reference" ([Windows.Automation.ControlType]::Edit)) { return "manual" }
            }
            if ($result -ceq "copied") { break }
        }
        $label = if ($Action -ceq "copyReference") { "Proposal reference" } else { "Review package SHA-256" }
        $field = Wait-For $label { Element $workspace $label ([Windows.Automation.ControlType]::Edit) }
        $field.SetFocus()
        $null = Wait-For "focused $label" { $field.Current.HasKeyboardFocus }
        if ($Action -ceq "copyPath") {
            [Windows.Forms.SendKeys]::SendWait("{TAB}")
            $null = Wait-For "focused saved file path" { -not $field.Current.HasKeyboardFocus }
        } else { [Windows.Forms.SendKeys]::SendWait("^a") }
        [Windows.Forms.SendKeys]::SendWait("^c")
        $null = Wait-For "expected value on the independent Windows clipboard" {
            $copied = [Windows.Forms.Clipboard]::GetText()
            if ($Action -ceq "copyPath") {
                # Rust canonicalizes the selected local directory before opening the file.
                return $copied -ceq $Value -or $copied -ceq ('\\?\' + $Value)
            }
            return $copied -ceq $Value
        }
    }
    default { throw "Unknown review action $Action" }
}
