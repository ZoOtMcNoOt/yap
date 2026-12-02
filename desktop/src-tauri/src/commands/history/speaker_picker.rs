use std::path::PathBuf;

const TITLE: &str = "Choose original recording";
const FILTER: &str = "Original recording";

#[cfg(not(target_os = "linux"))]
pub(super) fn choose_original(
    window: &tauri::WebviewWindow,
    extension: &'static str,
) -> Result<Option<PathBuf>, ()> {
    use tauri_plugin_dialog::DialogExt;

    window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(TITLE)
        .add_filter(FILTER, &[extension])
        .blocking_pick_file()
        .map(|selected| selected.into_path().map_err(|_| ()))
        .transpose()
}

#[cfg(target_os = "linux")]
pub(super) fn choose_original(
    window: &tauri::WebviewWindow,
    extension: &'static str,
) -> Result<Option<PathBuf>, ()> {
    use gtk::prelude::*;

    // rfd's GTK3 backend creates this native dialog without its requested parent.
    // Give GTK the workspace directly so the window manager can restore focus.
    let workspace = window.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let Ok(parent) = workspace.gtk_window() else {
                return;
            };
            let chooser = gtk::FileChooserNative::new(
                Some(TITLE),
                Some(&parent),
                gtk::FileChooserAction::Open,
                None,
                None,
            );
            chooser.set_modal(true);
            chooser.set_local_only(true);
            let filter = gtk::FileFilter::new();
            filter.set_name(Some(FILTER));
            filter.add_pattern(&format!("*.{extension}"));
            chooser.add_filter(filter);
            gtk::glib::MainContext::default().spawn_local(async move {
                let selection = match chooser.run_future().await {
                    gtk::ResponseType::Accept => chooser.filename().map(Some).ok_or(()),
                    _ => Ok(None),
                };
                chooser.destroy();
                let _ = sender.send(selection);
            });
        })
        .map_err(|_| ())?;
    receiver.recv().map_err(|_| ())?
}
