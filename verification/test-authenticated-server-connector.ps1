#requires -Version 7.4
#requires -PSEdition Core

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Repository = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot 'exact-python-runtime.psm1') -Force
$ServerRoot = Join-Path $Repository 'server'
$Runtime = Sync-LockedServerEnvironment -ServerRoot $ServerRoot

& $Runtime.Python (Join-Path $PSScriptRoot 'authenticated-connector-server.py')
if ($LASTEXITCODE -ne 0) {
    throw "The authenticated connector failed with exit code $LASTEXITCODE."
}
