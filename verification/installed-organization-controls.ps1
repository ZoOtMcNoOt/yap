#requires -Version 7.4
param([Parameter(Mandatory)][int]$AppPid, [Parameter(Mandatory)][ValidateSet("press","text")][string]$Action, [Parameter(Mandatory)][string]$Label)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms
Add-Type -Path (Join-Path $PSScriptRoot "../product/desktop/tests/scripts/InstalledWorkspace.cs")
$handle = [InstalledWorkspace]::Find($AppPid, 30, "Yap")
Write-Host "Found installed Yap window for process $AppPid"
$root = [Windows.Automation.AutomationElement]::FromHandle($handle)
function Find-Item([string]$Name, $Role) {
    $nameFilter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $Name)
    $roleFilter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Role)
    $root.FindFirst([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.AndCondition]::new($nameFilter,$roleFilter))
}
$button = [Windows.Automation.ControlType]::Button
$role = if ($Action -eq "press") { $button } else { [Windows.Automation.ControlType]::Text }
$watch = [Diagnostics.Stopwatch]::StartNew()
while ($watch.Elapsed.TotalSeconds -lt 35) {
    if ($Action -eq "press" -and $Label -eq "Settings") {
        $skip = Find-Item "Skip for now" $button
        if ($skip -and $skip.Current.IsEnabled -and -not $skip.Current.IsOffscreen) {
            Write-Host "Dismissing first-run language prompt"
            $skip.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            Start-Sleep -Milliseconds 175
            continue
        }
    }
    $item = Find-Item $Label $role
    if ($item -and $item.Current.IsEnabled) {
        if ($Action -eq "text") { Write-Host "Observed $Label"; return }
        if ($item.Current.IsOffscreen) {
            $scroll = $null
            if ($item.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern, [ref]$scroll)) {
                $scroll.ScrollIntoView()
            }
        }
        if ($Label -eq "Organization server") {
            $disclosure = $null
            if ($item.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$disclosure)) {
                if ($disclosure.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded) {
                    Write-Host "Expanding organization settings"
                    $disclosure.Expand()
                }
                return
            }
        }
        $invoke = $null
        if ($item.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
            Write-Host "Invoking $Label"
            $invoke.Invoke()
            return
        }
        $item.SetFocus()
        if (-not $item.Current.HasKeyboardFocus) { throw "Could not focus the installed $Label button" }
        [Windows.Forms.SendKeys]::SendWait(" ")
        return
    }
    Start-Sleep -Milliseconds 125
}
throw "Installed Yap did not expose $Action / $Label"
