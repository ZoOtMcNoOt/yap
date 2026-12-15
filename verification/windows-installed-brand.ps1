#requires -Version 7.4
#requires -PSEdition Core
param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'

$installed = (Resolve-Path -LiteralPath $Executable).Path
$registration = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Yap'
if ($registration.DisplayName -cne 'Yap' -or $registration.DisplayIcon.Trim('"') -ine $installed) {
    throw 'The current-user install registration does not identify the installed Yap executable as its display icon.'
}

$programs = [Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)
$desktop = [Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)
$startLinks = @(Get-ChildItem -LiteralPath $programs -File -Recurse -Filter 'Yap.lnk')
if ($startLinks.Count -ne 1) { throw "Expected one current-user Start menu launcher for Yap, found $($startLinks.Count)." }
$links = @($startLinks[0], (Get-Item -LiteralPath (Join-Path $desktop 'Yap.lnk')))
$shell = New-Object -ComObject WScript.Shell
foreach ($link in $links) {
    $shortcut = $shell.CreateShortcut($link.FullName)
    if ($shortcut.TargetPath -ine $installed) { throw "The '$($link.FullName)' launcher does not target the installed Yap executable." }
    $icon = $shortcut.IconLocation
    if ($icon -and $icon -notmatch '^,\s*0$') {
        $iconFile, $index = $icon -split ',(?=\s*-?\d+$)', 2
        if ([Environment]::ExpandEnvironmentVariables($iconFile.Trim('"')) -ine $installed -or [int]$index -ne 0) {
            throw "The '$($link.FullName)' launcher overrides the installed Yap icon."
        }
    }
}

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LauncherIcon {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern uint PrivateExtractIcons(string path, int index, int width, int height, out IntPtr icon, out uint id, uint count, uint flags);
    [DllImport("user32.dll")]
    public static extern bool DestroyIcon(IntPtr icon);
}
'@
function Get-IconPixels([string]$Path, [int]$Size) {
    $handle = [IntPtr]::Zero
    [uint32]$id = 0
    if ([LauncherIcon]::PrivateExtractIcons($Path, 0, $Size, $Size, [ref]$handle, [ref]$id, 1, 0) -ne 1 -or $handle -eq [IntPtr]::Zero) {
        throw "Windows could not extract the $Size px launcher icon from '$Path'."
    }
    try {
        $icon = [Drawing.Icon]::FromHandle($handle)
        $bitmap = $icon.ToBitmap()
        try {
            if ($bitmap.Width -ne $Size -or $bitmap.Height -ne $Size) { throw "Windows returned unexpected launcher icon dimensions." }
            $pixels = [byte[]]::new($Size * $Size * 4)
            for ($y = 0; $y -lt $Size; $y++) {
                for ($x = 0; $x -lt $Size; $x++) {
                    [BitConverter]::GetBytes($bitmap.GetPixel($x, $y).ToArgb()).CopyTo($pixels, 4 * ($y * $Size + $x))
                }
            }
            return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($pixels))
        } finally { $bitmap.Dispose(); $icon.Dispose() }
    } finally { $null = [LauncherIcon]::DestroyIcon($handle) }
}
$source = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../desktop/src-tauri/icons/icon.ico')).Path
foreach ($size in 16, 32) {
    $expected = Get-IconPixels $source $size
    $actual = Get-IconPixels $installed $size
    if ($actual -cne $expected) { throw "Installed Yap launcher pixels differ from the reviewed icon at $size px." }
    Write-Host "Windows extracted the reviewed $size px launcher icon from the installed executable (ARGB SHA-256 $actual)."
}
Write-Host 'The current-user Start menu, desktop launcher, and registered display icon resolve to the installed Yap executable.'
