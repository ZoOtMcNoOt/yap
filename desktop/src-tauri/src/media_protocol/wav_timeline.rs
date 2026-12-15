//! The WAV layouts whose browser timeline is one uninterrupted PCM track.
pub(crate) const MAX_HEADER_BYTES: u64 = 32 * 1024;

const MONO_PCM16_16KHZ: &[u8] = b"\x01\0\x01\0\x80\x3e\0\0\x00\x7d\0\0\x02\0\x10\0";
const _: () = assert!(MAX_HEADER_BYTES as usize <= super::server::STREAM_BUFFER_BYTES);

/// Inspect exactly the bytes in the first integrity block. Data must extend to EOF.
pub(super) fn duration_samples(first: &[u8], length: u64) -> Option<u64> {
    let header = &first[..first.len().min(MAX_HEADER_BYTES as usize)];
    if header.get(..4)? != b"RIFF"
        || u64::from(le_size(header.get(4..8)?)?) + 8 != length
        || header.get(8..12)? != b"WAVE"
    {
        return None;
    }
    let (kind, format, rest) = chunk(header.get(12..)?)?;
    if kind != b"fmt " || format != MONO_PCM16_16KHZ {
        return None;
    }
    let rest = if rest.starts_with(b"LIST") {
        let (_, list, next) = chunk(rest)?;
        if !is_text_info(list) {
            return None;
        }
        next
    } else {
        rest
    };
    if rest.get(..4)? != b"data" {
        return None;
    }
    let size = u64::from(le_size(rest.get(4..8)?)?);
    let offset = (header.len() - rest.len() + 8) as u64;
    (size > 0 && size % 2 == 0 && offset + size == length).then_some(size / 2)
}

fn le_size(bytes: &[u8]) -> Option<u32> {
    Some(u32::from_le_bytes(bytes.try_into().ok()?))
}

fn chunk(bytes: &[u8]) -> Option<(&[u8], &[u8], &[u8])> {
    let kind = bytes.get(..4)?;
    let length = le_size(bytes.get(4..8)?)? as usize;
    let (data, rest) = bytes.get(8..)?.split_at_checked(length)?;
    let rest = if length % 2 == 1 {
        rest.strip_prefix(&[0])?
    } else {
        rest
    };
    Some((kind, data, rest))
}

fn is_text_info(list: &[u8]) -> bool {
    let Some(mut fields) = list.strip_prefix(b"INFO") else {
        return false;
    };
    for _ in 0..32 {
        let Some((kind, value, rest)) = chunk(fields) else {
            return false;
        };
        if !matches!(
            kind,
            b"INAM" | b"ICMT" | b"ISFT" | b"IART" | b"IPRD" | b"ICRD" | b"ICOP" | b"IGNR" | b"ITRK"
        ) {
            return false;
        }
        let text = value
            .strip_suffix(&[0])
            .and_then(|value| std::str::from_utf8(value).ok());
        if !text.is_some_and(|text| {
            text.chars()
                .all(|c| !c.is_control() || matches!(c, '\t' | '\r' | '\n'))
        }) {
            return false;
        }
        if rest.is_empty() {
            return true;
        }
        fields = rest;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn riff_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let size = (data.len() as u32).to_le_bytes();
        let mut bytes = [kind.as_slice(), &size, data].concat();
        if data.len() % 2 == 1 {
            bytes.push(0);
        }
        bytes
    }

    fn wav(chunks: &[&[u8]]) -> Vec<u8> {
        let body = [b"WAVE".as_slice(), &chunks.concat()].concat();
        riff_chunk(b"RIFF", &body)
    }

    #[test]
    fn exact_original_with_a_playlist_cannot_receive_a_playback_grant() {
        use crate::media_protocol::{ChosenWavError, MediaOwner, SpeakerPlaybackBinding};
        let dir = crate::media_protocol::tests::TestDirectory::new("playlist-source");
        let path = dir.join("meeting.wav");
        let bytes = wav(&[
            &riff_chunk(b"fmt ", MONO_PCM16_16KHZ),
            &riff_chunk(b"plst", &[0; 16]),
            &riff_chunk(b"data", &[0; 32]),
        ]);
        std::fs::write(&path, &bytes).unwrap();
        let digest = crate::server_connector::hex_sha256(&bytes);
        let owner = MediaOwner::new();
        let binding = SpeakerPlaybackBinding {
            session_id: "s-meeting".into(),
            output_path: "transcript.txt".into(),
            result_sha256: "a".repeat(64),
        };
        assert_eq!(
            owner.admit_chosen_wav(&path, binding, bytes.len() as u64, 16, &digest, || Ok(())),
            Err(ChosenWavError::Unavailable)
        );
        assert_eq!(owner.active_admission_count_for_test(), 0);
    }

    #[test]
    fn only_bounded_informational_metadata_can_precede_the_entire_pcm_timeline() {
        let format = riff_chunk(b"fmt ", MONO_PCM16_16KHZ);
        let data = riff_chunk(b"data", &[1; 32]);
        let title = riff_chunk(b"INAM", b"A title\0");
        let encoder = riff_chunk(b"ISFT", b"Lavf61.7.103\0");
        let list = |fields: &[u8]| riff_chunk(b"LIST", &[b"INFO".as_slice(), fields].concat());
        let info = list(&[title.as_slice(), &encoder].concat());
        let samples = |file: Vec<u8>| duration_samples(&file, file.len() as u64);
        assert_eq!(samples(wav(&[&format, &info, &data])), Some(16));
        for chunks in [
            vec![&format, &data, &info],
            vec![&format, &data, &data],
            vec![&format, &info, &info, &data],
            vec![&format, &riff_chunk(b"plst", &[0; 16]), &data],
            vec![&format, &riff_chunk(b"LIST", b"wavl"), &data],
            vec![&format, &list(&riff_chunk(b"ICMT", b"unclosed")), &data],
            vec![
                &format,
                &list(&riff_chunk(b"ICMT", b"embedded\0NUL\0")),
                &data,
            ],
            vec![&format, &list(&riff_chunk(b"cue ", b"mark\0")), &data],
            vec![
                &format,
                &list(&[b"ISFT".as_slice(), &u32::MAX.to_le_bytes()].concat()),
                &data,
            ],
            vec![&format, &list(&encoder.repeat(33)), &data],
            vec![
                &format,
                &list(&riff_chunk(b"ICMT", &vec![b'x'; MAX_HEADER_BYTES as usize])),
                &data,
            ],
            vec![
                &riff_chunk(b"fmt ", &[MONO_PCM16_16KHZ, &[0, 0]].concat()),
                &info,
                &data,
            ],
        ] {
            assert_eq!(
                samples(wav(&chunks
                    .into_iter()
                    .map(Vec::as_slice)
                    .collect::<Vec<_>>())),
                None
            );
        }
        let mut bad_padding = encoder;
        *bad_padding.last_mut().unwrap() = 9;
        assert_eq!(samples(wav(&[&format, &list(&bad_padding), &data])), None);
        let mut truncated = wav(&[&format, &info, &data]);
        truncated.pop();
        assert_eq!(samples(truncated), None);
    }
}
