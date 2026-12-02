#!/usr/bin/env bash
# Install into a disposable Applications directory and launch after ejecting the image.
set -euo pipefail

mode=${2:---recovery}
if [[ $# -lt 1 || $# -gt 2 || ! -f $1 || $1 != *.dmg || ($mode != --recovery && $mode != --dictation-only && $mode != --connection-review) ]]; then
  echo "Expected a built Yap disk image and optional --dictation-only or --connection-review." >&2
  exit 1
fi

work=$(mktemp -d)
volume="$work/volume"
applications="$work/Applications"
test_home="$work/home"
profile="$test_home/Library/Application Support/com.mcnatg1.yap"
checks=$(cd "$(dirname "$0")" && pwd)
mkdir "$volume" "$applications" "$test_home"
attached=false
cleanup() {
  if [[ $attached == true ]]; then
    hdiutil detach "$volume" || return 1
  fi
  # Never recurse into a volume if macOS refused to detach it.
  rm -rf "$applications" "$test_home"
  rmdir "$volume" "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

install_copy() {
  hdiutil attach -readonly -nobrowse -mountpoint "$volume" "$1"
  attached=true
  if [[ ! -d "$volume/Yap.app" || -L "$volume/Yap.app" ]]; then
    echo "The mounted image must contain the Yap.app bundle." >&2
    exit 1
  fi
  ditto "$volume/Yap.app" "$applications/Yap.app"
  hdiutil detach "$volume"
  attached=false
}
launch() {
  python3 "$checks/test-desktop-package.py" --macos-app "$applications/Yap.app" --test-home "$test_home" "$@"
}

run_installed_check() {
  local app="$applications/Yap.app" binary
  binary=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Contents/Info.plist")
  python3 "$checks/$1" "$app/Contents/MacOS/$binary"
}

install_copy "$1"
if [[ $mode == --recovery ]]; then
  if [[ ${YAP_CHECK_FIRST_RUN:-} == true ]]; then
    run_installed_check test-installed-first-run.py
  fi
  launch
  python3 "$checks/package-profile.py" seed "$profile"
  rm -rf "$applications/Yap.app"
  python3 "$checks/package-profile.py" verify "$profile"
  install_copy "$1"
  launch --recover earlier
  launch --recover both
  python3 "$checks/package-profile.py" verify "$profile"
  swift "$checks/test-macos-reopen.swift" "$applications/Yap.app" "$test_home/hidden-launch"
elif [[ $mode == --connection-review ]]; then
  run_installed_check test-installed-review.py
else
  controls="$RUNNER_TEMP/dictation-controls"
  profiler="$checks/../desktop/src-tauri/target/debug/examples/nemotron_profile"
  failed=0
  for session in 1 2 3; do
    echo "Installed Mac dictation session $session of 3"
    if ! python3 "$checks/test-macos-live-dictation.py" "$applications/Yap.app" \
      "$RUNNER_TEMP/installed-dictation/models" "$YAP_TEST_AUDIO_SWITCH" "$controls" "$profiler"; then
      failed=1
    fi
  done
  if (( failed )); then exit 1; fi
fi
shasum -a 256 "$1"
