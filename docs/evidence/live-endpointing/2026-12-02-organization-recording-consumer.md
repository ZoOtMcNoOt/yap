# Where the organization recording service uses speech intervals

An explicitly submitted recording can already use Silero intervals to choose utterance boundaries for dynamic batch and Nemotron processing. The job intake binds the normalized audio and activity evidence to the accepted job. Its worker receives an ordinary WAV and a plan covering every sample. Installing the optional detector leaves local dictation and organization transport choices unchanged. [Job routing](../../../server/src/yap_server/jobs/service.py) · [Worker input](../../../server/src/yap_server/jobs/processing_input.py) · [Local capture and restart evidence](2026-12-02-installed-restart.md)

## A complete source through the job service

On Linux, a synthetic principal selected dynamic batch processing through the job service. A controlled worker captured the normal dispatch inputs for inspection. The pinned Silero model ran on 71.48 seconds of 16 kHz mono PCM. The source repeated the licensed English reading eight times, with 0.5 seconds of silence before and one second after each reading. One detector returned 24 speech intervals. The principal-bound service accepted the full recording in eight chunks. Its worker WAV reproduced all 1,143,680 samples byte for byte. The plan cut at samples 426,592 and 855,392. Supplying the same audio with unavailable activity evidence moved the cuts to 480,000 and 960,000. Each request carried exactly 2,287,360 audio bytes. The PCM SHA-256 was `81b8fd1f22f8a0395388f3a48a2c44cd66287d025f891b150f749a814128b004` in both cases. A fresh detector and job with 32,000 silence samples received no previous intervals. A second principal could not read any of the jobs. This exercised verified model inference and the service through worker dispatch. Transcription accuracy and physical microphones have separate acceptance checks. [Fixture and license](../../../server/tests/fixtures/asr/README.md) · [Silero lock](../../../desktop/model-artifacts.lock.json) · [Service tests](../../../server/tests/jobs/test_service_processing.py)

## Time to build the utterance plan

The planner previously scanned every ordered silence range for each 30-second window. It now looks up the last range that starts before the cut limit. Only that range can provide the latest eligible boundary. Ten paired Linux runs per workload alternated execution order using the same Python process. The workloads repeated measured intervals across synthetic timelines. All three serialized plans matched the previous implementation byte for byte. Timings cover plan construction alone. [Planner](../../../server/src/yap_server/pools/utterance_plan.py) · [Partition tests](../../../server/tests/model_pools/test_utterance_plan.py)

| Timeline | Speech intervals | Result windows | Previous median | New median |
| --- | ---: | ---: | ---: | ---: |
| 10 min | 171 | 21 | 0.745 ms | 0.133 ms |
| 1 h | 1,026 | 125 | 30.693 ms | 0.814 ms |
| 4 h | 4,095 | 497 | 478.291 ms | 2.943 ms |

## Live transport boundary

At `ce1512bf`, three authenticated loopback WebSocket sessions exercised the existing live protocol. The first accepted 32,000 PCM bytes and a declared capture gap, then returned `LIVE_ASR_UNAVAILABLE` on finish. The second rejected an added `vadSegments` field before the client sent any audio. A new session accepted 320 bytes and its own gap and returned the same explicit inference outcome. The registry verifies bytes against the descriptor and retains replay identities. Its current finish path has no live recognition worker to consume advisory intervals. The approved next step remains a versioned chunk contract and an explicitly selected live consumer that can distinguish unknown coverage from observed silence while preserving every captured sample. The preceding local dictation tests cover queue pressure and immediate restart. [Live protocol](../../../server/src/yap_server/live/protocol.py) · [Live client requirements](../../specs/live-dictation-client-ux.md) · [Bounded worker and model measurements](2026-12-02-bounded-worker.md)
