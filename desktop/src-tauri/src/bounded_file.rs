use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata, OpenOptions},
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

pub(crate) fn read_text(path: &Path, maximum_bytes: usize) -> io::Result<String> {
    String::from_utf8(read_bytes(path, maximum_bytes)?)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

pub(crate) fn read_bytes(path: &Path, maximum_bytes: usize) -> io::Result<Vec<u8>> {
    read_bytes_after_admission(path, maximum_bytes, || {})
}

/// Opens a bounded regular file without following a final link. Streaming
/// owners retain this handle rather than inspecting a pathname and reopening
/// a potentially different source. The returned metadata belongs to the handle.
pub(crate) fn open_regular_file(path: &Path, maximum_bytes: u64) -> io::Result<(File, Metadata)> {
    let file = open_no_follow(path)?;
    let metadata = file.metadata()?;
    validate_metadata(&metadata, maximum_bytes)?;
    Ok((file, metadata))
}

fn read_bytes_after_admission(
    path: &Path,
    maximum_bytes: usize,
    after_admission: impl FnOnce(),
) -> io::Result<Vec<u8>> {
    let (mut file, opened_metadata) = open_regular_file(path, maximum_bytes as u64)?;
    after_admission();
    let (admitted_path, path_metadata) = open_regular_file(path, maximum_bytes as u64)?;
    if opened_metadata.len() != path_metadata.len() || !same_file_identity(&file, &admitted_path)? {
        return Err(invalid_data("opened file differs from its admitted path"));
    }
    let expected_bytes = usize::try_from(opened_metadata.len())
        .map_err(|_| invalid_data("file length is out of range"))?;
    let bytes = read_to_end(&mut file, maximum_bytes)?;
    if bytes.len() != expected_bytes {
        return Err(invalid_data("file changed while it was read"));
    }
    Ok(bytes)
}

pub(crate) fn read_to_string(reader: &mut impl Read, maximum_bytes: usize) -> io::Result<String> {
    String::from_utf8(read_to_end(reader, maximum_bytes)?)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

pub(crate) fn read_to_end(reader: &mut impl Read, maximum_bytes: usize) -> io::Result<Vec<u8>> {
    let read_limit = u64::try_from(maximum_bytes)
        .ok()
        .and_then(|limit| limit.checked_add(1))
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "read limit is out of range"))?;
    let mut bytes = Vec::with_capacity(maximum_bytes.min(64 * 1024));
    reader.take(read_limit).read_to_end(&mut bytes)?;
    if bytes.len() > maximum_bytes {
        return Err(invalid_data("file exceeded its read limit"));
    }
    Ok(bytes)
}

fn validate_metadata(metadata: &Metadata, maximum_bytes: u64) -> io::Result<()> {
    if !metadata.is_file()
        || metadata_is_link_or_reparse(metadata)
        || metadata.len() > maximum_bytes
    {
        return Err(invalid_data("path is not a bounded regular file"));
    }
    Ok(())
}

fn invalid_data(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[cfg(windows)]
fn open_no_follow(path: &Path) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;

    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const FILE_SHARE_READ: u32 = 0x0000_0001;
    OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
}

#[cfg(unix)]
pub(crate) fn open_no_follow(path: &Path) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;

    OpenOptions::new()
        .read(true)
        // A path substituted with a FIFO must reach the type check without
        // waiting for a writer. O_NONBLOCK does not change regular-file reads.
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
}

#[cfg(not(any(unix, windows)))]
fn open_no_follow(_path: &Path) -> io::Result<File> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "no-follow reads are unsupported on this platform",
    ))
}

#[cfg(windows)]
pub(crate) fn metadata_is_link_or_reparse(metadata: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;

    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
    metadata.file_type().is_symlink()
        || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
pub(crate) fn metadata_is_link_or_reparse(metadata: &Metadata) -> bool {
    metadata.file_type().is_symlink()
}

#[cfg(unix)]
pub(crate) fn same_file_identity(left: &File, right: &File) -> io::Result<bool> {
    use std::os::unix::fs::MetadataExt;

    let left = left.metadata()?;
    let right = right.metadata()?;
    Ok((left.dev(), left.ino()) == (right.dev(), right.ino()))
}

#[cfg(windows)]
pub(crate) fn same_file_identity(left: &File, right: &File) -> io::Result<bool> {
    Ok(windows_file_identity(left)? == windows_file_identity(right)?)
}

#[cfg(windows)]
fn windows_file_identity(file: &File) -> io::Result<(u32, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };

    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut information) }
        .map_err(|_| io::Error::last_os_error())?;
    Ok((
        information.dwVolumeSerialNumber,
        (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow),
    ))
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn same_file_identity(_left: &File, _right: &File) -> io::Result<bool> {
    Ok(false)
}

pub(crate) fn sha256_reader(
    file: &mut File,
    expected_bytes: u64,
    ensure_active: &mut impl FnMut() -> Result<(), String>,
) -> Result<String, String> {
    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("failed to seek imported recording: {error}"))?;
    let mut digest = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    let mut remaining = expected_bytes;
    while remaining > 0 {
        ensure_active()?;
        let requested = usize::try_from(remaining.min(buffer.len() as u64))
            .map_err(|_| "imported recording hash length is out of range")?;
        let read = file
            .read(&mut buffer[..requested])
            .map_err(|error| format!("failed to hash imported recording: {error}"))?;
        if read == 0 {
            return Err("imported recording changed while it was being hashed".into());
        }
        digest.update(&buffer[..read]);
        remaining -= read as u64;
    }
    ensure_active()?;
    let mut trailing = [0_u8; 1];
    if file
        .read(&mut trailing)
        .map_err(|error| format!("failed to verify imported recording length: {error}"))?
        != 0
    {
        return Err("imported recording changed while it was being hashed".into());
    }
    Ok(format_digest(digest.finalize().as_slice()))
}

pub(crate) fn format_digest(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::{open_regular_file, read_bytes_after_admission, read_text, read_to_end};

    static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

    fn scratch(label: &str) -> std::path::PathBuf {
        let id = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("yap-bounded-{label}-{}-{id}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn streaming_open_checks_the_handle_type_and_size_before_reading() {
        let dir = scratch("stream");
        let path = dir.join("source");
        std::fs::write(&path, b"bounded").unwrap();
        let (mut file, metadata) = open_regular_file(&path, 7).unwrap();
        assert_eq!(metadata.len(), 7);
        assert_eq!(read_to_end(&mut file, 7).unwrap(), b"bounded");
        drop(file);
        assert_eq!(
            open_regular_file(&path, 6).unwrap_err().kind(),
            std::io::ErrorKind::InvalidData
        );
        assert!(open_regular_file(&dir, 1024).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn streaming_open_refuses_a_link_to_an_otherwise_valid_file() {
        let dir = scratch("link");
        let source = dir.join("source");
        let link = dir.join("link");
        std::fs::write(&source, b"approved").unwrap();
        std::os::unix::fs::symlink(&source, &link).unwrap();
        assert!(open_regular_file(&link, 8).is_err());
        assert_eq!(std::fs::read(&source).unwrap(), b"approved");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn streaming_open_refuses_a_fifo_without_waiting_for_a_writer() {
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::OpenOptionsExt;
        let dir = scratch("fifo");
        let fifo = dir.join("source");
        let name = std::ffi::CString::new(fifo.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        let source = fifo.clone();
        let (send, receive) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            send.send(open_regular_file(&source, 1024)).unwrap();
        });
        let result = receive.recv_timeout(std::time::Duration::from_secs(1));
        // Release a regressed blocking reader before failing, so CI can
        // report the error instead of hanging indefinitely.
        let writer = result.is_err().then(|| {
            std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(&fifo)
                .unwrap()
        });
        reader.join().unwrap();
        drop(writer);
        std::fs::remove_dir_all(dir).unwrap();
        assert_eq!(
            result
                .expect("FIFO admission must not wait for a writer")
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn stream_reader_rejects_content_past_the_limit() {
        let mut source = std::io::Cursor::new(vec![0_u8; 9]);

        let error = read_to_end(&mut source, 8).unwrap_err();

        assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
    }

    #[test]
    fn path_reader_accepts_exact_bound_and_rejects_oversized_content() {
        let id = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("yap-bounded-file-{}-{id}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.txt");
        std::fs::write(&path, "12345678").unwrap();
        assert_eq!(read_text(&path, 8).unwrap(), "12345678");

        std::fs::write(&path, "123456789").unwrap();
        let error = read_text(&path, 8).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn path_reader_prevents_or_rejects_equal_length_replacement_after_admission() {
        use std::cell::RefCell;

        let id = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("yap-bounded-race-{}-{id}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.txt");
        let replacement = dir.join("replacement.txt");
        let admitted = dir.join("admitted.txt");
        std::fs::write(&path, "admitted").unwrap();
        std::fs::write(&replacement, "replaced").unwrap();
        let swap = RefCell::new(None);

        let result = read_bytes_after_admission(&path, 8, || {
            let outcome = std::fs::rename(&path, &admitted)
                .and_then(|_| std::fs::rename(&replacement, &path));
            *swap.borrow_mut() = Some(outcome);
        });

        match swap.into_inner().unwrap() {
            Ok(()) => {
                let error = result.unwrap_err();
                assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
                assert!(error
                    .to_string()
                    .contains("opened file differs from its admitted path"));
            }
            Err(_) => assert_eq!(result.unwrap(), b"admitted"),
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
