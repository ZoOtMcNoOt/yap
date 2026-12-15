# Yap Desktop

Yap supports local dictation, recording queues on an organization server, and offline review of saved transcripts and corrections on Windows, macOS and Linux.

When an organization-server recording is deferred, its queue row shows **Waiting to retry**. Select the recording to see the scheduler’s explanation and the earliest local date and time for another attempt. Yap reads this deadline from the individual recording job’s ledger. Organization connection checks have their own retry schedule. [Recording scheduler](src-tauri/src/jobs/drain/error.rs)

## Run the app

Use Node 26 LTS, pnpm 12.25.1 and the repository’s Rust toolchain. Windows needs the MSVC C++ build tools and WebView2. macOS needs Xcode Command Line Tools. Linux needs the GTK 3, GTK Layer Shell, WebKitGTK 4.1, Ayatana AppIndicator, ALSA and librsvg development packages. For the managed Debian environment, follow the [cloud setup](../docs/runbooks/cloud-development.md#set-up).

For integrated verification gates, install Corepack with `npm install --global corepack@0.36.0` and run `corepack enable`. The managed Debian setup installs it for you.

From the repository root, start the native app.

```sh
cd desktop
pnpm install --frozen-lockfile
pnpm tauri dev
```

The interface and fixture tests run without model weights. Local dictation needs an installed speech model. The [package workflow used by the installer checks](https://github.com/ZoOtMcNoOt/yap/blob/c58c1c61d5af2fb83044f4c319f56605b5eea302/.github/workflows/desktop-packages.yml) shows the native speech runtime and build command for each host.

## Verify local dictation

From the repository root, run `python verification/test-desktop-dictation.py`
on Windows, macOS or Linux to download and verify the pinned Nemotron model.
Pass `--installed-models PATH` to use an existing Yap models directory offline.
The native recognizer must transcribe the reference recording, return empty
text for silence, and transcribe the recording again after the session resets.

## Build a development installer

From `desktop/`, run `pnpm install --frozen-lockfile` and
`pnpm tauri build --debug --ci -- --locked` on the target desktop.

| Host | Package under `src-tauri/target/debug/bundle/` | Hosted startup check |
| --- | --- | --- |
| Windows x64 | NSIS installer in `nsis/` | The Windows installer workflow exercises installation and launch. |
| Apple silicon macOS | Disk image in `dmg/` | The runner copies Yap.app off the disk image, ejects it and launches the installed copy with a fresh profile. |
| Linux x64 | Debian package in `deb/` | The runner installs the package in Debian 13, checks its desktop entry and waits for a visible X11 window. |

The macOS check also verifies the bundle identifier and microphone permission
description. Both new checks compare each installed resource to its source.
These checks cover development packages. Signing, microphone capture and
real-model dictation have separate qualification steps.

## Desktop automation

Run the unit suite with `pnpm test` and check the production build with `pnpm build` from `desktop/`. For browser tests, install Chromium once with `pnpm exec playwright install chromium`, then run `pnpm test:e2e`. The managed Debian setup configures its system Chromium.

Use Node 26 LTS for WebdriverIO. From `desktop/`, run `pnpm test:desktop:build` to build the app with its embedded driver, then `pnpm test:desktop` to run the smoke suite. WDIO uses the debug `yap-desktop` executable under `src-tauri/target/debug/` (`yap-desktop.exe` on Windows). Set `APP_BINARY` to test a different build.

Playwright and WDIO write failure artifacts under `tests/results/`. Use `pnpm test:e2e:update` to update intended browser snapshot changes. Windows automation and installer checks require PowerShell Core 7.4 or newer.

## Windows installer validation

Windows stores Yap data in `%APPDATA%\com.mcnatg1.yap`. On first launch after an upgrade, Yap migrates recognized data from `%LOCALAPPDATA%\Yap`. It checks file hashes before removing old copies and can resume an interrupted migration. A conflict or lock timeout stops startup and writes a diagnostic to the user’s temporary directory. [Migration and recovery rules](src-tauri/src/paths/legacy_migration.rs)

Run the installer lifecycle on a fresh Windows runner, Sandbox or disposable VM. The stock NSIS installer uses Yap’s real application identity. In that environment, run these commands from `desktop/`.

```powershell
pnpm tauri build --bundles nsis
$env:YAP_DISPOSABLE_WINDOWS = "1"
pnpm test:nsis:disposable
```

The harness checks launch, bundled notices and provenance. It verifies that silent uninstall preserves app data and the install-location registry record. Dispose of the VM after the run. [Installer checks](tests/scripts/smoke-nsis.ps1)
