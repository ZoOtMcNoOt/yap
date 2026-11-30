# Meeting transcription production qualification

## Outcome

Tiron remains available for meeting Preview. The August production gate recorded `unadvertised-baseline` and left the model catalogs unchanged. The independent holdout was unavailable, so the gate stopped before it prepared the runtime or ran GPU inference. The public comparator and the earlier private run retain their original scope. [Meeting architecture](../../adr/0027-tiron-joint-speaker-attributed-meeting-transcription.md) · [Roadmap decision OQ-31](../../roadmap/ROADMAP.md)

Promotion requires a private holdout frozen before hypotheses, at least six natural meetings totaling at least 7,200 seconds, evidence that the holdout meets the model-exposure criteria, two independent listeners and independent adjudication. The original plan preserves the implementation checklist, device and capacity criteria, and handoff to enterprise operations. [Original qualification plan](https://github.com/ZoOtMcNoOt/yap/blob/4074a5a3281d32e320c8c3c10e41e3b049ddc56d/docs/plans/completed/2026-08-03-meeting-transcription-production-qualification.md) · [Executable gate](../../../server/src/yap_server/evaluation/meeting_production_qualification.py)

## Recorded closure evidence

Candidate `3ddb930268b544d2cae80d4389f12ef315b35ded` recorded `private-cache-unconfigured`. PR #150 merged the qualification decision as `599a0d0b`. [Merged decision](https://github.com/ZoOtMcNoOt/yap/pull/150)

| Receipt | SHA-256 |
| --- | --- |
| Transcript-free evidence | `36b45ddb929fab49ab97a215154a3fcc8e6dab099db1cbdcd6a9d047c7eaff22` |
| Private receipt retained outside Git | `170df14b48c4e95aeb3d54ff6f662258279c008501bbee55d2dc3d7eb75fd55f` |
