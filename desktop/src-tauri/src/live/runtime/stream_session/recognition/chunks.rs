//! Assemble fixed-size decoder input, retaining only the unconsumed tail.

pub(super) struct DecodeBuffer {
    size: usize,
    pending: Vec<f32>,
}

impl DecodeBuffer {
    pub(super) fn new(size: usize) -> Self {
        assert!(size > 0, "a decode chunk must contain samples");
        Self {
            size,
            pending: Vec::with_capacity(size),
        }
    }

    /// After each push, the decoder has received the longest whole-chunk
    /// prefix. The remaining suffix is shorter than one chunk.
    pub(super) fn push(&mut self, mut samples: &[f32], mut decode: impl FnMut(&[f32])) {
        if !self.pending.is_empty() {
            let needed = self.size - self.pending.len();
            let (prefix, rest) = samples.split_at(needed.min(samples.len()));
            self.pending.extend_from_slice(prefix);
            if self.pending.len() < self.size {
                return;
            }
            decode(&self.pending);
            self.pending.clear();
            samples = rest;
        }

        // A routed language window can contain several complete chunks.
        // Borrow those directly before saving the next partial chunk.
        let chunks = samples.chunks_exact(self.size);
        let tail = chunks.remainder();
        for chunk in chunks {
            decode(chunk);
        }
        self.pending.extend_from_slice(tail);
    }

    /// A language boundary or stop ends the current chunk, even when short.
    pub(super) fn flush(&mut self, decode: impl FnOnce(&[f32])) {
        if !self.pending.is_empty() {
            decode(&self.pending);
            self.pending.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_partition_preserves_sample_order_and_emits_only_complete_chunks_until_flush() {
        let input: Vec<_> = (1..=12).map(|n| n as f32).collect();
        for size in 1..=8 {
            for len in 0..=input.len() {
                // Each bit chooses a cut between two consecutive samples.
                for cuts in 0..1usize << len.saturating_sub(1) {
                    let mut buffer = DecodeBuffer::new(size);
                    let mut output = Vec::new();
                    let mut start = 0;
                    for end in 1..=len {
                        if end != len && cuts & (1 << (end - 1)) == 0 {
                            continue;
                        }
                        buffer.push(&input[start..end], |chunk| {
                            assert_eq!(chunk.len(), size);
                            output.extend_from_slice(chunk);
                        });
                        let decoded = end - end % size;
                        assert_eq!(output, input[..decoded]);
                        assert_eq!(buffer.pending, input[decoded..end]);
                        start = end;
                    }
                    buffer.flush(|tail| {
                        assert_eq!(tail.len(), len % size);
                        output.extend_from_slice(tail);
                    });
                    assert_eq!(output, input[..len]);
                    buffer.flush(|_| panic!("a second flush repeated audio"));
                }
            }
        }
    }

    #[test]
    fn capture_frames_and_large_windows_use_one_chunk_of_storage() {
        let size = crate::live::stream::chunk_samples();
        let input: Vec<_> = (0..3 * size + 1).map(|n| n as f32).collect();
        for window in [1, 159, 160, 161, size - 1, size, size + 1, 2 * size + 3] {
            let mut buffer = DecodeBuffer::new(size);
            let capacity = buffer.pending.capacity();
            let mut emitted = 0;
            for samples in input.chunks(window) {
                buffer.push(samples, |chunk| {
                    assert_eq!(chunk, &input[emitted..emitted + size]);
                    emitted += size;
                });
                buffer.push(&[], |_| panic!("empty input emitted samples"));
                assert_eq!(buffer.pending.capacity(), capacity);
            }
            assert_eq!(emitted, 3 * size);
            buffer.flush(|tail| {
                assert_eq!(tail, &input[emitted..]);
                emitted += tail.len();
            });
            assert_eq!(emitted, input.len());
        }
    }

    #[test]
    fn a_language_boundary_flushes_the_tail_before_the_next_full_chunk() {
        let size = crate::live::stream::chunk_samples();
        let mut buffer = DecodeBuffer::new(size);
        let short = vec![1.0; size - 1];
        buffer.push(&short, |_| panic!("decoded a partial chunk during capture"));
        let mut flushed = false;
        buffer.flush(|tail| {
            assert_eq!(tail, short);
            flushed = true;
        });
        assert!(flushed);
        let next = vec![2.0; size];
        let mut decoded = 0;
        buffer.push(&next, |chunk| {
            assert_eq!(chunk.as_ptr(), next.as_ptr());
            decoded += chunk.len();
        });
        assert_eq!(decoded, size);
        buffer.flush(|_| panic!("full chunk was not drained"));
    }
}
