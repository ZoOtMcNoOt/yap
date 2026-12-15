# NeMo ASR dependency candidate, December 15, 2026

**Keep the current runtime out of production.** A newer NeMo revision permits a candidate with zero reported advisories among the 50 packages added to the NVIDIA base image. No GPU image was built or promoted in this check.

## What changed upstream

The [hosted audit](https://github.com/ZoOtMcNoOt/yap/actions/runs/49458382592/job/152249041368) cleared four model overlays. For the [shipped NeMo pins](../../../server/runtime/nemotron-nemo/requirements.lock), both that job and a local repeat with pip-audit 2.10.1 reported six rows with five distinct IDs. Lightning's PYSEC-2026-3624 appeared twice. The feed still lists no fixed version for PYSEC-2026-3972. Keep the checkpoint provenance and loading review open even though the candidate scan returns no findings.

The [pinned revision](https://github.com/NVIDIA/NeMo/blob/ba2cd63ef8de8a3183a3c02b310c66d616b9a991/pyproject.toml) caps Hydra at 1.3.2 and Lightning at 2.4.0. Lightning 2.4.0 also caps fsspec below 2026.0. The [candidate source](https://github.com/NVIDIA/NeMo/blob/d1a8c31d1633806b907e9f62f59682e02faa6b55/pyproject.toml) requires Hydra 1.3.8 or newer within 1.3, Lightning and pytorch-lightning 2.6.6 or newer within 2.6, and exactly Lhotse 2.0.1. The current pytorch-lightning pin already fits. Lightning 2.6.6 accepts fsspec below 2028.0.

| Package | Current | Candidate | Reason for change | Wheel license |
| --- | --- | --- | --- | --- |
| fsspec | 2025.12.0 | 2026.6.0 | PYSEC-2026-4217 | BSD-3-Clause |
| hydra-core | 1.3.2 | 1.3.8 | PYSEC-2026-3850 and PYSEC-2026-4221 | MIT |
| lightning | 2.4.0 | 2.6.6 | PYSEC-2026-3624 and PYSEC-2026-3972 | Apache-2.0 |
| lhotse | 1.33.0 | 2.0.1 | Required by the candidate ASR extra | Apache-2.0 with NOTICE |

## Reproduce the advisory check

Run from the repository root. The temporary copy changes four wheel hashes. Each was checked against the downloaded universal wheel from PyPI. The runtime inputs and image definition remain unchanged.

```bash
candidate=$(mktemp)
python3 - "$candidate" <<'PY'
import hashlib
from pathlib import Path
import re
import sys

lock = Path("server/runtime/nemotron-nemo/requirements.lock").read_bytes()
assert hashlib.sha256(lock).hexdigest() == "6d9d982c99e88652fc3acce8d3dfbb648c6b1a93b82d153d95efe0eb34ee5ba0"
text = lock.decode()
for pin, digest in [
    ("fsspec==2026.6.0", "02e0b71817df9b2169dc30a16832045764def1191b43dcff5bb85bdee212d2a1"),
    ("hydra-core==1.3.8", "d5f184c291691cba835c7f04bc4e36270ad88b1d7e394a3712f5af084c30b394"),
    ("lightning==2.6.6", "2bcbd6ee840071cd076c7dc9953d7ac1040df92f1c5fa76583aae644f037ab85"),
    ("lhotse==2.0.1", "140c38ad706d8b2e0aa846867a64f1954e0fdf67eff76e70571eeec4438a8895"),
]:
    pattern = "^" + pin.split("==")[0] + r"==\S+( .*\n +--hash=sha256:)[0-9a-f]+$"
    text, count = re.subn(pattern, lambda m: pin + m[1] + digest, text, flags=re.M)
    assert count == 1
assert hashlib.sha256(text.encode()).hexdigest() == "39d2d6f7c281a19768d228786866137da27c2f8f545e06f69b1b1289ecbc1817"
Path(sys.argv[1]).write_bytes(text.encode())
PY
uv tool run --from pip-audit==2.10.1 pip-audit --require-hashes --disable-pip --strict \
  --progress-spinner off --timeout 30 -r "$candidate"
```

## What still needs a GPU image

For CPython 3.12 on Linux AArch64, all 50 hashes matched non-yanked wheel records with compatible Python and platform tags through manylinux 2.39. Evaluating the PyPI requirement markers with packaging 26.3, including the HTTP extra for fsspec, found 80 distinct requirements between these pins or from NeMo to these pins. All 80 accepted the selected versions. The comparison left **33 additional package names** outside the overlay, including aiohttp, filelock, OmegaConf and torch. Their availability, transitive dependencies and actual versions depend on the base image.

On the authorized ARM64 CUDA host, resolve the candidate against the [pinned NVIDIA base](../../../server/runtime/nemotron-nemo/Dockerfile) and check the built NeMo wheel version. Regenerate the actual overlay from that image. Review the Lhotse NOTICE and changed licenses, validate the installed dependency graph, audit the entire image, then repeat streaming and batch inference with the approved weights. Record the new image digest, accuracy, latency and memory measurements before revising any acceptance baseline.
