//! Shared canonical PCM writer for decoded imports.
use super::*;

pub(super) struct CanonicalAudio<'a> {
    writer: hound::WavWriter<std::io::BufWriter<&'a mut std::fs::File>>,
    resampler: LinearResampler,
    rate: u32,
    channels: usize,
    pub(super) frames: u64,
    output_samples: u64,
    encode: fn(f32) -> i16,
}

impl<'a> CanonicalAudio<'a> {
    pub(super) fn new(
        destination: &'a mut std::fs::File,
        rate: u32,
        channels: usize,
        encode: fn(f32) -> i16,
    ) -> Result<Self, String> {
        let writer = hound::WavWriter::new(
            std::io::BufWriter::new(destination),
            hound::WavSpec {
                channels: 1,
                sample_rate: CANONICAL_SAMPLE_RATE_HZ,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .map_err(|e| format!("failed to create decoded audio: {e}"))?;
        Ok(Self {
            writer,
            resampler: LinearResampler::new(rate, CANONICAL_SAMPLE_RATE_HZ),
            rate,
            channels,
            frames: 0,
            output_samples: 0,
            encode,
        })
    }

    pub(super) fn push(
        &mut self,
        samples: &[f32],
        active: &mut impl FnMut() -> Result<(), String>,
    ) -> Result<(), String> {
        self.frames = self
            .frames
            .checked_add((samples.len() / self.channels) as u64)
            .ok_or("imported audio frame count is out of range")?;
        validate_source_duration(self.frames, self.rate)?;
        let mono = downmix_to_mono(samples, self.channels);
        for chunk in mono.chunks((self.rate as usize).min(MAX_INPUT_CHUNK_FRAMES)) {
            active()?;
            write_resampled_audio(
                &mut self.writer,
                &self.resampler.push(chunk),
                &mut self.output_samples,
                self.encode,
            )?;
        }
        Ok(())
    }

    pub(super) fn finish(mut self, source_codec: String) -> Result<DecodedSource, String> {
        if self.output_samples == 0 {
            return Err("imported audio decoded to no audio".into());
        }
        write_resampled_audio(
            &mut self.writer,
            &self.resampler.finish(),
            &mut self.output_samples,
            self.encode,
        )?;
        self.writer
            .finalize()
            .map_err(|e| format!("failed to finalize decoded audio: {e}"))?;
        Ok(DecodedSource {
            original_flac: None,
            source_codec,
            source_sample_rate_hz: self.rate,
            source_channels: self.channels as u16,
            source_frame_count: self.frames,
            output_sample_count: self.output_samples,
        })
    }
}
