use std::path::PathBuf;

pub(crate) enum Action<'a> {
    Open,
    Save { filename: &'a str },
}

/// Called on the blocking worker that owns the operation and its admission permit.
#[cfg(not(target_os = "linux"))]
pub(crate) fn choose_local_file(
    window: &tauri::WebviewWindow,
    action: Action<'_>,
    title: &str,
    filter_name: &str,
    extension: &str,
) -> Result<Option<PathBuf>, ()> {
    use tauri_plugin_dialog::DialogExt;

    let dialog = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(title)
        .add_filter(filter_name, &[extension]);
    let selected = match action {
        Action::Open => dialog.blocking_pick_file(),
        Action::Save { filename } => dialog.set_file_name(filename).blocking_save_file(),
    };
    selected
        .map(|file| file.into_path().map_err(|_| ()))
        .transpose()
}

#[cfg(target_os = "linux")]
pub(crate) fn choose_local_file(
    window: &tauri::WebviewWindow,
    action: Action<'_>,
    title: &str,
    filter_name: &str,
    extension: &str,
) -> Result<Option<PathBuf>, ()> {
    use gtk::prelude::*;

    // rfd's GTK3 backend omits the requested parent. GTK needs the workspace
    // to let the window manager restore focus when a native dialog is dismissed.
    let (mode, filename) = match action {
        Action::Open => (gtk::FileChooserAction::Open, None),
        Action::Save { filename } => (gtk::FileChooserAction::Save, Some(filename.to_owned())),
    };
    let title = title.to_owned();
    let filter_name = filter_name.to_owned();
    let pattern = format!("*.{extension}");
    let workspace = window.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let Ok(parent) = workspace.gtk_window() else {
                return;
            };
            let chooser =
                gtk::FileChooserNative::new(Some(&title), Some(&parent), mode, None, None);
            chooser.set_modal(true);
            chooser.set_local_only(true);
            if let Some(filename) = filename {
                chooser.set_do_overwrite_confirmation(true);
                chooser.set_current_name(&filename);
            }
            let filter = gtk::FileFilter::new();
            filter.set_name(Some(&filter_name));
            filter.add_pattern(&pattern);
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
