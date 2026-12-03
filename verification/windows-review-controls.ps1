#requires -Version 7.4
#requires -PSEdition Core
param([int]$AppPid, [string]$Action, [string]$Value)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ReviewWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr h);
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
$handle = Wait-For "installed Yap workspace" {
    $process = Get-Process -Id $AppPid
    if ($process.MainWindowTitle -ceq "Yap") { return $process.MainWindowHandle.ToInt64() }
    $top = [Windows.Automation.AutomationElement]::RootElement
    $pidCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $AppPid)
    $nameCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, "Yap")
    $window = $top.FindFirst([Windows.Automation.TreeScope]::Children, [Windows.Automation.AndCondition]::new($pidCondition, $nameCondition))
    if ($window) { $window.Current.NativeWindowHandle }
}
$workspace = [Windows.Automation.AutomationElement]::FromHandle([IntPtr]$handle)
function Element($Root, [string]$Name, $Type, [switch]$KeyboardFocusable) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
    if ($Type) {
        $typeCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
        $condition = [Windows.Automation.AndCondition]::new($condition, $typeCondition)
    }
    if ($KeyboardFocusable) {
        $focusCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::IsKeyboardFocusableProperty, $true)
        $condition = [Windows.Automation.AndCondition]::new($condition, $focusCondition)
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
function Test-FocusedReviewButton($Button) {
    if (-not $Button -or -not $Button.Current.IsEnabled) { return $false }
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    $focused -and [Windows.Automation.Automation]::Compare($focused, $Button) -and
        [ReviewWindow]::GetForegroundWindow() -eq [IntPtr]$handle
}
function Picker {
    Wait-For "owned Save dialog" {
        $popup = [ReviewWindow]::GetLastActivePopup([IntPtr]$handle)
        if ($popup -eq [IntPtr]::Zero -or $popup -eq [IntPtr]$handle) { return }
        $dialog = [Windows.Automation.AutomationElement]::FromHandle($popup)
        if ($dialog.Current.Name -ceq "Export connection review $([char]0x2014) choose a new file" -and $dialog.Current.ProcessId -eq $AppPid) { $popup }
    }
}
switch ($Action) {
    "press" {
        Focus-Window $handle
        $control = Wait-For $Value {
            $item = Element $workspace $Value ([Windows.Automation.ControlType]::Button)
            if (-not $item) { $item = Element $workspace $Value }
            if ($item -and $item.Current.IsOffscreen -and $item.Current.IsKeyboardFocusable) { $item.SetFocus() }
            if ($item -and $item.Current.IsEnabled) { $item }
        }
        Press $control
    }
    "keyboardSignIn" {
        $button = Wait-For "enabled $Value" {
            $item = Element $workspace $Value ([Windows.Automation.ControlType]::Button)
            if ($item -and $item.Current.IsEnabled) { $item }
        }
        if ([ReviewWindow]::GetForegroundWindow() -ne [IntPtr]$handle) { throw "The sign-in workspace lost focus." }
        $button.SetFocus()
        $null = Wait-For "keyboard focus on $Value" { Test-FocusedReviewButton $button }
        [Windows.Forms.SendKeys]::SendWait("{ENTER}")
        $null = Wait-For "keyboard focus to return to the enabled Sign out button" {
            Test-FocusedReviewButton (Element $workspace "Sign out" ([Windows.Automation.ControlType]::Button))
        }
    }
    "openReceipt" {
        Focus-Window $handle
        $checksum = { Element $workspace "Review package SHA-256" ([Windows.Automation.ControlType]::Edit) }
        if (-not (& $checksum)) {
            $button = Wait-For $Value {
                $item = Element $workspace $Value ([Windows.Automation.ControlType]::Button)
                if ($item -and $item.Current.IsEnabled) { $item }
            }
            $button.SetFocus()
            $null = Wait-For "focused receipt disclosure" { $button.Current.HasKeyboardFocus }
            if (-not (& $checksum)) {
                $expand = $null
                if ($button.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expand) -and
                    $expand.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::LeafNode) {
                    if ($expand.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded) {
                        $expand.Expand()
                    }
                } else {
                    [Windows.Forms.SendKeys]::SendWait("{ENTER}")
                }
            }
        }
        $null = Wait-For "open receipt with checksum field" $checksum
    }
    "waitGone" { $null = Wait-For "dismissal of $Value" { -not (Element $workspace $Value ([Windows.Automation.ControlType]::Button)) } }
    "text" { $null = Wait-For $Value { Element $workspace $Value } }
    "cancel" { $dialog = Picker; Focus-Window $dialog; [Windows.Forms.SendKeys]::SendWait("{ESC}") }
    { $_ -in "save", "replace" } {
        $dialog = Picker
        Focus-Window $dialog
        [Windows.Forms.SendKeys]::SendWait("%n")
        $null = Wait-For "filename field" {
            [Windows.Automation.AutomationElement]::FocusedElement.Current.ControlType -in
                [Windows.Automation.ControlType]::Edit, [Windows.Automation.ControlType]::ComboBox
        }
        $null = Wait-For "writable clipboard" { [Windows.Forms.Clipboard]::SetText($Value); return $true }
        [Windows.Forms.SendKeys]::SendWait("^a")
        [Windows.Forms.SendKeys]::SendWait("^v")
        [Windows.Forms.SendKeys]::SendWait("{ENTER}")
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
        $label = switch ($Action) {
            "copyReference" { "Proposal reference" }
            "copyChecksum" { "Review package SHA-256" }
            "copyPath" { "Saved file path" }
        }
        $fieldType = if ($Action -cne "copyPath") { [Windows.Automation.ControlType]::Edit }
        $field = Wait-For $label { Element $workspace $label $fieldType -KeyboardFocusable }
        $field.SetFocus()
        $null = Wait-For "focused $label" { $field.Current.HasKeyboardFocus }
        if ($Action -cne "copyPath") { [Windows.Forms.SendKeys]::SendWait("^a") }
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
