# Native connector checks against the Python server

## What counts as a pass

The ordinary Rust suite used to report three successes even when no Python service was running. All three tests returned early without their fixture variables. Running just those tests without any fixture reported two authenticated passes and one development pass in 0.00 seconds.

Those tests now appear as ignored in an ordinary run. The dedicated [development](../../../verification/test-server-connector.ps1) and [authenticated](../../../verification/test-authenticated-server-connector.ps1) checks start their own loopback services, run the fixture tests explicitly and require a successful result for each named case. A successful Cargo process with no matching tests is insufficient.

| Required case | Evidence from the service |
| --- | --- |
| [Development health](../../../desktop/src-tauri/tests/server_connector.rs) | Version 1 reports Ready with no server capabilities. |
| [Authenticated HTTP](../../../desktop/src-tauri/src/server_connector/client/tests.rs) | The protected request accepts a synthetic credential from the local fixture. |
| [Authenticated live connection](../../../desktop/src-tauri/src/server_connector/authorization/live_websocket/tests.rs) | The live service admits the same fixture identity and the connector closes the WebSocket cleanly. |

## Repeat on Windows

Use the two `rust-connectors` jobs in [CI](../../../.github/workflows/ci.yml). Both populate the locked Python environment before launching the contained runtime. The authenticated job compiles the test binary before starting the short-lived fixture. The [runtime wrapper](../../../verification/run-hosted-windows-runtime-check.mjs) keeps child output private and still requires process cleanup.

## Linux checks on December 15, 2026

In an isolated network namespace with only loopback, Python 3.12.14 and the locked dependencies, all ten development tests passed against the development service and both authenticated tests passed against the [synthetic identity service](../../../verification/authenticated-connector-server.py). The temporary fixture directory was removed. An earlier local environment had websockets 16.1.1 and failed the live handshake. The verified run used the pinned 17.4. No dependency changed.

- Explicitly requesting the three fixture tests without starting either server produced three failures. Omitting only the live origin failed the WebSocket case and left the HTTP case passing.
- A mistyped filter returned exit code zero with zero tests. PowerShell 7.4.19 ran both result checks against captured Rust output. Both rejected an empty run, each missing or ignored required test and a nonzero exit. Both accepted the full passing output.
- The first concurrent suite run also hit the unrelated 250 ms capture loss timeout. That test passed three times in isolation with the original limit. The full locked suite with two test threads passed 1,529 tests and ignored 15, including the three cases exercised separately above.

These runs exercise a local fixture. Organization identity, certificate trust, deployment networking and speech inference need separate qualification. They do not establish the cause of the [earlier Windows process exit](https://github.com/ZoOtMcNoOt/yap/actions/runs/49577073111/job/152657936741).
