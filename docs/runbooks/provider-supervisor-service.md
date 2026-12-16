# Provider supervisor service

This runbook covers the merged Phase 10 Slice 10.1 lifecycle boundary and the
merged Slice 10.2 rapid/complex profile installation contract.
Installing files does not promote a model, create an application route, expose
a network service, or authorize a production deployment. Each profile must pass
its exact-head private lifecycle gate before an instance is enabled.

## Ownership

| Layer | Sole owner |
| --- | --- |
| Outer host cgroup and catastrophic supervisor restart | `systemd` through `yap-provider-supervisor@.service` |
| One launcher process, exact readiness, bounded child restart, terminal state | `server/orchestrator` Rust binary |
| Exact service profile and candidate-lock admission | Rust supervisor plus `agent_vllm_service_profile.py` read-back |
| Provider container, private bridge/proxy, immutable image/model checks, cleanup | `agent-vllm-server.sh` plus the existing checked foreground helper |
| Authorization, retrieval, proposals, audit, and application routing | Existing server owners; not part of Slice 10.1 |

The unit uses `KillMode=mixed`: a normal stop reaches the Rust main process
first, so Rust can terminate and reap its one launcher. The outer cgroup sends a
final kill only if that bounded stop fails. `Restart=on-abnormal` restarts a
crashed supervisor, while an ordinary fail-closed Rust error is not relabeled
as recoverable. Rust alone applies the child restart window.

## Build and install the reviewed binary

Use Rust 1.96 and the committed lock from a clean reviewed checkout:

```bash
cd server/orchestrator
cargo build --locked --release --bin yap-provider-supervisor
```

The test fixture is behind the `test-fixture` Cargo feature and is not built by
that command. The installer requires an already-existing non-root model owner;
it does not create accounts, add group membership, enable a unit, or start a
provider:

Before installation, the operations owner must provision two distinct internal
Docker bridges. Each bridge must be labeled with `io.yap.owner=private-inference`,
the exact checked revision, and the same route-specific run token supplied to
the installer. A bridge cannot be shared because its ownership token is part of
the launch admission contract.

```bash
docker network create --driver bridge --internal \
  --label io.yap.owner=private-inference \
  --label io.yap.revision=<exact-40-character-release-head> \
  --label io.yap.run-token=<rapid-route-token> \
  <checked-rapid-internal-network>
docker network create --driver bridge --internal \
  --label io.yap.owner=private-inference \
  --label io.yap.revision=<exact-40-character-release-head> \
  --label io.yap.run-token=<complex-route-token> \
  <checked-complex-internal-network>
```

```bash
sudo env \
  YAP_PROVIDER_OWNER=<existing-model-owner> \
  YAP_PROVIDER_GROUP=<existing-model-owner-group> \
  YAP_SUPERVISOR_BINARY="$PWD/target/release/yap-provider-supervisor" \
  YAP_CHECKED_HEAD=<exact-40-character-release-head> \
  YAP_RAPID_MODEL_SNAPSHOT=<absolute-qwen-snapshot> \
  YAP_COMPLEX_MODEL_SNAPSHOT=<absolute-gemma-snapshot> \
  YAP_RAPID_PRIVATE_INFERENCE_NETWORK=<checked-rapid-internal-network> \
  YAP_COMPLEX_PRIVATE_INFERENCE_NETWORK=<checked-complex-internal-network> \
  YAP_RAPID_RUNTIME_OWNER_TOKEN=<32-random-bytes-lowercase-hex> \
  YAP_COMPLEX_RUNTIME_OWNER_TOKEN=<different-32-random-bytes-lowercase-hex> \
  bash ../../infra/yap-server-node/install-provider-supervisor-service.sh
```

The installer copies the reviewed executable to
`/usr/local/libexec/yap-provider-supervisor`, the foreground agent launcher and
its existing containment helpers under `/usr/local/libexec/yap-agent-vllm/`,
the two exact profiles and candidate lock under `/usr/local/share/yap/`, and two
root-owned mode-0600 environment files under `/etc/yap/providers`. It renders
the checked unit template, reloads systemd, and deliberately neither enables
nor starts either instance.

## Per-instance configuration

The only valid unit instances are `rapid-automation` and
`complex-orchestration`; `%i` is passed directly as the Rust route identity.
The installer creates `/etc/yap/providers/<route>.env` as a root-owned
mode-0600 regular file. The supervisor consumes exactly these lifecycle fields:

```text
YAP_PROVIDER_PROFILE=/usr/local/share/yap/agent-service-profiles/<route>.json
YAP_PROVIDER_PROFILE_SHA256=<exact-profile-sha256>
YAP_PROVIDER_CANDIDATE_LOCK=/usr/local/share/yap/agent-reasoning-candidates.lock.json
YAP_PROVIDER_LAUNCHER=<absolute-canonical-foreground-launcher-path>
```

The same file contains the exact checked head, model snapshot, route-specific
internal network, instance-specific ownership token, and proxy-state path. The
installer requires its repository to be the exact clean checked head and copies
the minimal profile reader into a root-owned, non-writable runtime tree. The
service never imports mutable checkout source. The two profiles bind these
distinct public-safe service facts:

| Unit | Loopback endpoint | Container | Candidate |
| --- | --- | --- | --- |
| `rapid-automation` | `127.0.0.1:18100` | `yap-agent-qwen-rapid` | Qwen 3.6 rapid route |
| `complex-orchestration` | `127.0.0.1:18101` | `yap-agent-gemma-complex` | Gemma 4 complex route |

The profile reader revalidates the profile digest, candidate-lock digest,
route/model/runtime/parser/output settings, exact model-snapshot artifact
manifest, resource bounds, and derived vLLM arguments before Docker is called.
The launcher then revalidates the immutable ARM64 image ID, checked internal
network, non-root owner, distinct fixed container identity, and bounded
container policy. It exposes only the profile port through the existing
numeric-loopback proxy and owns exact container/proxy cleanup. It does not
accept a fallback route or provider API credential.

## Readiness, restart, and state

The profile supplies the numeric-loopback endpoint and exact served model;
supervisor control flags are single-valued. Readiness requires both:

1. HTTP 200 from `/health` on the configured numeric-loopback endpoint; and
2. exactly one `/v1/models` entry whose `id` equals the configured model.

An open port, PID, hostname, second model, or mismatched model is not ready.
After readiness, three consecutive failed probes retire the launcher. Rust
allows at most three restarts in 60 seconds with fixed 1-, 2-, and 4-second
backoffs. Exhaustion publishes `failed` and exits with failure. A stop publishes
`stopping`, gives the launcher ten seconds, force-kills it if required, waits up
to five more seconds for reap, then publishes `stopped`.

The supervisor counts a launch failure, a loss during startup or a loss
after readiness once per generation. Each start increments the generation
and start count together. Only the first start or a granted restart can
create a generation. An exit without an active generation or an observation
that moves backwards in time is an error and leaves the counters unchanged.

At elapsed time `t`, discard grants at or before `t − 60 s`. If three
remain, fail without granting a restart. Otherwise append `t`. Since time
is monotonic, expired grants can never enter a future window. The queue
therefore holds exactly the grants in `(t − 60 s, t]` and never exceeds
three entries. The [lifecycle tests](../../server/orchestrator/tests/lifecycle_contract.rs)
compare the queue against a full history for all 16,807 sequences of five
gaps from seven boundary values, stopping each sequence on exhaustion.

The private launcher also watches its listening proxy and immutable container
ID. If the proxy exits while the container is running, the launcher reports
`private loopback proxy exited while serving the provider`, removes its owned
container and exits with status 1. A normal container exit keeps its exit code.
The Cohere vLLM and Nemotron NeMo launchers share this behavior.

The unit creates `/run/yap-provider-<route>` as mode 0700. Rust atomically
writes schema-2 `service-state.json` as an owner-private regular file with only:

- schema version, route, exact profile ID, profile SHA-256, candidate-lock
  SHA-256, and typed lifecycle state;
- process generation and start/restart counts;
- consecutive failure and readiness-transition counts.

It contains no endpoint, model path, API key, prompt, response, token, raw
metric series, or private artifact path.

## Verification

Local cross-platform checks:

```bash
cd server/orchestrator
cargo fmt --all --check
cargo clippy --locked --all-targets --all-features -- -D warnings
cargo test --locked
cargo test --locked --features test-fixture --test supervised_service -- --test-threads=1
```

The dedicated hosted Ubuntu lane additionally proves POSIX executable and
privacy modes, normal `SIGTERM`, forced kill/reap after ignored `SIGTERM`, Bash
syntax, exact-head cleanliness, and the systemd boundary contracts. These are
lifecycle checks. Slice 10.2's private exact-head sequential
launch/readiness/restart/stop/zero-residue check passed both profiles at
`4b103c1b...`; fresh qualification passed at `4d623212...`; and aggregate gate
head `0471b158...` passed. Hosted-green head `6d1400cc...` merged through PR
#157 as `cac8989b...`.
Neither lane is simultaneous-residency, provider quality, capacity,
latency-SLO, application-route, or production-deployment evidence.

The current batch-invariant successor reran this same sequential lifecycle gate
at exact executable `0665c486...` with public-safe evidence SHA-256
`7cc016f4...`. It then passed route qualification with evidence SHA-256
`06277bd9...`; lock-only `8fee7a5c...` publishes the matching route lock. The
Gemma profile change enables batch-invariant execution and disables prefix
caching while retaining its full c8/8,192-token/`0.70` limits. This new receipt
does not relabel the historical Slice 10.2 evidence and still makes no
simultaneous-residency, cross-start/global-determinism, capacity, SLO, or
deployment claim.

Run that Slice 10.2 gate only from the exact clean ARM64 private-node checkout.
The evidence directory must be a new empty owner-private directory outside the
repository. The gate builds the locked Rust supervisor from that checkout,
stages the minimal launcher runtime privately, and runs Qwen then Gemma:

```bash
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
export YAP_CHECKED_HEAD="$(git rev-parse HEAD)"
install -d -m 0700 <new-private-evidence-root>
cd server
PYTHONPATH=src uv run --locked python -m \
  yap_server.evaluation.agent_service_lifecycle_gate \
  --repository-root "$(git rev-parse --show-toplevel)" \
  --checked-head "$YAP_CHECKED_HEAD" \
  --rapid-model-snapshot <exact-qwen-snapshot> \
  --complex-model-snapshot <exact-gemma-snapshot> \
  --evidence-root <new-private-evidence-root>
```

Publication occurs only after each route independently reaches exact readiness,
its owned container is killed, the same route restarts as a new container and
process, the supervisor stops cleanly, and the route's container, listener,
owned processes, network, and same-label owners are absent. The public-safe
receipt includes only the exact checked head, hashes and immutable image IDs,
boolean lifecycle/teardown facts, and explicit `false` capacity and
simultaneous-residency claims. Logs, process identities, owner tokens, model
paths, and private measurements stay under the private evidence root.

The gated admission layer at exact protected head `7bd93dc6...` admits only
against an exact service that is already warm; it does not make both services
resident. A request never starts or swaps a model. It is documented separately in the
[agent admission runbook](agent-admission-service.md). If a single node cannot
pass simultaneous-residency and sustained-capacity evidence, deploy the two
services to separate owned nodes rather than introduce fallback or swapping.

`server/orchestrator/Cargo.lock` freezes every registry checksum. The Slice
10.1 graph uses the existing permissive Rust ecosystem boundary (MIT,
Apache-2.0, Unicode-3.0, Unlicense, and LLVM-exception alternatives as declared
by the locked packages). Any distributed server artifact must add its exact
SBOM and required notice texts before the later release/deployment gate.

## Supervise the private Cohere batch recognizer

The named `cohere-batch` foreground route uses the reviewed
[`cohere-vllm-serving.lock.json`](../../server/cohere-vllm-serving.lock.json)
as its service profile. Its exact bytes must match the copy compiled into the
supervisor. Use the same checked release for the binary, the stock launcher,
its adjacent helpers and `server/src`. Stage the model and checked ARM64 image
using the [server-node setup procedure](yap-server-node-setup.md). Supply its
non-root owner, private API key, checked internal network, owner token and
proxy identity path in the launcher environment. Keep the private state
directory mode 0700. The route uses numeric IPv4 loopback and honors the
existing `YAP_COHERE_VLLM_PORT` setting (default 18000).

```bash
"$supervisor" --service cohere-batch \
  --candidate-lock "$release_root/server/cohere-vllm-serving.lock.json" \
  --state-path "$private_state_dir/cohere-batch.json" \
  --launcher "$release_root/infra/yap-server-node/cohere-vllm-server.sh" --
```

Every child generation verifies the serving-lock digest and staged artifact
sizes and hashes before it inspects Docker. Rust checks the host proxy’s public
`/health`. The launcher starts one read-only checker inside its verified
container by immutable ID. The checker validates the locked `/version` and
authenticates `/v1/models` against that container’s own loopback. It returns a
one-byte status on the generation’s private pipe. The host HTTP requests and
lifecycle snapshot carry no bearer. Both digest fields in the snapshot
identify the serving lock.

Send TERM to the supervisor to stop. Rust first signals the batch launcher so
it can retire its container, private proxy and readiness client. The existing
bounded process-group fallback handles a launcher that fails to exit. The
recording server still owns authenticated jobs, uploaded audio and result publication.

To enable owner-fair recording admission, set `YAP_COHERE_BATCH_ADMISSION_SOCKET`
to the same absolute Unix socket path for this supervisor and the recording
server. Give their common service account a private directory with mode
`0700`. Rust creates the socket with mode `0600`. Set the recording server’s
`YAP_COHERE_VLLM_ENDPOINT` to the same numeric loopback address and port
as the supervised listener. On startup the server requests a fresh private
receipt. The generation’s checker reads the pinned version, authenticated model
list and idle metrics inside its own container. The server checks the endpoint,
version and model against its own configuration and requires an idle provider
before it reconciles saved jobs. The server reserves each job using its saved tenant,
subject and PCM byte count, including on explicit retry and restart. It submits
the recording only after Rust admits that job and supplies its connected
provider socket. Only that socket carries the transcription request.

The Linux service account must be able to inspect its own forwarding process
in `/proc` and obtain its accepted socket with `pidfd_getfd`. Local kernel and
service sandbox policies govern this access. If the supervisor cannot verify
the connection, it withholds the socket before the client sends credentials
or audio. Run the two-owner rehearsal below under the intended service policy
before enabling this route on a deployment node.

Cancelling queued work returns its reservation. If a transcription request
has begun and the provider disconnects without a terminal response, its slot
and bytes stay reserved in that generation. The owner can see the failed
cleanup receipt and other admitted jobs can finish. Retire the provider using
its supervised lifecycle, then reopen the recording server after its startup
idle check succeeds to reconcile the stored cancellation intent.

The Linux CLI fixture used the approved serving lock and the production
checker on separate local sockets. A missing or changed lock prevented the
first launcher from starting. A wrong version or model kept it in Starting.
The documented manual entry made zero Docker calls with missing or changed
model bytes and started one provider with nine verified synthetic files.
[CLI fixture](../../server/orchestrator/tests/fixtures/cohere_lifecycle.py) ·
[Launcher preflight](../../server/tests/infra/test_cohere_vllm_server.py) ·
[Manual entry](yap-server-node-setup.md)

Four isolated stock-launcher rehearsals pinned a small synthetic model in a test
build and used a disposable Docker CLI and HTTP provider. After the listener
exited, the second generation reached Ready in 2.23–3.07 seconds. After the
provider reported a different model, the third generation reached Ready in
6.43–7.03 seconds. Each TERM retired the fixture container, listener and
recovery files. On the integrated tree `e4969d3e`, 56 orchestrator tests and
80 Python model, operator and owner-retry checks passed. Deployment qualification
still requires the approved weights, ARM64 GPU image and a real batch request
under the intended workload.


The named CLI fixture can replay two owners submitting recordings through the
job service, the Rust queue and the generation-owned provider connection. Run
the following from the repository root on Linux with the locked server Python
environment active and a kernel that permits the supervisor to inspect its
forwarder’s connected socket. The fixture hosts its own deterministic loopback
provider. It needs neither model weights nor a GPU.

```bash
PYTHONPATH=server/src:server python server/orchestrator/tests/fixtures/cohere_lifecycle.py \
  --recording-owners server/orchestrator/target/release/yap-provider-supervisor \
  server/cohere-vllm-serving.lock.json
```

Eight recordings from Alice hold the provider slots. Alice queues two more,
Bob queues one, and Alice cancels her last recording. The first completed POST
must admit Bob’s recording before Alice’s remaining request. The test verifies
Bob’s published transcript, the absence of a POST for the cancelled recording
and the supervisor’s existing restart and shutdown checks.
