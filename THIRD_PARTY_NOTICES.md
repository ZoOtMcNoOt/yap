# Third-Party Notices

## Shipped desktop dependency inventory

`SHIPPED_DEPENDENCY_INVENTORY.json` is generated from the exact production
pnpm graph and the normal-dependency Rust graph for
`x86_64-pc-windows-msvc`. It is bundled beside this notice.
`SHIPPED_DEPENDENCY_NOTICES.json` binds every exact package/crate identity to
deduplicated installed-source LICENSE, COPYING, NOTICE, COPYRIGHT, or AUTHORS
bytes, or to a reviewed own-source metadata exemption when the installed
archive supplies no standalone notice. The release contract rejects a stale
inventory or notice bundle, a dependency without license metadata, an
unreviewed license term, a missing notice binding, or an unnecessary exemption.

The current graph maps to these license families and reviewed terms:
`0BSD`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `CC0-1.0`,
`CDLA-Permissive-2.0`, `ISC`, `LGPL-2.1-or-later`, `LLVM-exception`, `MIT`,
`MIT-0`, `MPL-2.0`, `Unicode-3.0`, `Unlicense`, and `Zlib`.
The `GSAP-Standard` disposition refers to the GSAP standard no-charge license
published at https://gsap.com/standard-license/. The inventory preserves each
package's exact declared license expression rather than collapsing alternatives.

This dependency inventory is separate from direct source-adaptation provenance
in `THIRD_PARTY_PROVENANCE.json`. Package-manager metadata does not authorize
copying source into Yap, and a new license term fails closed pending review.

## Katagami Sans

Recording titles use the unmodified upright variable font from the Katagami
1.9.1 English release. The original font and copyright notices are distributed
under the SIL Open Font License 1.1. The installer includes
`licenses/Katagami-OFL.txt`. The shipped font has SHA-256
`35f2914539d18f57642b791d5a8b62bd7ee875c612534047144628b55275ec22`.
[Upstream release](https://github.com/Kevin-Liu-01/Katagami/releases/tag/v1.9.1) · [License and credits](desktop/public/fonts/Katagami-OFL.txt)

## Ogg Opus decoder

The three desktop targets link the bundled libopus 1.6.1 reference decoder
through `symphonia-adapter-libopus` 0.3.0 and `opusic-sys` 0.7.7. The shipped
notice bundle includes the adapter’s MIT and Apache-2.0 notices and the BSD
notice shared by the bindings and the bundled libopus source.

## WebdriverIO optional native test driver

The native smoke tests use the MIT-licensed tauri-plugin-wdio-webdriver 1.5.1
from the WebdriverIO Community. Cargo records the registry archive checksum.
The reviewed source and license hashes are in `THIRD_PARTY_PROVENANCE.json`.
[Published crate](https://crates.io/crates/tauri-plugin-wdio-webdriver/1.5.1)

MIT License

Copyright (c) 2024 WebdriverIO Community

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Symphonia media decoders

Native media decoding uses unmodified Symphonia 0.6.1: `symphonia`,
`symphonia-bundle-flac`, `symphonia-bundle-mp3`, `symphonia-codec-vorbis`,
`symphonia-common`, `symphonia-core`, `symphonia-codec-aac`,
`symphonia-format-isomp4`, `symphonia-format-ogg` and
`symphonia-metadata`. Copyright (c) 2019-2026 The Project Symphonia Developers;
Mozilla Public License 2.0. The shipped notice bundle includes each crate's
standalone license. Original source archives are available from
`https://crates.io/api/v1/crates/<crate-name>/0.6.1/download`.

- Source: https://github.com/pdeljanov/Symphonia/tree/ee35874b571a35a9a6e15d3bc9a3aaf8f11fbeee
- License: https://github.com/pdeljanov/Symphonia/blob/ee35874b571a35a9a6e15d3bc9a3aaf8f11fbeee/LICENSE

The LICENSE SHA-256 is
`c76f740d1521b9bed9ca7a04ad526c310493c62621b1341d623b431736533b30`.
Earlier verification records retain the then-used 0.5.5 provenance. AAC codec
source licensing and exact notices are recorded here; the separate distribution
patent decision remains open before release. Development checks do not establish
patent clearance.

## Silero VAD v4 model

Yap can explicitly download or import a hash-pinned k2-fsa ONNX export of
Silero VAD v4 for advisory client-side voice-activity detection. The model is
not bundled with Yap and is never downloaded by startup, preprocessing, retry,
or reconnect behavior.

- Model source: https://github.com/snakers4/silero-vad
- Model revision: `915dd3d639b8333a52e001af095f87c5b7f1e0ac` (`v4.0`)
- Export source: https://github.com/k2-fsa/sherpa-onnx/blob/8e51a975508fd69d3eed53d5098862201889fafd/scripts/silero_vad/v4/export-onnx.py
- Distributed artifact: https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx
- License: MIT

MIT License

Copyright (c) 2020-present Silero Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## NVIDIA AmberNet 1.12.0 language detector

Yap can explicitly import one hash-pinned INT8 QDQ ONNX conversion of NVIDIA
AmberNet 1.12.0 for offline acoustic language identification. No AmberNet
model bytes are bundled or hosted by Yap, and startup and capture never
download them. Import verifies the selected file's exact length and SHA-256
before it becomes available to the application.

- Model catalog: https://catalog.ngc.nvidia.com/orgs/nvidia/nemo/models/langid_ambernet/-
- Model revision: `1.12.0`
- NVIDIA AI Product Terms: https://www.nvidia.com/en-us/agreements/enterprise-software/product-specific-terms-for-ai-products/
- NVIDIA Software License Agreement: https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-software-license-agreement/

Redistribution of the derived ONNX remains disabled pending organizational
review of the applicable NVIDIA terms. The immutable upstream and converted
artifact identities, conversion provenance, and unresolved reproducibility
gaps are recorded in `desktop/model-artifacts.lock.json`.

This software contains source code provided by NVIDIA Corporation.

The conversion calibration process used Google FLEURS revision
`70bb2e84b976b7e960aa89f1c648e09c59f894dd` under CC BY 4.0. Yap does not
distribute FLEURS audio or transcripts. Dataset source:
https://huggingface.co/datasets/google/fleurs. License:
https://creativecommons.org/licenses/by/4.0/.

## sherpa-onnx

Yap uses `sherpa-onnx` 2.0.3 for its in-process Nemotron ASR and Silero VAD.
The pinned Windows native archive supplies the single statically linked
ONNX Runtime used by the AmberNet detector. The exact source revision and
the Windows x64, Linux x64 and Apple silicon archive identities are recorded in `desktop/model-artifacts.lock.json`.

- Repository: https://github.com/k2-fsa/sherpa-onnx
- Revision: `38016c6e0622e90bf417c35e8b47e0eb805af417` (`v2.0.3`)
- License: Apache License 2.0
- Shipped license text: `licenses/APACHE-2.0.txt`

The sherpa-onnx native archive also contains ONNX Runtime. ONNX Runtime is
licensed under the MIT License. Its upstream third-party notices are at
https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt.

MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Rust ONNX and FFT bindings

The AmberNet client runtime uses `ort` and `ort-sys` 2.0.0-rc.15 under
MIT OR Apache-2.0, `realfft` 3.5.1 under MIT, and `rustfft` 6.4.1 under
MIT OR Apache-2.0. Package versions are frozen in
`desktop/src-tauri/Cargo.lock`.

- ort: https://github.com/pykeio/ort
- realfft: https://github.com/HEnquist/realfft
- rustfft: https://github.com/ejmahler/RustFFT

## Nemotron 3.5 ASR streaming 0.6b (NVIDIA, via sherpa-onnx int8 export)

Yap's bundled local speech recognition model. Lineage: NVIDIA publishes the
model as `nvidia/nemotron-3.5-asr-streaming-0.6b` on Hugging Face under the
OpenMDW-1.1 license; Yap ships the int8 ONNX export published at
`csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-1120ms-int8-2026-06-11`
revision `d2f58fb3c1ae44829133de74c1b5aa6e3e6dda04`, hash-pinned in
`desktop/src-tauri/src/stt/nemotron.rs`. OpenMDW-1.1 conditions distribution on
retaining a copy of the agreement, reproduced here in full.

- Upstream: https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b
- License: OpenMDW-1.1 (https://openmdw.ai/license/1-1/)

OpenMDW License Agreement, version 1.1 (OpenMDW-1.1)

By exercising rights granted to you under this agreement, you accept and agree
to its terms.

As used in this agreement, "Model Materials" means the materials provided to
you under this agreement, consisting of: (1) one or more machine learning
models (including architecture and parameters); and (2) all related artifacts
(including associated data, documentation and software) that are provided to
you hereunder.

Subject to your compliance with this agreement, permission is hereby granted,
free of charge, to deal in the Model Materials without restriction, including
under all copyright, patent, database, and trade secret rights included or
embodied therein.

If you distribute any portion of the Model Materials, you shall retain in your
distribution (1) a copy of this agreement, and (2) all copyright notices and
other notices of origin included in the Model Materials that are applicable to
your distribution.

If you file, maintain, or voluntarily participate in a lawsuit against any
person or entity asserting that the Model Materials directly or indirectly
infringe any patent or copyright, then all rights and grants made to you
hereunder are terminated, unless that lawsuit was in response to a
corresponding lawsuit first brought against you.

This agreement does not impose any restrictions or obligations with respect to
any use, modification, or sharing of any outputs generated by using the Model
Materials.

THE MODEL MATERIALS ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NONINFRINGEMENT,
ACCURACY, OR THE ABSENCE OF LATENT OR OTHER DEFECTS OR ERRORS, WHETHER OR NOT
DISCOVERABLE, ALL TO THE GREATEST EXTENT PERMISSIBLE UNDER APPLICABLE LAW.

YOU ARE SOLELY RESPONSIBLE FOR (1) CLEARING RIGHTS OF OTHER PERSONS THAT MAY
APPLY TO THE MODEL MATERIALS OR ANY USE THEREOF, INCLUDING WITHOUT LIMITATION
ANY PERSON'S COPYRIGHTS OR OTHER RIGHTS INCLUDED OR EMBODIED IN THE MODEL
MATERIALS; (2) OBTAINING ANY NECESSARY CONSENTS, PERMISSIONS OR OTHER RIGHTS
REQUIRED FOR ANY USE OF THE MODEL MATERIALS; OR (3) PERFORMING ANY DUE
DILIGENCE OR UNDERTAKING ANY OTHER INVESTIGATIONS INTO THE MODEL MATERIALS OR
ANYTHING INCORPORATED OR EMBODIED THEREIN.

IN NO EVENT SHALL THE PROVIDERS OF THE MODEL MATERIALS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE MODEL MATERIALS OR
THE USE OR OTHER DEALINGS IN THE MODEL MATERIALS.

## FreeFlow (zachlatta/freeflow)

The live dictation overlay is a port of FreeFlow's recording overlay: its
geometry, palette, waveform behaviour and per-state pill widths are transcribed
from `Sources/RecordingOverlay.swift`. Audio level normalization is adapted from
`Sources/LiveAudioLevelNormalizer.swift`. `THIRD_PARTY_PROVENANCE.json` records,
per file, which upstream file it was ported from.

- Repository: https://github.com/zachlatta/freeflow
- Copyright (c) 2026 Zach Latta
- License: MIT

MIT License

Copyright (c) 2026 Zach Latta

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## TorchAudio Mel filter-bank compatibility function

The Cohere vLLM runtime includes a narrow implementation of
`melscale_fbanks`, adapted from TorchAudio v2.11.0. It exists only because the
digest-pinned NVIDIA vLLM 26.06 image imports that function for Cohere ASR while
omitting the TorchAudio package. Yap does not include a general TorchAudio
package.

- Repository: https://github.com/pytorch/audio
- Revision: `34c52a67e8941bbd8e6adaca0eb0b9eabec11d78` (`v2.11.0`)
- Upstream file: `src/torchaudio/functional/functional.py`
- License: BSD-2-Clause

BSD 2-Clause License

Copyright (c) 2017 Facebook Inc. (Soumith Chintala),
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## rusqlite and libsqlite3-sys

This software includes rusqlite 0.41.1 and libsqlite3-sys 0.39.1:

- Repository: https://github.com/rusqlite/rusqlite
- Copyright (c) 2014 The rusqlite developers
- License: MIT

MIT License

Copyright (c) 2014 The rusqlite developers

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## SQLite

The bundled build includes SQLite 3.54.1. SQLite is in the public domain. See
SQLite's public-domain dedication at https://www.sqlite.org/copyright.html.

## GLib 0.18.5 security backport

The Linux GTK3 dependency graph uses the complete published MIT-licensed
`glib` 0.18.5 crate, with the two-line borrowed string iterator fix from
[gtk-rs PR #1343](https://github.com/gtk-rs/gtk-rs-core/pull/1343), commit
`b5a4071e439bef2b5eea76c3aa25e5ae84839e34`. The package retains its original
version. The upstream source revision is
`42b9caf98e03ded086362d9653ca58fe94dc8658`; the original archive and every
source file are pinned in `desktop/src-tauri/vendor/glib-backport.json`.
Only `src/variant_iter.rs` differs. Full original COPYRIGHT and LICENSE files
remain with the source. Copyrights are retained by gtk-rs contributors.
The bindings do not contain the linked GNOME libraries; those retain their
own licenses. This backport does not qualify a Linux production release.

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## macOS model snapshot files

The Apple silicon client uses tempfile 3.27.0 and rustix 1.1.6 when creating private model snapshots. Both are distributed here under their MIT license option.

### tempfile 3.27.0

https://github.com/Stebalien/tempfile

```text
Copyright (c) 2015 Steven Allen

Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

### rustix 1.1.6

https://github.com/bytecodealliance/rustix

```text
Short version for non-lawyers:

`rustix` is triple-licensed under Apache 2.0 with the LLVM Exception,
Apache 2.0, and MIT terms.


Longer version:

Copyrights in the `rustix` project are retained by their contributors.
No copyright assignment is required to contribute to the `rustix`
project.

Some files include code derived from Rust's `libstd`; see the comments in
the code for details.

Except as otherwise noted (below and/or in individual files), `rustix`
is licensed under:

 - the Apache License, Version 2.0, with the LLVM Exception
   <LICENSE-Apache-2.0_WITH_LLVM-exception> or
   <http://llvm.org/foundation/relicensing/LICENSE.txt>
 - the Apache License, Version 2.0
   <LICENSE-APACHE> or
   <http://www.apache.org/licenses/LICENSE-2.0>,
 - or the MIT license
   <LICENSE-MIT> or
   <http://opensource.org/licenses/MIT>,

at your option.
```
```text
Permission is hereby granted, free of charge, to any
person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the
Software without restriction, including without
limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software
is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice
shall be included in all copies or substantial portions
of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```
