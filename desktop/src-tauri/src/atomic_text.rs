use std::{
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use crate::atomic_file;

mod new_file;
pub(crate) use new_file::NewFileDestination;

pub(crate) fn write(path: &Path, text: &str) -> std::io::Result<()> {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| std::io::Error::new(ErrorKind::InvalidInput, "missing file name"))?;
    let legacy_temp = path.with_file_name(format!("{file_name}.part"));
    match std::fs::remove_file(&legacy_temp) {
        Ok(()) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }

    publish(path, text, atomic_file::replace_same_directory)
}

pub(crate) fn write_new(destination: &NewFileDestination, text: &str) -> std::io::Result<()> {
    write_new_with(destination, |file| file.write_all(text.as_bytes()))
}

pub(crate) fn write_new_with(
    destination: &NewFileDestination,
    write: impl FnOnce(&mut std::fs::File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    destination.publish_with(write, NewFileDestination::commit_new)
}

fn publish(
    path: &Path,
    text: &str,
    commit: fn(&Path, &Path) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let (temp, mut file) = reserve_sibling_temp_file(path)?;
    let result = (|| {
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        commit(&temp, path)?;
        atomic_file::sync_parent_directory(path)
    })();
    if result.is_err() {
        match std::fs::remove_file(&temp) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    result
}

fn reserve_sibling_temp_file(path: &Path) -> std::io::Result<(PathBuf, std::fs::File)> {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| std::io::Error::new(ErrorKind::InvalidInput, "missing file name"))?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let pid = std::process::id();
    for attempt in 0..32 {
        let temp = path.with_file_name(format!("{file_name}.{pid}.{nonce}.{attempt}.part"));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        ErrorKind::AlreadyExists,
        "could not reserve temporary text path",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn post_commit_error_preserves_exact_new_file_and_refuses_replacement_on_retry() {
        let root = std::env::temp_dir().join(format!(
            "yap-export-post-commit-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&root).unwrap();
        let destination = root.join("review.txt");
        let admitted = NewFileDestination::open(&destination).unwrap();
        let text = "Reviewed café — 日本語\nDose: 25 mg.";
        let result = admitted.publish(text, |destination, staging| {
            destination.commit_new(staging)?;
            Err(std::io::Error::other("commit acknowledgement unavailable"))
        });
        assert_eq!(result.unwrap_err().kind(), ErrorKind::Other);
        assert_eq!(std::fs::read(&destination).unwrap(), text.as_bytes());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        assert_eq!(
            write_new(&admitted, "replacement").unwrap_err().kind(),
            ErrorKind::AlreadyExists
        );
        assert_eq!(std::fs::read(&destination).unwrap(), text.as_bytes());
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        drop(admitted);
        std::fs::remove_dir_all(root).unwrap();
    }
}
