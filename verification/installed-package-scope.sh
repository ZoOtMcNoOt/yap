#!/usr/bin/env bash
# Select expensive installed journeys from the exact changes under test.
set -eu
test "$(git rev-parse HEAD)" = "$HEAD_SHA"

changed() {
  local output=$1 status
  shift
  if git diff --quiet --no-ext-diff --no-renames "$range" -- "$@"; then
    echo "$output=false" >> "$GITHUB_OUTPUT"
  else
    status=$?
    test "$status" = 1
    echo "$output=true" >> "$GITHUB_OUTPUT"
  fi
}

case "$GITHUB_EVENT_NAME" in
  pull_request)
    range="$BASE_SHA...$HEAD_SHA"
    ;;
  push)
    if ! git cat-file -e "$BEFORE_SHA^{commit}" 2>/dev/null; then
      # A first push or a rewritten branch may not retain the previous commit.
      echo "required=false" >> "$GITHUB_OUTPUT"
      echo "model_repair=true" >> "$GITHUB_OUTPUT"
      echo "first_run=true" >> "$GITHUB_OUTPUT"
      exit 0
    fi
    range="$BEFORE_SHA..$HEAD_SHA"
    ;;
  workflow_dispatch)
    echo "required=false" >> "$GITHUB_OUTPUT"
    echo "model_repair=${MODEL_REPAIR_REQUESTED:-false}" >> "$GITHUB_OUTPUT"
    echo "first_run=true" >> "$GITHUB_OUTPUT"
    exit 0
    ;;
  *) echo "Unexpected package event: $GITHUB_EVENT_NAME" >&2; exit 1 ;;
esac

if [[ "${GITHUB_JOB:-}" == linux ]]; then
  changed model_repair \
    .github/workflows/desktop-packages.yml verification/installed-package-scope.sh \
    verification/test-installed-model-repair.py verification/test-desktop-dictation.py verification/desktop_accessibility.py \
    verification/package-profile.py verification/fixtures/package-profile/local-dictation \
    desktop/src-tauri/tauri.linux.conf.json desktop/src-tauri/Cargo.toml desktop/src-tauri/Cargo.lock \
    desktop/src-tauri/src/commands/replay.rs desktop/src/components/history/saved-dictation-dialog.tsx \
    desktop/src/components/history/history-action-menu.tsx server/model-pools.lock.json server/tests/fixtures/asr/2086-149220-0033.wav \
    desktop/src-tauri/src/commands/setup.rs desktop/src-tauri/src/stt/fallback_model.rs desktop/src-tauri/src/stt/model.rs desktop/src-tauri/src/stt/nemotron.rs \
    desktop/src-tauri/src/stt/fallback_model desktop/src-tauri/src/stt/model desktop/src-tauri/src/stt/nemotron \
    desktop/src/components/panels/settings-sheet.tsx desktop/src/components/settings/settings-primitives.tsx \
    desktop/src/components/settings/settings-lifecycle.ts desktop/src/components/settings/system-settings-section.tsx \
    desktop/src/hooks/use-settings-control.ts desktop/src/lib/setup-model.ts desktop/src/lib/setup-model-state.ts desktop/src/settings.ts
  exit 0
fi

if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  changed required \
    .github/workflows/installed-review.yml .github/workflows/desktop-packages.yml \
    desktop/src/components/knowledge desktop/src-tauri/src/knowledge_connections \
    desktop/src-tauri/src/knowledge_connections.rs desktop/src-tauri/src/server_connector/knowledge_connections.rs \
    desktop/tests/scripts/smoke-nsis.ps1 verification/fixtures/connection-review.json \
    ':(glob)verification/*review-controls.*' verification/test-installed-review.py \
    verification/test-macos-dmg.sh verification/installed-package-scope.sh
else
  echo "required=false" >> "$GITHUB_OUTPUT"
fi

changed first_run \
  .github/workflows/desktop-packages.yml verification/installed-package-scope.sh \
  verification/test-installed-first-run.py verification/test-macos-dmg.sh \
  verification/macos-review-controls.swift verification/windows-first-run-controls.ps1 \
  verification/windows-installed-brand.ps1 desktop/tests/scripts/smoke-nsis.ps1 \
  desktop/src/App.tsx desktop/src/components/onboarding desktop/src/components/app/app-icon.tsx \
  desktop/src/components/panels/settings-sheet.tsx desktop/src/components/panels/workspace-header.tsx desktop/src/components/panels/history-panel.tsx \
  desktop/src/components/panels/drop-hero.tsx desktop/src/components/settings/system-settings-section.tsx \
  desktop/src/components/settings/primary-language-setting.tsx desktop/src/components/settings/settings-primitives.tsx desktop/src/components/settings/server-settings-rows.tsx \
  desktop/src/hooks/use-workspace-navigation.ts desktop/src/lib/workspace.ts desktop/src/lib/language-display.ts \
  desktop/src/components/ui/button.tsx desktop/src/components/ui/dialog.tsx desktop/src/components/ui/select.tsx desktop/src/components/ui/use-modal-focus-return.ts \
  desktop/src-tauri/icons desktop/src-tauri/src/app.rs desktop/src-tauri/src/tray.rs desktop/src-tauri/src/live/overlay_window.rs \
  desktop/src-tauri/src/language_preferences desktop/src-tauri/src/language/live_catalog.rs \
  ':(glob)desktop/src-tauri/tauri*.conf.json' ':(glob)desktop/tests/e2e/first-run*.spec.ts'
