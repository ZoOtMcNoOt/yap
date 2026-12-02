#requires -Version 7.4
#requires -PSEdition Core

param(
    [Parameter(Mandatory)]
    [ValidateSet('Start', 'Wait')]
    [string] $Stage
)

$ErrorActionPreference = 'Stop'

if ($Stage -eq 'Start') {
    $directory = Join-Path $env:RUNNER_TEMP 'yap-speech-libraries'
    New-Item -ItemType Directory -Path $directory -ErrorAction Stop | Out-Null
    $worker = Start-Process -FilePath (Get-Command python.exe).Source -PassThru -NoNewWindow `
        -WorkingDirectory $env:GITHUB_WORKSPACE `
        -ArgumentList @('verification/stage-desktop-speech-runtime.py', 'windows-x86_64', "`"$directory`"", '--extract') `
        -RedirectStandardOutput (Join-Path $directory 'stage.log') `
        -RedirectStandardError (Join-Path $directory 'stage.err')
    "YAP_SPEECH_STAGE_PID=$($worker.Id)" >> $env:GITHUB_ENV
    "SHERPA_ONNX_LIB_DIR=$(Join-Path $directory lib)" >> $env:GITHUB_ENV
    return
}

if (-not (Test-Path -LiteralPath $env:SHERPA_ONNX_LIB_DIR -PathType Container)) {
    $worker = Get-Process -Id $env:YAP_SPEECH_STAGE_PID -ErrorAction SilentlyContinue
    if ($worker -and -not $worker.WaitForExit(180000)) {
        throw 'Speech library staging timed out.'
    }
}
if (-not (Test-Path -LiteralPath $env:SHERPA_ONNX_LIB_DIR -PathType Container)) {
    Get-Content (Join-Path (Split-Path $env:SHERPA_ONNX_LIB_DIR) 'stage.err')
    throw 'Could not stage the pinned speech libraries.'
}
