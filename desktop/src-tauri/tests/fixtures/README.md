# Native audio fixtures

The tone recordings are synthetic test data, not speech or model-accuracy evidence.

`tone-44k-stereo.flac` was created for Yap by Grant McNatt with FFmpeg 7.1.5. It contains one second of stereo PCM16 at 44.1 kHz: 440 Hz on the left and 12 kHz on the right. Tests verify duration, downmix, anti-aliasing and the FLAC integrity metadata. SHA-256: `6bf1c246ef250a3aa53f7481d953673c67eaef6537f34f8abb8ca4723ba36f6a`.

```bash
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=44100:duration=1' \
  -f lavfi -i 'sine=frequency=12000:sample_rate=44100:duration=1' \
  -filter_complex '[0:a][1:a]amerge=inputs=2' -c:a flac -sample_fmt s16 \
  -map_metadata -1 -fflags +bitexact -flags:a +bitexact tone-44k-stereo.flac
```

`tone-44k-gapless.mp3` contains the same one-second stereo tones, encoded with a Xing/LAME duration/delay/padding header by Grant McNatt using FFmpeg 7.1.5. SHA-256: `10bd303b40bcc3b84c7dff971a5538ca933bc848ddbf6a30967cd4f819d36116`. Use the FLAC generation command above with `-c:a libmp3lame -b:a 128k -write_xing 1` in place of `-c:a flac -sample_fmt s16`, and this MP3 output name. Tests independently expect 44,100 source-content frames, verify cleanup after declared-duration truncation and strip metadata to exercise genuinely undeclared raw streams.

The existing `tone-44k-stereo.mp3` fixture and its measured tone/hash evidence remain described in [decoder tests](../../src/jobs/remote/decode/tests.rs). FFmpeg is a fixture-generation tool; it is not a shipped dependency or a runtime conversion service.

`silence-1hz.flac` was created for Yap by Grant McNatt with FFmpeg 7.1.5. It contains 64 mono zero-valued source frames at 1 Hz, with declared length and PCM checksum. It exercises valid extreme-rate duration, bounded resampling/cancellation, and mutated declared-duration rejection without a large fixture. SHA-256: `4052212b45474d127e3e5bdd4fea94e87a74393c212c1785403fa2bafd093116`.

```bash
ffmpeg -f lavfi -i 'aevalsrc=0:s=1:d=64' -c:a flac \
  -map_metadata -1 -fflags +bitexact -flags:a +bitexact silence-1hz.flac
```

`tone-44k-stereo.ogg` was created for Yap by Grant McNatt with FFmpeg 7.1.5. It contains the same one-second stereo 440 Hz/12 kHz tones encoded as Ogg Vorbis with final granule-position duration. SHA-256: `28bd80d98f45fff2ff132d0da458724a4cddd182dc061a4769f8cca5fba95f0c`. Use the FLAC generation command with `-c:a libvorbis -q:a 4` instead of `-c:a flac -sample_fmt s16`, and this Ogg output name. The single-page duration regression verifies encoder padding against the declared one-second content.

`tone-44k-pages.ogg` uses the same stereo source and command with `-page_duration 250000`. Its four audio pages exercise final granule-position trimming, damaged middle-page refusal and missing endings. SHA-256: `2315a4224a357f3c3bf7b7023b55200bcf8edf99d90ff17007ea5989afa88538`.

`tone-opus.ogg` contains 48,000 audible mono frames after a 312-frame pre-skip. It was created by Grant McNatt with FFmpeg 7.1.5 using `-f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=1' -c:a libopus -b:a 64k -map_metadata -1 -fflags +bitexact -flags:a +bitexact`. SHA-256: `7c169cd9db66242fb1821be28b5282b5934105abcd30b8f01fd39b98303c5d01`.

`tone-short-packets.opus` contains 440 and 880 Hz stereo tones. At 48 kHz its final granule is 96,744 and its pre-skip is 360, leaving 96,384 audible frames. The header gain is +6 dB. FFmpeg independently decodes that duration. SHA-256 `742ba41d107febe04b5868bb6ba9ffe2898847734d56efdca7184c386233c2e5`.

```bash
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=2.013' \
  -f lavfi -i 'sine=frequency=880:sample_rate=48000:duration=2.013' \
  -filter_complex '[0:a][1:a]amerge=inputs=2' -c:a libopus -b:a 64k -vbr off \
  -frame_duration 2.5 -bsf:a opus_metadata=gain=1536 -page_duration 120000 \
  -fflags +bitexact -flags:a +bitexact -map_metadata -1 tone-short-packets.opus
```

After encoding, set the little-endian 16-bit pre-skip at OpusHead offset 10 to 360. Recompute the first page's Ogg CRC with the checksum field zeroed. This fixture skips three whole 120-frame packets.

`silence-surround.opus` contains 100 ms of 5.1 silence. FFmpeg encoded `anullsrc=channel_layout=5.1:sample_rate=48000` with `-t 0.1 -c:a libopus -mapping_family 1 -map_metadata -1 -fflags +bitexact -flags:a +bitexact`. Tests require refusal of this channel mapping. SHA-256 `9e4b37b8666fd6578c5b1796764128ec13a47b9f33ce20c4c3eb315b150557b9`.

`tone-two-tracks.ogg` is deliberately ambiguous input: separate one-second mono tracks at 440 Hz and 880 Hz, created by Grant McNatt with FFmpeg 7.1.5. Use two `sine` inputs at 44.1 kHz with `-map 0:a -map 1:a -c:a libvorbis -q:a 4 -map_metadata -1 -fflags +bitexact -flags:a +bitexact`. SHA-256: `2548249114652993c2af388720e7dc42bec9160d62806ce504ee4451ec77fb96`. It and concatenated complete fixtures verify refusal of multiple/chained streams without silently omitting audio.

## AAC in M4A/MP4

Grant McNatt created these synthetic fixtures with FFmpeg 7.1.5. They verify container timing, actual decoding and refusal; they contain no speech. FFmpeg remains a fixture-generation tool, not a shipped dependency.

| Fixture | Content and expected source frames | SHA-256 |
| --- | --- | --- |
| `tone-44k-stereo.m4a` | AAC-LC, 44.1 kHz, stereo 440 Hz/12 kHz; 44,100 presentation frames after the declared 1,024-frame priming edit | `009baf20f4bf0be9d8846e959c8583aa25fb3442923bee4479cd4e9cac1240e5` |
| `tone-video.mp4` | The same AAC track plus a 16×16 black MPEG-4 video track; 44,100 audio frames | `58265dea7633beb1e13e5f6df71b14214b0967d29e29b1e748573f90c301f100` |
| `tone-tail-moov.m4a` | The same audio with metadata after media; 44,100 frames | `49bb5689cb77598256922732c98256479ebc87194df20fcae71e2934fafffac6` |
| `tone-997ms.m4a` | Mono 440 Hz AAC-LC; 43,968 available presentation frames; edit duration 997 ticks and track duration 998 ticks at 1,000 Hz | `141ed80ca97a434d04a594e0c31976e2196755aded6d331a228e0577e5e88acf` |
| `tone-no-edit.m4a` | The stereo source without an edit list; all 45,124 declared media frames retained, including priming | `98d071bd694b06edaec9378518d20798af093efb3b26ede2f26aa57f7e7f9ef0` |
| `tone-two-tracks.m4a` | Separate mono 440 Hz/880 Hz AAC tracks; refused as ambiguous | `5514dd9ae029861e61572a7863b623176c56a43feec2cae1caf2715241fc3390` |
| `tone-alac.m4a` | Mono 440 Hz ALAC; refused as an unsupported codec | `48fe21954bf519f351cc54d68b68367b5edb0ef95be382172eed7e56ce612d5e` |
| `tone-fragmented.mp4` | Mono 440 Hz AAC in a fragmented container; refused | `1b71b4ed5a068ad6ca64acc934a922fc4b50f7aeb984fda96b157365d6ec88c5` |

Generate the stereo source:

```bash
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=44100:duration=1' \
  -f lavfi -i 'sine=frequency=12000:sample_rate=44100:duration=1' \
  -filter_complex '[0:a][1:a]amerge=inputs=2[a]' -map '[a]' \
  -c:a aac -b:a 192k -map_metadata -1 -fflags +bitexact -flags:a +bitexact \
  -movflags +faststart tone-44k-stereo.m4a
ffmpeg -f lavfi -i 'color=c=black:s=16x16:r=10:d=1' -i tone-44k-stereo.m4a \
  -map 0:v -map 1:a -c:v mpeg4 -c:a copy -map_metadata -1 \
  -fflags +bitexact -flags:v +bitexact -movflags +faststart tone-video.mp4
ffmpeg -i tone-44k-stereo.m4a -map 0:a -c:a copy -map_metadata -1 \
  -fflags +bitexact -flags:a +bitexact tone-tail-moov.m4a
ffmpeg -i tone-44k-stereo.m4a -map 0:a -c:a copy -map_metadata -1 \
  -fflags +bitexact -flags:a +bitexact -use_editlist 0 tone-no-edit.m4a
```

For the fractional fixture, use a mono 440 Hz input with `duration=0.997`, `-c:a aac -b:a 96k` and the same metadata, bitexact and faststart options. For two tracks, use separate 440 Hz and 880 Hz mono inputs at 44.1 kHz for one second, `-map 0:a -map 1:a -c:a aac -b:a 96k` with those options. For ALAC, use a one-second mono 440 Hz input and `-c:a alac`. For fragmentation, use that mono input with `-c:a aac -b:a 96k`, replacing faststart with `-movflags +frag_keyframe+empty_moov`.

Tests also mutate these actual containers' edit lists, packet durations and track duration, truncate media, and rename a non-MP4 source. Every refusal must preserve the original and an unrelated neighboring file while removing only its own temporary decoded output.

## Ogg FLAC complete endings

Grant McNatt created `tone-48k-flac-pages.ogg` and
`tone-48k-mono-flac.ogg` with FFmpeg 7.1.5. They contain synthetic 440-Hz tones
at 48 kHz with FLAC audio in Ogg: respectively two seconds of stereo (96,000
source frames) and one second of mono (48,000 frames). Multiple audio pages
exercise complete end-of-stream granule positions, damaged middle-page refusal,
missing endings and cancellation. No speech or model qualification is implied.
FFmpeg is a fixture-generation tool, not a shipped conversion dependency.

```bash
ffmpeg -f lavfi -i 'sine=frequency=440:sample_rate=48000:duration=2' \
  -ac 2 -c:a flac -map_metadata -1 -fflags +bitexact -flags:a +bitexact \
  -f ogg -page_duration 200000 tone-48k-flac-pages.ogg
# For the mono fixture use duration=1, -ac 1 and tone-48k-mono-flac.ogg.
```

Stereo SHA-256: `3c78cf9b5ff77032297fcd424939fba31b4838c39a0f3badbfea9214060eae46`.
Mono SHA-256: `c4cb3b1ea6c8614d15de53591a315fc76d8f443c36a66b3d7202e1f88b714ac0`.

The installed-profile check uses a synthetic mono Vorbis recording with its
accepted transcript revisions. Reproduce its source with FFmpeg 7.1.5.

```sh
ffmpeg -f lavfi -i 'sine=frequency=523:sample_rate=16000:duration=2' \
  -af atrim=end_sample=16256 -c:a libvorbis -q:a 4 -cluster_time_limit 250 \
  -fflags +bitexact -flags:a +bitexact -map_metadata -1 tone-mono-vorbis.webm
```

The multi-track import regressions derive from the synthetic 440 Hz and 880 Hz tracks in
`tone-two-tracks.m4a`. These commands retain both tracks and use a second codec the desktop
cannot decode, so admitting only the first track would lose audio.

```bash
ffmpeg -i tone-two-tracks.m4a -map 0:a:0 -map 0:a:1 -c:a:0 copy -c:a:1 truehd -strict -2 -ar:a:1 48000 -ac:a:1 2 -map_metadata -1 -fflags +bitexact -f mp4 mixed-audio.mp4
ffmpeg -i tone-two-tracks.m4a -map 0:a:0 -map 0:a:1 -c:a:0 libvorbis -c:a:1 libspeex -ar:a:1 16000 -fflags +bitexact mixed-ogg.ogg
ffmpeg -i mixed-audio.mp4 -map 0:a:1 -ac 1 -ar 16000 -c:a pcm_s16le -map_metadata -1 -fflags +bitexact -flags:a +bitexact chosen-second-track.wav
```

## Finalized WebM Opus

These FFmpeg 7.1.5 remuxes copy the packets from the Ogg Opus fixtures above.
They carry the same encoder delay, gain and audible samples in a different container.
The mono recording has one cluster. The stereo recording spans nine clusters
and its final BlockGroup declares 2 ms of discard padding.

```bash
ffmpeg -i tone-opus.ogg -c copy -fflags +bitexact -map_metadata -1 tone-opus.webm
ffmpeg -i tone-short-packets.opus -c copy -cluster_time_limit 250 -fflags +bitexact -map_metadata -1 tone-short-packets.webm
```

| File | Audible frames at 48 kHz | SHA-256 |
| --- | ---: | --- |
| `tone-opus.webm` | 48,000 | `a655a291733496fd3d734eb9bb48a2208576fc7c5ca0644e82554b98c6ded5b1` |
| `tone-short-packets.webm` | 96,384 | `9730cb0962973d27633dbd65e3438815d5609db48bef17760731451730e507bc` |

## Finalized WebM Vorbis

The two mono fixtures have identical Vorbis packets and a 16 kHz sample rate.
The first playable block starts at 16 ms in one and at zero in the other.
FFmpeg 7.1.5 with `-af aresample=async=1:first_pts=0 -f s16le` produces
identical audio after the first file's 256 silent samples. The stereo fixture
remuxes the 44.1 kHz Ogg Vorbis tones. Its last block declares 636 samples of
discard padding. With the first audible block at 3 ms, its presentation spans 44,104 source frames.

```bash
ffmpeg -f lavfi -i 'sine=frequency=523:sample_rate=16000:duration=2' \
  -af atrim=end_sample=16256 -c:a libvorbis -q:a 4 -cluster_time_limit 250 \
  -fflags +bitexact -flags:a +bitexact -map_metadata -1 tone-mono-vorbis.webm
ffmpeg -i tone-mono-vorbis.webm -c copy \
  -bsf:a 'setts=pts=if(eq(N\,0)\,PTS\,PTS-16):dts=if(eq(N\,0)\,DTS\,DTS-16)' \
  -cluster_time_limit 250 -fflags +bitexact -map_metadata -1 tone-vorbis-zero-origin.webm
ffmpeg -i tone-44k-stereo.ogg -c copy -cluster_time_limit 250 \
  -fflags +bitexact -map_metadata -1 tone-stereo-vorbis.webm
```

| File | Frames on presentation clock | SHA-256 |
| --- | ---: | --- |
| `tone-mono-vorbis.webm` | 16,512 | `ef01012dc2cdaa5cc8e5ffb332e8cffcbea256976441583954aaedbbf4b37b10` |
| `tone-vorbis-zero-origin.webm` | 16,256 | `0e10b84b89033fd504d2e22fb4f09b778b58cd9304bddc6a9f449447e8342cfb` |
| `tone-stereo-vorbis.webm` | 44,104 | `a80ee6fbf20abbdcdc53fbf09822f731fa7e943fa352f9c68c757069cb2afda8` |

The two-track refusal fixture `two-audio.webm` contains both synthetic tones from `tone-two-tracks.m4a`. Regenerate it with `ffmpeg -i tone-two-tracks.m4a -map 0:a:0 -map 0:a:1 -c:a libopus -fflags +bitexact two-audio.webm`. Its checked-in SHA-256 is `d58a77742c80c2d27be4d5c90a01fc876748ead35c7c2334e687476ab308591b`.

The two 16 kHz direct-encode fixtures use a 440 Hz synthetic tone lasting 1.222 seconds.
Generate each with FFmpeg 7.1.5 using the input rate and encoder in the table.

```sh
ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=$rate:duration=1.222" -c:a "$encoder" -flags:a +bitexact -fflags +bitexact -map_metadata -1 "$file"
```

| File | Input Hz | Encoder | Presentation frames before resampling |
| --- | ---: | --- | ---: |
| `direct-16k-opus.webm` | 16,000 | libopus | 58,656 at 48 kHz |
| `direct-16k-vorbis.webm` | 16,000 | libvorbis | 20,096 |

The short-window regression `direct-96k-transient.webm` uses the same Vorbis command with the filter `anoisesrc=seed=123:r=96000:duration=0.1`. FFprobe places the first audible block at 1 ms and FFmpeg decodes 9,600 frames, yielding 9,696 presentation frames at 96 kHz.

The 1,945-byte `speaker-markers.flac` is synthetic mono 16 kHz PCM16. It has 118,961 frames and the title “Yap markers A”. Starting with the marker WAV in the linked recipe, set samples 0, 1, 63,999, 64,000, 64,001 and 118,960 to 32,767, −32,767, 28,000, −28,000, 16,384 and −32,768 respectively. Encode with FFmpeg 7.1.5 using `-threads 1 -c:a flac -metadata title="Yap markers A" -metadata_header_padding 0`. Its samples exercise amplitude rounding and upload padding. Its SHA-256 is `950dffb88c69774909e0f07ac11578f2c25024d3866564ebd5c245db3b086acb`. [Speaker playback qualification](../../../../docs/evidence/speaker-playback/native-flac-source-mapping.md)
