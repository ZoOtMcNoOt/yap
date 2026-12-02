use super::{server::STREAM_BUFFER_BYTES, source::FileRangeReader};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read},
};

pub(super) struct VerifiedWav {
    pub(super) duration_samples: Option<u64>,
    digest: String,
    blocks: Vec<[u8; 32]>,
}

impl VerifiedWav {
    pub(super) fn matches(&self, expected: &str) -> bool {
        self.digest == expected
    }

    pub(super) fn inspect(
        file: &File,
        length: u64,
        expected: &str,
        current: impl Fn() -> bool,
    ) -> io::Result<Option<Self>> {
        let mut reader = FileRangeReader::new(file, 0);
        let mut whole = Sha256::new();
        let mut blocks = Vec::new();
        let mut buffer = vec![0; STREAM_BUFFER_BYTES];
        let mut remaining = length;
        let mut duration_samples = None;
        while remaining > 0 {
            if !current() {
                return Ok(None);
            }
            let n = remaining.min(STREAM_BUFFER_BYTES as u64) as usize;
            let bytes = &mut buffer[..n];
            reader.read_exact(bytes)?;
            if remaining == length {
                duration_samples = super::wav_timeline::duration_samples(bytes, length);
            }
            whole.update(&*bytes);
            blocks.push(Sha256::digest(&*bytes).into());
            remaining -= n as u64;
        }
        let digest: String = whole
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Ok((digest == expected).then_some(Self {
            digest,
            blocks,
            duration_samples,
        }))
    }

    pub(super) fn reader<'a>(
        &'a self,
        file: &'a File,
        length: u64,
        position: u64,
    ) -> VerifiedRangeReader<'a> {
        VerifiedRangeReader {
            proof: self,
            file,
            length,
            position,
            buffer: vec![0; STREAM_BUFFER_BYTES],
        }
    }
}

pub(super) struct VerifiedRangeReader<'a> {
    proof: &'a VerifiedWav,
    file: &'a File,
    length: u64,
    position: u64,
    buffer: Vec<u8>,
}

impl Read for VerifiedRangeReader<'_> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.position >= self.length || out.is_empty() {
            return Ok(0);
        }
        let index = (self.position / STREAM_BUFFER_BYTES as u64) as usize;
        let block_start = index as u64 * STREAM_BUFFER_BYTES as u64;
        let n = (self.length - block_start).min(STREAM_BUFFER_BYTES as u64) as usize;
        let bytes = &mut self.buffer[..n];
        FileRangeReader::new(self.file, block_start).read_exact(bytes)?;
        let actual: [u8; 32] = Sha256::digest(&*bytes).into();
        if self.proof.blocks.get(index) != Some(&actual) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "The verified recording changed.",
            ));
        }
        let offset = (self.position - block_start) as usize;
        let copied = out.len().min(n - offset);
        out[..copied].copy_from_slice(&bytes[offset..offset + copied]);
        self.position += copied as u64;
        Ok(copied)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Seek, SeekFrom, Write};

    #[test]
    fn in_place_change_in_an_aligned_block_cannot_escape_through_a_short_range() {
        let dir = crate::media_protocol::tests::TestDirectory::new("changed-verified-block");
        let mut file = std::fs::File::options()
            .read(true)
            .write(true)
            .create_new(true)
            .open(dir.join("source.wav"))
            .unwrap();
        let original = vec![4; STREAM_BUFFER_BYTES + 23];
        file.write_all(&original).unwrap();
        let length = original.len() as u64;
        let digest = crate::server_connector::hex_sha256(&original);
        let proof = VerifiedWav::inspect(&file, length, &digest, || true)
            .unwrap()
            .unwrap();
        let mut reader = proof.reader(&file, length, STREAM_BUFFER_BYTES as u64 - 4);
        let mut target = [0; 8];
        assert_eq!(reader.read(&mut target).unwrap(), 4);
        let mut other_handle = file.try_clone().unwrap();
        other_handle.seek(SeekFrom::End(-1)).unwrap();
        other_handle.write_all(&[5]).unwrap();
        assert_eq!(
            reader.read(&mut target[4..]).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(target, [4, 4, 4, 4, 0, 0, 0, 0]);
    }
}
