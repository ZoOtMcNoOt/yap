# Speaker-turn playback from a FLAC import

A newly imported native FLAC can reconnect to a saved speaker transcript when the import verified a single uninterrupted mono 16 kHz PCM16 stream starting at frame zero. In the saved reader, **Choose original recording** accepts a renamed, byte-identical source. The existing player and keyboard timestamps then use the captured, unpadded audio. A turn at 4,000 ms starts at frame 64,000. Older decoded imports keep their readable timestamps and exports. [Capture evidence](../../../desktop/src-tauri/src/jobs/remote/decode/flac.rs) · [Reader admission](../../../desktop/src-tauri/src/jobs/commands/catalog.rs)

## What the installed app observed

The Debian package built from `49d38653` (SHA-256 `08c59d7b75e80aec4248386596850bac8d566f9a7746086b9d8b9bdc3d49384c`) opened each synthetic file through the GTK picker in a fresh profile. A local batch API and deterministic processor collected the uploaded audio. Separate browser checks used Chromium 151.0.7922.173 and WebKitGTK 2.54.3. [Import worker](../../../desktop/src-tauri/src/jobs/drain/preparation.rs) · [Native decoder](../../../desktop/src-tauri/src/jobs/remote/decode.rs)

| File | Installed import | Browser measurements |
|---|---|---|
| A, ordinary FLAC, 10,362 bytes | Completed one job. All 118,961 marker and silence frames arrived in order, followed by 15 upload-padding samples. | Both engines decoded 118,961 frames, placed the marker at frame 64,000 and accepted a paused seek to 4 s. |
| B, same name and length, one title byte changed | Completed one job with the same canonical WAV hash and PCM as A. The original file hashes differed. | Same frame count and 4 s marker as A. |
| C, two copies of A concatenated | Failed with `SOURCE_FILE_REJECTED` before the batch service created a job. | Both HTML players reported about 7.435063 s, yet both offline audio decoders returned 237,922 frames. |

The manifest's source digest for A and B identifies the 237,966-byte canonical WAV. The decoded-source record stores codec, rate, channel count and frame count. Neither record distinguishes the two original files. Existing decoded imports therefore cannot prove an exact-file match when the reader reopens. Case C also shows why inspecting the duration alone cannot establish a single uninterrupted timeline. [Manifest preparation](../../../desktop/src-tauri/src/jobs/remote/preparation.rs) · [Decoded-source evidence](../../../desktop/src-tauri/src/server_connector/batch/preprocessing.rs)

## How the reader verifies an original

The decoder hashes the same bytes it reads during import. New evidence requires the complete compressed file, a verified FLAC checksum, continuous packet positions and an exact declared frame count. The private preflight and capture manifests carry the original byte length and SHA-256. The published result already binds the capture manifest digest. WAV and ineligible imports omit the new field. An existing FLAC file’s name, stat information and decoded sample count cannot supply its missing original digest. [Native decoder](../../../desktop/src-tauri/src/jobs/remote/decode.rs) · [Manifest](../../../desktop/src-tauri/src/jobs/remote/preparation.rs)

The native file chooser verifies the original before allocating playback storage. The reader checks each saved PCM chunk, removes the declared final padding and builds an anonymous WAV. The whole WAV must match the canonical digest from the published capture. Each HTTP range is verified before delivery, and each timestamp rechecks the current source and published result. At full amplitude the native normalizer can round a PCM value by one count. For example, −28,000 became −27,999 at frame 64,000 in the installed test. Listening uses the exact normalized value from the recorded job. [PCM materialization](../../../desktop/src-tauri/src/jobs/remote/speaker_flac.rs) · [Verified ranges](../../../desktop/src-tauri/src/media_protocol/verified.rs)

A single FLAC playback lease can hold temporary audio, bounded by the existing four-hour limit of 460,800,000 PCM bytes plus a 44-byte header. Closing the reader releases it. Repeated timestamp activation uses the same transport. Missing chunks or an expired or pruned recording cannot create a lease. The feature follows the current job and spool retention policy. [Lease](../../../desktop/src-tauri/src/media_protocol/admission.rs) · [Retention](../../../desktop/src-tauri/src/jobs/ledger/retention.rs)

The reader keeps the selectable passage, speaker timestamp and single transport together. Mistral’s web transcript places time and playback controls beside each speaker and keeps the recording transport at the bottom. VEED’s web editor leaves its timeline visible behind an explicit source selector. Yap uses the system chooser and verifies the original before returning to the transcript. [Mistral transcript](https://mobbin.com/screens/93863599-531f-447f-abde-03af324bb7bd?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) · [VEED media selector](https://mobbin.com/screens/c6821147-ceff-4426-a906-a0f6622de817?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp)

## Installed reader and ten-minute recording

The Debian build from `ee78e309f5a0c64ce5c50a3c1970374afaf67855` (package SHA-256 `0dede612f10fad42f62b7745217711decb711ea1b1394aa690bba6cea0b126e9`) accepted a relocated original and rejected a same-length file with a changed tag. Keyboard selection of the second speaker sought to 4 seconds while paused. Seeking to the first speaker during playback kept the transport running. Restart required a fresh choice. Removing a recording’s private PCM left its speaker paragraphs readable. A pre-feature FLAC recording retained text, timestamps, copying and exports. [Reader journeys](../../../desktop/tests/e2e/timed-speaker-export.spec.ts) · [Lease checks](../../../desktop/src-tauri/src/media_protocol/tests/admission.rs)

A fresh import of a ten-minute, 13,072,284-byte FLAC produced 9,600,000 frames in 20 chunks. On the same shared Linux debug build, three reconnects took 2,432, 2,986 and 1,801 ms from activating the chooser’s confirmation to enabling the second speaker timestamp. Each opening held one 19,200,044-byte WAV and released it when the reader closed. The local fixture service still recorded one creation and one submission. This measured reconnect latency with retained audio on one Debian installation. [Original-file verification](../../../desktop/src-tauri/src/media_protocol.rs) · [PCM reconstruction](../../../desktop/src-tauri/src/jobs/remote/speaker_flac.rs)

## Sixteen-minute recording and final speaker turn

On the Debian 13.8 x86-64 development build from `7ace1719`, a 6,255,746-byte FLAC produced 15,360,000 mono 16 kHz frames in 32 unpadded chunks. The file contained synthetic triangle waves with a distinct final second. A local fixture processor published two authored speaker turns at 0 and 959 seconds. With that service stopped, selecting a copy with one changed comment byte left both passages readable and playback unavailable. Selecting the exact original admitted a 30,720,044-byte WAV with SHA-256 `4d97a2c238518b48557ad22e339c6a43caa46afbdcc0a448aa78a9da50932f34`. Its PCM matched an independent decode through the final 32,000 bytes. [Tested reconstruction source](https://github.com/ZoOtMcNoOt/yap/blob/7ace17190a0a06496f625fd42b164078234842ec/desktop/src-tauri/src/jobs/remote/speaker_flac.rs) · [Published result contract](../../../server/tests/jobs/test_service_meeting_result.py)

Pressing Return on **Seek to Speaker 2 at 15:59** moved the paused transport to 959 seconds. A separate cold reopen repeated the seek and keyboard **Play** advanced the position to 960 seconds. Closing each reader released its playback file. All 37 saved job files retained their digests. On the shared four-vCPU host, one import took 13.180 seconds from file selection through language confirmation and fixture completion, including 507 ms of native normalization. The two cold reconnects took 1.908 and 2.079 seconds from confirming the exact file to enabling the final timestamp. This Xvfb trial measured the installed WebKit transport and admitted WAV bytes. Physical audio output, speech recognition, speaker identification and HTTP range traffic were outside the measurement. [Reader journeys](../../../desktop/tests/e2e/timed-speaker-export.spec.ts) · [Lease checks](../../../desktop/src-tauri/src/media_protocol/tests/admission.rs)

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
