#[cfg(feature = "wdio")]
#[tauri::command]
pub(crate) fn wdio_build_git_sha() -> &'static str {
    env!("YAP_BUILD_GIT_SHA")
}

#[cfg(feature = "wdio")]
#[tauri::command]
pub(crate) fn wdio_process_id() -> u32 {
    std::process::id()
}
