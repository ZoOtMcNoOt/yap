use std::fs;
use std::path::{Path, PathBuf};

use tokio::io::{AsyncBufRead, AsyncBufReadExt};
use tokio::net::UnixListener;

use crate::error::OrchestratorError;

use crate::agent_admission_protocol::MAXIMUM_REQUEST_BYTES;

pub(crate) async fn read_bounded_request<R>(reader: &mut R) -> Result<Vec<u8>, OrchestratorError>
where
    R: AsyncBufRead + Unpin,
{
    let mut request = Vec::new();
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            return Ok(request);
        }
        let through_newline = available
            .iter()
            .position(|byte| *byte == b'\n')
            .map_or(available.len(), |index| index + 1);
        let remaining = MAXIMUM_REQUEST_BYTES + 1 - request.len();
        let consumed = through_newline.min(remaining);
        request.extend_from_slice(&available[..consumed]);
        reader.consume(consumed);
        if request.ends_with(b"\n") || request.len() > MAXIMUM_REQUEST_BYTES {
            return Ok(request);
        }
    }
}

pub(crate) struct BoundSocket {
    pub(crate) listener: UnixListener,
    path: PathBuf,
    device: u64,
    inode: u64,
}

impl BoundSocket {
    pub(crate) fn bind(path: &Path) -> Result<Self, OrchestratorError> {
        use std::os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt};

        let parent = path
            .parent()
            .ok_or_else(|| OrchestratorError::new("admission socket parent is invalid"))?;
        if parent.canonicalize()? != parent {
            return Err(OrchestratorError::new(
                "admission socket parent must be canonical",
            ));
        }
        let parent_metadata = fs::symlink_metadata(parent)?;
        if !parent_metadata.file_type().is_dir()
            || parent_metadata.file_type().is_symlink()
            || parent_metadata.permissions().mode() & 0o077 != 0
            || parent_metadata.uid() != unsafe { libc::geteuid() }
        {
            return Err(OrchestratorError::new(
                "admission socket parent must be an owner-private service directory",
            ));
        }
        match fs::symlink_metadata(path) {
            Ok(_) => {
                return Err(OrchestratorError::new(
                    "admission socket destination already exists",
                ));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        let listener = UnixListener::bind(path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        let metadata = fs::symlink_metadata(path)?;
        if !metadata.file_type().is_socket()
            || metadata.permissions().mode() & 0o777 != 0o600
            || metadata.uid() != unsafe { libc::geteuid() }
        {
            let _ = fs::remove_file(path);
            return Err(OrchestratorError::new(
                "admission socket identity is invalid",
            ));
        }
        fs::File::open(parent)?.sync_all()?;
        Ok(Self {
            listener,
            path: path.to_owned(),
            device: metadata.dev(),
            inode: metadata.ino(),
        })
    }
}

impl Drop for BoundSocket {
    fn drop(&mut self) {
        use std::os::unix::fs::MetadataExt;

        if fs::symlink_metadata(&self.path)
            .is_ok_and(|metadata| metadata.dev() == self.device && metadata.ino() == self.inode)
        {
            let _ = fs::remove_file(&self.path);
            if let Some(parent) = self.path.parent() {
                let _ = fs::File::open(parent).and_then(|directory| directory.sync_all());
            }
        }
    }
}
