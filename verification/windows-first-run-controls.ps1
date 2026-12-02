#requires -Version 7.4
#requires -PSEdition Core
param(
    [Parameter(Mandatory)][int]$AppPid,
    [Parameter(Mandatory)][ValidateSet('import', 'dictation', 'library', 'queue')][string]$Route
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -Path (Join-Path $PSScriptRoot '../desktop/tests/scripts/InstalledWorkspace.cs')
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FirstRunWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string windowClass, string title);
}
'@

$window = [InstalledWorkspace]::Find($AppPid, 30, 'Yap')
$workspace = [Windows.Automation.AutomationElement]::FromHandle($window)
function Wait-For([string]$Description, [scriptblock]$Read) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        try { $result = & $Read; if ($result) { return $result } }
        catch [Windows.Automation.ElementNotAvailableException] {}
        Start-Sleep -Milliseconds 100
    } while ($timer.Elapsed.TotalSeconds -lt 12)
    $focus = [Windows.Automation.AutomationElement]::FocusedElement
    throw "Timed out waiting for $Description. Focus was '$($focus.Current.Name)' ($($focus.Current.ControlType.ProgrammaticName))."
}
function Find-Named($Root, [string]$Name, $Type) {
    $nameCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
    if ($Type) {
        $typeCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
        $nameCondition = [Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
    }
    $Root.FindFirst([Windows.Automation.TreeScope]::Descendants, $nameCondition)
}
function Send-Key([string]$Key) {
    if ([FirstRunWindow]::GetForegroundWindow() -ne $window) { throw 'Yap lost foreground keyboard focus.' }
    [Windows.Forms.SendKeys]::SendWait($Key)
}
function Wait-Focused([string]$Name) {
    $null = Wait-For "keyboard focus on '$Name'" {
        $focus = [Windows.Automation.AutomationElement]::FocusedElement
        [FirstRunWindow]::GetForegroundWindow() -eq $window -and $focus.Current.Name -ceq $Name
    }
}
function Tab-To([string]$Name, $Type) {
    $null = Wait-For "enabled '$Name'" {
        $target = Find-Named $workspace $Name $Type
        $target -and $target.Current.IsEnabled
    }
    $visited = [Collections.Generic.HashSet[string]]::new()
    while ($true) {
        $focus = [Windows.Automation.AutomationElement]::FocusedElement
        if ($focus.Current.Name -ceq $Name -and $focus.Current.ControlType -eq $Type) { return }
        $id = $focus.GetRuntimeId() -join '.'
        if (-not $visited.Add($id)) { throw "Tab returned to '$($focus.Current.Name)' without reaching '$Name'." }
        Send-Key '{TAB}'
        $null = Wait-For "Tab to move from '$($focus.Current.Name)'" {
            $next = [Windows.Automation.AutomationElement]::FocusedElement
            $next -and ($next.GetRuntimeId() -join '.') -ne $id
        }
    }
}

if ([FirstRunWindow]::GetForegroundWindow() -ne $window) { $null = [FirstRunWindow]::SetForegroundWindow($window) }
Wait-Focused 'Welcome to Yap'
Tab-To 'Primary language' ([Windows.Automation.ControlType]::ComboBox)
Send-Key '{ENTER}'
$language = Wait-For 'a focused primary language choice' {
    $focus = [Windows.Automation.AutomationElement]::FocusedElement
    if ($focus.Current.ControlType -eq [Windows.Automation.ControlType]::ListItem -and $focus.Current.Name) { $focus.Current.Name }
}
Send-Key '{ENTER}'
Wait-Focused 'Primary language'
Tab-To 'Confirm language' ([Windows.Automation.ControlType]::Button)
Send-Key '{ENTER}'
Wait-Focused 'Choose how to transcribe'
$action, $destination = switch ($Route) {
    'import'    { 'Set up recording imports', 'Organization server' }
    'dictation' { 'Set up local model', 'On-device dictation' }
    'library'   { 'Browse recording library', 'Recording library' }
    'queue'     { 'View recording queue', 'Set up recording imports' }
}
Tab-To $action ([Windows.Automation.ControlType]::Button)
Send-Key '{ENTER}'
Wait-Focused $destination
Write-Host "Installed first-run route '$Route' confirmed '$language' and moved keyboard focus to '$destination'."

if ($Route -eq 'library') {
    $taskbar = [FirstRunWindow]::FindWindowEx([IntPtr]::Zero, [IntPtr]::Zero, 'Shell_TrayWnd', $null)
    $notificationArea = if ($taskbar -ne [IntPtr]::Zero) {
        [FirstRunWindow]::FindWindowEx($taskbar, [IntPtr]::Zero, 'TrayNotifyWnd', $null)
    }
    $trayItem = if ($notificationArea -and $notificationArea -ne [IntPtr]::Zero) {
        Find-Named ([Windows.Automation.AutomationElement]::FromHandle($notificationArea)) 'Yap' ([Windows.Automation.ControlType]::Button)
    }
    if ($trayItem -and -not $trayItem.Current.IsOffscreen) {
        Write-Host "The notification area exposed an onscreen 'Yap' button. Tray pixels were not sampled."
    } else {
        Write-Host "The notification area did not expose an onscreen 'Yap' button. Rendered tray appearance remains unverified."
    }
}
