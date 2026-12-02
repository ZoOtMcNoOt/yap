//! Digest the same uninterrupted byte stream handed to the FLAC decoder.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read},
    sync::{Arc, Mutex},
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(in crate::jobs) struct OriginalFlac {
    pub(in crate::jobs) byte_length: u64,
    pub(in crate::jobs) sha256: String,
}

#[derive(Default)]
struct Progress {
    hash: Sha256,
    bytes: u64,
}

#[derive(Clone, Default)]
pub(super) struct StreamDigest {
    progress: Arc<Mutex<Progress>>,
}

struct DigestReader {
    file: File,
    digest: StreamDigest,
}

impl Read for DigestReader {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        let n = self.file.read(bytes)?;
        let mut progress = self
            .digest
            .progress
            .lock()
            .map_err(|_| io::Error::other("FLAC identity unavailable"))?;
        progress.hash.update(&bytes[..n]);
        progress.bytes += n as u64;
        Ok(n)
    }
}

impl StreamDigest {
    pub(super) fn reader(&self, file: File) -> impl Read + Send + Sync {
        DigestReader {
            file,
            digest: self.clone(),
        }
    }

    pub(super) fn finish(self, byte_length: u64) -> Option<OriginalFlac> {
        let progress = self.progress.lock().ok()?;
        (progress.bytes == byte_length).then(|| OriginalFlac {
            byte_length,
            sha256: super::super::artifact_io::format_digest(&progress.hash.clone().finalize()),
        })
    }
}
