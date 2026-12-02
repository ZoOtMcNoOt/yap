# Historical Windows session-lock test

This standalone harness preserves the Tao 0.35.3 baseline from August 1, 2026. On the same Windows machine and session, the control advanced 102,384 event-loop ticks in five seconds and exited successfully. The failing case stopped at tick 6,627 and exited with status 1. The desktop build and CI use the dependencies in the [desktop Cargo lockfile](../../desktop/src-tauri/Cargo.lock).

The desktop dependency refresh selected Tao 0.37.3 through Tauri 2.12.7. The October review verified that upstream had removed the affected code path. [Dependency review](../../docs/evidence/dependency-refresh/2026-10-03/verification.md#issue-92)

Interactive Windows qualification remains open. Record the installed YAP version, the locked Tao version, Windows version, and the observed result for both lock/unlock and Remote Desktop disconnect/reconnect. The historical harness and its pinned baseline are available in this directory.
