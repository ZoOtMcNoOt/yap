# Ten-minute recording import on installed Debian

Four imports through **Transcribe → Choose files → Confirm language** each created one job and delivered all 9,600,000 original PCM16 samples to the worker in 20 uploads. Three trials also verified **Home → Copy transcript** after a restart with the service stopped. In the pilot, the immediate clipboard read failed after the app saved the correct result. The subsequent trials waited for the system clipboard. [Earlier short-format installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46457175734/job/141983221683)

| Fresh profile | Language confirmation to saved job | Native peak RSS before confirmation | Native peak RSS at completion |
| --- | ---: | ---: | ---: |
| Pilot | 2.74 s | 215.8 MiB | 220.0 MiB |
| 1 | 2.65 s | 213.9 MiB | 218.1 MiB |
| 2 | 3.04 s | 215.8 MiB | 220.0 MiB |
| 3 | 3.14 s | 212.4 MiB | 216.8 MiB |

Time starts at the accessibility action on **Confirm language** and ends when a read-only poll of the native SQLite ledger first sees `complete` (50 ms polling interval). It includes local preparation, loopback upload, deterministic service response and saving. The native process’s Linux `VmHWM` increased by 4.2–4.4 MiB from its pre-confirmation high-water mark. WebKit subprocesses and the server have separate address spaces and are excluded. Across all four completed imports the median was 2.89 s. Within the three trials that also verified the post-restart clipboard it was 3.04 s. These measurements used a warmed environment.

## Reproduction

1. Use a disposable Debian 13 amd64 desktop profile. The tested 0.1.0 development package came from PR #335 revision `40e9107fbeb482c3768e59e0ea31c194beb79446`, package SHA-256 `608ad31ca9589733219754c5bf48ab3a415a4915ecd62bda714ba8073c034a4c`. The install used WebKitGTK 2.54.3, Xvfb and GTK accessibility. Start the real batch API and recording-job service from the [installer qualification harness](https://github.com/ZoOtMcNoOt/yap/blob/ecd9b990ea5f60f08f9231e96a6cf6edaaed8a41/verification/recording_picker_check.py#L225-L247) with its deterministic processor, approved loopback origin and confirmed en-US. This test used only the loopback network interface.
2. Verify the locked SHA-256 of the attributed **LibriSpeech** recording `2086-149220-0033.wav`, distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Use Python’s `wave` module to read its 118,960 mono 16 kHz PCM16 frames. Write its PCM 80 times plus the first 83,200 frames to a new mono, 16 kHz, 16-bit WAV. Write every sample. The resulting 19,200,044-byte WAV occupies 19,202,048 bytes on the test filesystem. WAV SHA-256 is `bae66a0a323d6c9bb8c163bbdaa8bbae73c22ccfdd4022da0dec3b28a594c4cd`. PCM SHA-256 is `f08baad9b0fbaeaa7fdb40f4c78c460f5371d0c6f36222de905c2378e1fde109`. [Fixture attribution](../../../server/tests/fixtures/asr/README.md) · [Source and SHA-256](../../../server/model-pools.lock.json)
3. Select that WAV in the installed GTK picker and confirm the language. Compare the worker’s assembled PCM byte-for-byte with the source PCM. Check the capture manifest for 9,600,000 input and output samples, zero padding and zero modified samples. Compare the saved transcript with the worker’s response. Stop the service, restart the app and copy the transcript. Verify that the source file’s hash and the single completed ledger entry persist.
4. In another fresh profile, hold the third chunk request after two uploads, click **Cancel recording** in the queue, then release the request. The durable job became `cancelled`, the worker received no transcription submission, and the app saved no transcript. After restart with the service stopped, the same single cancelled entry remained and the original WAV hash matched.

This qualifies one ten-minute mono WAV on the installed Linux software path. Repeating one recording and using a deterministic worker provides no recognition, speaker-alignment, thermal, WAN or maximum-duration measurement. Representative recordings, actual models and other target desktops remain open. [Recording format decisions](../../roadmap/ROADMAP.md#product-direction-and-feature-inventory)
