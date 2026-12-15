#requires -Version 7.4
#requires -PSEdition Core
param(
    [Parameter(Mandatory)][int]$AppPid,
    [Parameter(Mandatory)][ValidateSet('import', 'dictation', 'library', 'queue', 'recovery')][string]$Route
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
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr handle, out uint pid);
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
function Wait-Focused([string]$Name, $Type = $null) {
    $null = Wait-For "keyboard focus on '$Name'" {
        $focus = [Windows.Automation.AutomationElement]::FocusedElement
        [FirstRunWindow]::GetForegroundWindow() -eq $window -and $focus.Current.Name -ceq $Name -and
            (-not $Type -or $focus.Current.ControlType -eq $Type)
    }
}
function Test-Heading($Element, [int]$Level) {
    # Older managed UIA clients do not register every property that WebView2 supports.
    $headingProperty = [Windows.Automation.AutomationProperty]::LookupById(30173) # UIA_HeadingLevelPropertyId
    if ($headingProperty) {
        $value = $Element.GetCurrentPropertyValue($headingProperty, $true)
        if ($value -ne [Windows.Automation.AutomationElement]::NotSupported) {
            return $value.ToString() -ceq "Level$Level"
        }
    }
    $ariaRoleProperty = [Windows.Automation.AutomationProperty]::LookupById(30101) # UIA_AriaRolePropertyId
    if ($ariaRoleProperty) {
        $role = $Element.GetCurrentPropertyValue($ariaRoleProperty, $true)
        if ($role -is [string] -and $role) { return $role -ceq 'heading' }
    }
    return $Element.Current.ControlType -in [Windows.Automation.ControlType]::Text, [Windows.Automation.ControlType]::Group
}
function Test-EmptyLibrary($Focus) {
    return $Focus.Current.Name -ceq 'Recording library' -and (Test-Heading $Focus 1) -and
        (Find-Named $workspace 'No recordings yet')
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

function Wait-WelcomeFocus {
    # The visible top-level HWND can precede its WebView2 document or an initial focus change.
    $entry = @{ Ready = $false; Activation = 'not requested' }
    try {
        $null = Wait-For 'the rendered first-run workspace and its focused Welcome heading' {
            if (-not $entry.Ready) {
                $language = Find-Named $workspace 'Primary language' ([Windows.Automation.ControlType]::ComboBox)
                if (-not $language -or $language.Current.IsOffscreen) { return $false }
                $entry.Ready = $true
                if ([FirstRunWindow]::GetForegroundWindow() -ne $window) {
                    $entry.Activation = [FirstRunWindow]::SetForegroundWindow($window)
                }
            }
            $focus = [Windows.Automation.AutomationElement]::FocusedElement
            [FirstRunWindow]::GetForegroundWindow() -eq $window -and $focus -and
                $focus.Current.Name -ceq 'Welcome to Yap' -and (Test-Heading $focus 1)
        }
    } catch {
        $foreground = [FirstRunWindow]::GetForegroundWindow()
        [uint32]$owner = 0
        $null = [FirstRunWindow]::GetWindowThreadProcessId($foreground, [ref]$owner)
        $focus = [Windows.Automation.AutomationElement]::FocusedElement
        $windows = "workspace=$window (PID $AppPid), foreground=$foreground (PID $owner)"
        $focused = "type=$($focus.Current.ControlType.ProgrammaticName), PID=$($focus.Current.ProcessId), Welcome=$($focus.Current.Name -ceq 'Welcome to Yap')"
        throw "First-run focus failed. Language observed=$($entry.Ready), activation=$($entry.Activation), $windows, focus: $focused."
    }
}
Wait-WelcomeFocus
if ($Route -eq 'recovery') {
    Tab-To 'Retry setup check' ([Windows.Automation.ControlType]::Button)
    $preference = Join-Path $env:YAP_APP_DATA_DIR 'primary-language.json'
    $bytes = [IO.File]::ReadAllBytes($preference)
    if ($bytes.Length -ne 1 -or $bytes[0] -ne 255) { throw 'Unexpected language recovery fixture.' }
    [IO.File]::Delete($preference)
    Send-Key '{ENTER}'
    Wait-Focused 'Primary language' ([Windows.Automation.ControlType]::ComboBox)
    Tab-To 'Skip for now' ([Windows.Automation.ControlType]::Button)
    Send-Key '{ENTER}'
    $null = Wait-For 'keyboard focus on the empty recording library heading' {
        [FirstRunWindow]::GetForegroundWindow() -eq $window -and
            (Test-EmptyLibrary ([Windows.Automation.AutomationElement]::FocusedElement))
    }
    Write-Host 'Installed first run: Retry focused the recovered language selector, and Skip focused the library.'
    return
}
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
$null = Wait-For "first-run task selector to dismiss" {
    -not (Find-Named $workspace 'Browse recording library' ([Windows.Automation.ControlType]::Button)) -and
    -not (Find-Named $workspace $action ([Windows.Automation.ControlType]::Button))
}
$null = Wait-For "focus in the '$destination' destination" {
    $focus = [Windows.Automation.AutomationElement]::FocusedElement
    if ([FirstRunWindow]::GetForegroundWindow() -ne $window -or $focus.Current.Name -cne $destination) { return $false }
    if ($Route -in 'import', 'dictation') {
        $dialog = $focus
        while ($dialog -and $dialog.Current.Name -cne 'Settings') {
            $dialog = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($dialog)
        }
        if (-not $dialog) { return $false }
        if ($Route -eq 'import') {
            return $focus.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
                (Find-Named $dialog 'Server URL' ([Windows.Automation.ControlType]::Edit))
        }
        return $focus.Current.ControlType -eq [Windows.Automation.ControlType]::Group -and
            (Find-Named $focus 'Install' ([Windows.Automation.ControlType]::Button))
    }
    if ($Route -eq 'queue') {
        return (Test-Heading $focus 2) -and (Find-Named $workspace 'Set up transcription' ([Windows.Automation.ControlType]::Button))
    }
    return (Test-EmptyLibrary $focus)
}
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
