use crate::live::actions;

use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const SHOW_APP: &str = "show_app";
const START_DICTATING: &str = "start_dictating";
const STOP_RECORDING: &str = "stop_recording";
const QUIT: &str = "quit";

#[cfg(target_os = "macos")]
fn installed_bundle(executable: &std::path::Path) -> Option<&std::path::Path> {
    let directory = executable.parent()?;
    let bundle = directory.parent()?.parent()?;
    (directory.ends_with("Contents/MacOS") && bundle.extension()? == "app").then_some(bundle)
}

fn show_from_tray(app: &tauri::AppHandle) {
    actions::show_main_window(app);

    #[cfg(target_os = "macos")]
    {
        let Ok(executable) = tauri::utils::platform::current_exe() else {
            crate::diagnostics::log("macOS tray reopen: executable unavailable");
            return;
        };
        let Some(bundle) = installed_bundle(&executable) else {
            crate::diagnostics::log("macOS tray reopen: bundle unavailable");
            return;
        };
        // Showing a window can unhide Yap without activating it. Use the same
        // LaunchServices reopen as the Dock, only after an explicit tray action.
        let mut opener = match std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(bundle)
            .spawn()
        {
            Ok(child) => child,
            Err(error) => {
                crate::diagnostics::log(&format!("macOS tray reopen failed: {error}"));
                return;
            }
        };
        crate::diagnostics::log("macOS tray reopen: open started");
        tauri::async_runtime::spawn_blocking(move || match opener.wait() {
            Ok(status) if status.success() => {
                crate::diagnostics::log("macOS tray reopen: open exited 0")
            }
            Ok(status) => {
                crate::diagnostics::log(&format!("macOS tray reopen exited with {status}"))
            }
            Err(error) => {
                crate::diagnostics::log(&format!("macOS tray reopen could not finish: {error}"))
            }
        });
    }
}

fn dispatch_menu_action(app: &tauri::AppHandle, action: &str) -> bool {
    match action {
        SHOW_APP => show_from_tray(app),
        START_DICTATING => actions::start_live_from_app(app),
        STOP_RECORDING => actions::stop_live_from_app(app),
        QUIT => actions::quit_from_app(app),
        _ => return false,
    }
    true
}

#[cfg(feature = "wdio")]
#[tauri::command]
pub(crate) fn wdio_dispatch_tray_action(
    app: tauri::AppHandle,
    action: String,
) -> Result<(), String> {
    if !matches!(action.as_str(), SHOW_APP | QUIT) {
        return Err("WDIO may dispatch only the restore and quit tray actions.".into());
    }
    dispatch_menu_action(&app, &action)
        .then_some(())
        .ok_or_else(|| "Unknown tray action.".into())
}

pub(crate) fn install(app: &tauri::AppHandle) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text(SHOW_APP, "Show Yap")
        .text(START_DICTATING, "Start Dictating")
        .text(STOP_RECORDING, "Stop Recording")
        .separator()
        .text(QUIT, "Quit")
        .build()?;

    let tray = TrayIconBuilder::with_id("yap")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("Yap")
        .on_menu_event(|app, event| {
            dispatch_menu_action(app, event.id().as_ref());
        })
        .on_tray_icon_event(|tray, event| {
            #[cfg(target_os = "macos")]
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state,
                ..
            } = &event
            {
                crate::diagnostics::log(match button_state {
                    MouseButtonState::Down => "macOS tray: primary down",
                    MouseButtonState::Up => "macOS tray: primary up",
                });
            }
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            ) {
                show_from_tray(tray.app_handle());
            }
        });

    #[cfg(target_os = "macos")]
    let tray = tray
        .icon(tauri::include_image!("icons/tray-template.png"))
        .icon_as_template(true);
    #[cfg(not(target_os = "macos"))]
    let tray = match app.default_window_icon().cloned() {
        Some(icon) => tray.icon(icon),
        None => tray,
    };

    tray.build(app)?;
    Ok(())
}
