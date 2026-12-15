#requires -Version 7.4
#requires -PSEdition Core
param(
  [Parameter(Mandatory)][string]$AppExecutable,
  [Parameter(Mandatory)][string]$DataRoot,
  [Parameter(Mandatory)][string]$Models,
  [Parameter(Mandatory)][scriptblock]$CheckPreview
)
$ErrorActionPreference = "Stop"

# This extra launch leaves the stock install and reinstall profile untouched.
$app = Start-Process -FilePath $AppExecutable -PassThru -Environment @{
  YAP_APP_DATA_DIR = $DataRoot
  YAP_MODELS_DIR = $Models
}
try {
  $window = [InstalledWorkspace]::Find($app.Id, 30, "Yap")
  & $CheckPreview $app $window
  if ($app.HasExited) { throw "Yap exited during the offline preview." }
} finally {
  if (-not $app.HasExited) {
    $app.Kill($true)
    if (-not $app.WaitForExit(10000)) { throw "The preview process tree could not be reaped." }
  }
  $app.Dispose()
}
