# Two owners sharing the private recording worker

A recording submitted by a second owner used to wait behind six more recordings from the first owner, even after a worker became available. The Linux rehearsal exercised the named Cohere batch supervisor, the stock launcher and the recording API with locally signed principals, temporary storage and synthetic audio. The provider returned deterministic text.

## Dispatch and recovery

| Action | Observed result |
| --- | --- |
| The first owner fills eight workers and submits seven waiting recordings. The second owner submits recording 16. | Eight requests ran and eight waited. Each owner could read their own job. Fetching or cancelling the other owner's job returned 404. |
| The first owner cancels waiting recording 9. The second owner submits 17. | Recording 9 never reached the provider. |
| The first owner cancels active recording 1 while the provider has yet to acknowledge completion. | Its slot remained occupied and its 320-byte private input remained available for cleanup. The API reported that cleanup could not be confirmed. |
| Recording 2 finishes. Other workers then finish. | Recording 16 took the first available slot. The observed order of the waiting requests was 16, 10, 17, 11, 12, 13, 14, 15. The interrupted request and active transcriptions together occupied at most eight provider slots. |
| The supervisor retires the old provider and starts a new generation. | The private startup check reported zero active work. All eight new recordings reached the provider before any finished. Prior results from both owners and the source PCM stayed intact. The recording service purged the cancelled input after verified cleanup. |

All 24 authenticated transcription requests traversed distinct direct children of Debian's packaged socat listener across the two generations. The container-side checker authenticated its model-list request and read idle counts from the provider’s private metrics endpoint. The loopback forwarder carried health requests and transcription. The Docker lifecycle, model and organization identity were fixtures. Real ARM64 model residency, throughput, deployment permissions and operating limits still require the target service.

The trial used Debian amd64 socat 1.8.0.3-1+deb13u1. Its package SHA-256 was `c87c1e6eccc6d5828138dda794d28a7f283fe4e4010074fffbe4dc8354eef08d` and the socat1 executable was `676c9fda367e480b51d752259399d56ee4f1eb3ff811d935db22f917d8dc9499`. The package matched Debian's signed archive metadata. [Debian release artifact](https://deb.debian.org/debian/pool/main/s/socat/socat_1.8.0.3-1+deb13u1_amd64.deb)

The checked-in operator rehearsal uses the release serving lock. Eight jobs occupy the provider, a waiting job is cancelled, and a second owner receives the first available slot. A control with a single owner retained queue order. [Run the rehearsal](../../runbooks/provider-supervisor-service.md) · [Recording checks](../../../server/orchestrator/tests/fixtures/cohere_recording_queue.py)
