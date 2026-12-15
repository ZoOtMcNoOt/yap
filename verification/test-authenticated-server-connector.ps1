#requires -Version 7.4
#requires -PSEdition Core

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Repository = Split-Path -Parent $PSScriptRoot
Import-Module (Join-Path $PSScriptRoot 'exact-python-runtime.psm1') -Force
$ServerRoot = Join-Path $Repository 'server'
$Runtime = Sync-LockedServerEnvironment -ServerRoot $ServerRoot
$HttpPort = 18765
$LivePort = 18766

function Test-LoopbackListener {
    param(
        [Parameter(Mandatory)]
        [int] $Port
    )

    $Client = [Net.Sockets.TcpClient]::new()
    try {
        $Connection = $Client.ConnectAsync('127.0.0.1', $Port)
        return $Connection.Wait(500) -and $Client.Connected
    }
    catch {
        return $false
    }
    finally {
        $Client.Dispose()
    }
}

foreach ($RequiredPort in @($HttpPort, $LivePort)) {
    if (Test-LoopbackListener -Port $RequiredPort) {
        throw "The authenticated connector gate requires port $RequiredPort to be unowned."
    }
}

# Build the exact Rust test binary before minting the short-lived synthetic
# bearer. A clean hosted checkout can spend several minutes compiling; build
# time must not consume the credential lifetime being exercised by the test.
Push-Location -LiteralPath (Join-Path $Repository 'desktop\src-tauri')
try {
    & cargo test `
        --locked `
        'python_authenticated_server_accepts_signed_bearer' `
        --lib `
        --no-run
    if ($LASTEXITCODE -ne 0) {
        throw "The authenticated connector test binary failed to build with exit code $LASTEXITCODE."
    }
}
finally {
    Pop-Location
}

$CanonicalTemp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$StateRoot = [IO.Path]::GetFullPath(
    (Join-Path $CanonicalTemp "yap-authenticated-connector-$([guid]::NewGuid().ToString('N'))")
)
if ([IO.Path]::GetDirectoryName($StateRoot) -cne $CanonicalTemp) {
    throw 'The authenticated connector state root escaped the temporary directory.'
}
New-Item -ItemType Directory -Path $StateRoot | Out-Null
$TokenFile = Join-Path $StateRoot 'access-token.txt'

$PreviousPythonPath = [Environment]::GetEnvironmentVariable(
    'PYTHONPATH',
    [EnvironmentVariableTarget]::Process
)
$env:PYTHONPATH = Join-Path $Repository 'server\src'
$Server = Start-Process `
    -FilePath $Runtime.Python `
    -ArgumentList @(
        (Join-Path $PSScriptRoot 'authenticated-connector-server.py')
        '--port'
        [string]$HttpPort
        '--live-port'
        [string]$LivePort
        '--state-root'
        $StateRoot
        '--token-file'
        $TokenFile
    ) `
    -PassThru `
    -WindowStyle Hidden

try {
    $Ready = $false
    for ($Attempt = 0; $Attempt -lt 30; $Attempt++) {
        if (
            (Test-Path -LiteralPath $TokenFile -PathType Leaf) -and
            (Test-LoopbackListener -Port $HttpPort) -and
            (Test-LoopbackListener -Port $LivePort)
        ) {
            $Ready = $true
            break
        }
        $Server.Refresh()
        if ($Server.HasExited) {
            throw 'The authenticated Python server exited before connector verification.'
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $Ready) {
        throw 'The authenticated Python server did not become ready.'
    }

    $env:YAP_TEST_AUTH_SERVER_URL = "http://127.0.0.1:$HttpPort"
    $env:YAP_TEST_AUTH_SERVER_LIVE_ORIGIN = "http://127.0.0.1:$LivePort"
    $env:YAP_TEST_AUTH_SERVER_TOKEN = (
        Get-Content -LiteralPath $TokenFile -Raw
    ).Trim()
    if (-not $env:YAP_TEST_AUTH_SERVER_TOKEN) {
        throw 'The synthetic access token was unavailable.'
    }
    # ponytail: cargo from the crate dir so rustup reads rust-toolchain.toml.
    # rustup resolves by cwd and ignores --manifest-path.
    Push-Location -LiteralPath (Join-Path $Repository 'desktop\src-tauri')
    try {
        $Results = & cargo test `
            --locked `
            'python_authenticated_server_accepts_signed_bearer' `
            --lib -- --ignored --format pretty --color never
        if ($LASTEXITCODE -ne 0) {
            throw "The authenticated server connector failed with exit code $LASTEXITCODE."
        }
        # Cargo exits successfully even if the filter selects no tests.
        if (
            $Results -cnotcontains 'test server_connector::client::tests::python_authenticated_server_accepts_signed_bearer_over_http ... ok' -or
            $Results -cnotcontains 'test server_connector::authorization::live_websocket::tests::python_authenticated_server_accepts_signed_bearer_over_live_websocket ... ok'
        ) {
            throw 'The authenticated connector requires both the HTTP and live WebSocket tests to pass.'
        }
    }
    finally {
        Pop-Location
    }
}
finally {
    [Environment]::SetEnvironmentVariable(
        'PYTHONPATH',
        $PreviousPythonPath,
        [EnvironmentVariableTarget]::Process
    )
    Remove-Item Env:YAP_TEST_AUTH_SERVER_TOKEN -ErrorAction SilentlyContinue
    Remove-Item Env:YAP_TEST_AUTH_SERVER_URL -ErrorAction SilentlyContinue
    Remove-Item Env:YAP_TEST_AUTH_SERVER_LIVE_ORIGIN -ErrorAction SilentlyContinue
    Stop-Process -Id $Server.Id -Force -ErrorAction SilentlyContinue
    $Server.WaitForExit(5000) | Out-Null
    foreach ($RequiredPort in @($HttpPort, $LivePort)) {
        $Deadline = [DateTime]::UtcNow.AddSeconds(5)
        while (Test-LoopbackListener -Port $RequiredPort) {
            if ([DateTime]::UtcNow -ge $Deadline) {
                throw "Port $RequiredPort remained owned after authenticated connector teardown."
            }
            Start-Sleep -Milliseconds 100
        }
    }
    $ResolvedStateRoot = [IO.Path]::GetFullPath($StateRoot)
    if (
        [IO.Path]::GetDirectoryName($ResolvedStateRoot) -cne $CanonicalTemp -or
        -not $ResolvedStateRoot.StartsWith(
            "$CanonicalTemp\yap-authenticated-connector-",
            [StringComparison]::Ordinal
        )
    ) {
        throw 'Refusing to remove an unexpected authenticated connector state root.'
    }
    Remove-Item -LiteralPath $ResolvedStateRoot -Recurse -Force
}
