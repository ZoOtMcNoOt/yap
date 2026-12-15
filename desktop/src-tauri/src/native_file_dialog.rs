use std::path::PathBuf;

pub(crate) enum Action<'a> {
    Open,
    #[cfg(target_os = "linux")]
    OpenMultiple,
    Save {
        filename: &'a str,
    },
}

pub(crate) enum DialogError {
    Unavailable(String),
    PathUnavailable(String),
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

    choose_with_gtk(
        window,
        action,
        title,
        filter_name,
        &[extension],
        FileChooserExt::filename,
    )
    .map_err(|_| ())
}

pub(crate) fn choose_local_files(
    window: &tauri::WebviewWindow,
    title: &str,
    filter_name: &str,
    extensions: &[&str],
) -> Result<Option<Vec<PathBuf>>, DialogError> {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        choose_with_gtk(
            window,
            Action::OpenMultiple,
            title,
            filter_name,
            extensions,
            |chooser| {
                chooser
                    .files()
                    .into_iter()
                    .map(|file| file.path())
                    .collect()
            },
        )
    }
    #[cfg(not(target_os = "linux"))]
    {
        use tauri_plugin_dialog::DialogExt;
        window
            .dialog()
            .file()
            .set_title(title)
            .add_filter(filter_name, extensions)
            .blocking_pick_files()
            .map(|selection| {
                selection
                    .into_iter()
                    .map(|file| {
                        file.into_path()
                            .map_err(|error| DialogError::PathUnavailable(error.to_string()))
                    })
                    .collect()
            })
            .transpose()
    }
}

#[cfg(target_os = "linux")]
fn choose_with_gtk<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    action: Action<'_>,
    title: &str,
    filter_name: &str,
    extensions: &[&str],
    read_selection: fn(&gtk::FileChooserNative) -> Option<T>,
) -> Result<Option<T>, DialogError> {
    use gtk::prelude::*;

    // rfd's GTK3 backend omits the requested parent. GTK needs the workspace
    // to let the window manager restore focus when a native dialog is dismissed.
    let (mode, multiple, filename) = match action {
        Action::Open => (gtk::FileChooserAction::Open, false, None),
        Action::OpenMultiple => (gtk::FileChooserAction::Open, true, None),
        Action::Save { filename } => (
            gtk::FileChooserAction::Save,
            false,
            Some(filename.to_owned()),
        ),
    };
    let title = title.to_owned();
    let filter_name = filter_name.to_owned();
    let patterns: Vec<_> = extensions
        .iter()
        .map(|extension| format!("*.{extension}"))
        .collect();
    let workspace = window.clone();
    let (sender, receiver) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let parent = match workspace.gtk_window() {
                Ok(parent) => parent,
                Err(error) => {
                    let _ = sender.send(Err(DialogError::Unavailable(error.to_string())));
                    return;
                }
            };
            let chooser =
                gtk::FileChooserNative::new(Some(&title), Some(&parent), mode, None, None);
            chooser.set_modal(true);
            chooser.set_local_only(true);
            if multiple {
                chooser.set_select_multiple(true);
            }
            if let Some(filename) = filename {
                chooser.set_do_overwrite_confirmation(true);
                chooser.set_current_name(&filename);
            }
            let filter = gtk::FileFilter::new();
            filter.set_name(Some(&filter_name));
            for pattern in &patterns {
                filter.add_pattern(pattern);
            }
            chooser.add_filter(filter);
            gtk::glib::MainContext::default().spawn_local(async move {
                let selection = match chooser.run_future().await {
                    gtk::ResponseType::Accept => {
                        read_selection(&chooser).map(Some).ok_or_else(|| {
                            DialogError::PathUnavailable(
                                "The selection contains a non-local file.".into(),
                            )
                        })
                    }
                    _ => Ok(None),
                };
                chooser.destroy();
                let _ = sender.send(selection);
            });
        })
        .map_err(|error| DialogError::Unavailable(error.to_string()))?;
    receiver.recv().map_err(|_| {
        DialogError::Unavailable(
            "The native file chooser closed before returning a selection.".into(),
        )
    })?
}
