# Speaker-turn playback from a FLAC import

Yap can import FLAC today. Seeking from a saved speaker turn currently requires a verified mono 16 kHz PCM16 WAV. **Single-stream native FLAC with one 16 kHz, 16-bit mono track** is a candidate for the same action. With uninterrupted audio beginning at frame zero, a turn at 4,000 ms starts at source frame 64,000. The import still needs to prove which original file supplied those frames. [Current eligibility](../../../desktop/src-tauri/src/jobs/commands/catalog.rs) · [Turn activation](../../../desktop/src/components/playback/use-speaker-turn-seek.ts)

## What the installed app observed

The Debian package built from `49d38653` (SHA-256 `08c59d7b75e80aec4248386596850bac8d566f9a7746086b9d8b9bdc3d49384c`) opened each synthetic file through the GTK picker in a fresh profile. A local batch API and deterministic processor collected the uploaded audio. Separate browser checks used Chromium 151.0.7922.173 and WebKitGTK 2.54.3. [Import worker](../../../desktop/src-tauri/src/jobs/drain/preparation.rs) · [Native decoder](../../../desktop/src-tauri/src/jobs/remote/decode.rs)

| File | Installed import | Browser measurements |
|---|---|---|
| A, ordinary FLAC, 10,362 bytes | Completed one job. All 118,961 marker and silence frames arrived in order, followed by 15 upload-padding samples. | Both engines decoded 118,961 frames, placed the marker at frame 64,000 and accepted a paused seek to 4 s. |
| B, same name and length, one title byte changed | Completed one job with the same canonical WAV hash and PCM as A. The original file hashes differed. | Same frame count and 4 s marker as A. |
| C, two copies of A concatenated | Failed with `SOURCE_FILE_REJECTED` before the batch service created a job. | Both HTML players reported about 7.435063 s, yet both offline audio decoders returned 237,922 frames. |

The manifest's source digest for A and B identifies the 237,966-byte canonical WAV. The decoded-source record stores codec, rate, channel count and frame count. Neither record distinguishes the two original files. Existing decoded imports therefore cannot prove an exact-file match when the reader reopens. Case C also shows why inspecting the duration alone cannot establish a single uninterrupted timeline. [Manifest preparation](../../../desktop/src-tauri/src/jobs/remote/preparation.rs) · [Decoded-source evidence](../../../desktop/src-tauri/src/server_connector/batch/preprocessing.rs)

## Acceptance for a future increment

- Bind the original length and SHA-256 to the published recording using the same frozen bytes passed to the decoder. Reopening a renamed exact original should work. A changed tag or audio frame should fail the match, leave the saved text readable and allow another selection.
- Reuse the existing decoder and verified WAV range reader. Check the decoded, unpadded PCM against the bound recording. Verify keyboard seek to 4 s and reject starts in upload-only padding. Exercise cancellation, source replacement and result revision changes. [Range verification](../../../desktop/src-tauri/src/media_protocol/verified.rs) · [Existing reader journeys](../../../desktop/tests/e2e/timed-speaker-export.spec.ts)
- Re-decoding costs CPU time and temporary disk proportional to the recording. Bound both, keep the decoded handle private and reclaim it on cancellation or release. Installed Windows and macOS playback and latency on long recordings remain open qualification work. This experiment measured two Linux playback engines and ran no inference.

## Recreate the three inputs

Run in an empty directory with Python 3 and FFmpeg 7.1.5. Smaller marker amplitudes let the sample comparison distinguish a shifted frame from amplitude rounding.

```sh
python3 - <<'PY'
import struct, wave

frames = [0] * 118961
for index, value in {0: 8192, 1: -4096, 80: 6000, 32000: 7000,
                     63999: -6000, 64000: 11000, 64001: -9000, 118960: 5999}.items():
    frames[index] = value
with wave.open("markers.wav", "wb") as out:
    out.setparams((1, 2, 16000, 0, "NONE", ""))
    out.writeframes(struct.pack(f"<{len(frames)}h", *frames))
PY
mkdir A B C
for tag in A B; do
  ffmpeg -v error -i markers.wav -map 0:a -c:a flac -compression_level 5 \
    -metadata title="Mapping-$tag" "$tag/markers.flac"
done
cat A/markers.flac A/markers.flac > C/markers.flac
sha256sum markers.wav A/markers.flac B/markers.flac C/markers.flac
```

The measured SHA-256 prefixes in command order are `35d499bc147f`, `88db4dac9733`, `19d07e6c56eb` and `dfaaea148f7b`.
