# Desktop product status

Yap targets Windows, macOS and Linux. These November 2026 results come from development installers. The active plan tracks what still needs implementation, independent review, hardware or an organization deployment. [Active plan](plans/active/2026-10-02-yap-project-hill-climb.md#what-to-work-on-now) · [Roadmap decisions](roadmap/ROADMAP.md)

| Workflow | What the installed checks established |
| --- | --- |
| Dictation | Debian and Apple silicon reopened fresh recordings offline. All three recordings in the latest Mac trial had continuous audio, and two matched the full reference transcript. Windows x64 reopened saved dictation after reinstall. Its runner had no microphone for a fresh capture. [Capture results](https://github.com/ZoOtMcNoOt/yap/actions/runs/46320328083) |
| History | All three desktops copied the full saved transcript, restored a matching correction backup and exported text, subtitles and available source-word timings offline. [Clipboard](https://github.com/ZoOtMcNoOt/yap/actions/runs/46240115331) · [Recovery and export](https://github.com/ZoOtMcNoOt/yap/actions/runs/46285037321) |
| Recording import | On Windows x64, Apple silicon and Debian, all seven supported-format samples completed through the file picker and their saved transcripts copied offline. A damaged MP3 stayed local and showed how to replace it. Cancel created no job. The check uses a deterministic transcription worker. [Installer checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46331572496) · [Queue recovery](https://github.com/ZoOtMcNoOt/yap/actions/runs/46325834213) |
| Knowledge | All three desktops exported both citations from a saved proposal and preserved the file after a cancelled save or refused overwrite. Publication with an independent reviewer still needs the deployment’s identity and permissions. [Review-package checks](https://github.com/ZoOtMcNoOt/yap/actions/runs/46309789154) |

The [development runbook](runbooks/cloud-development.md) reproduces the checks. The [evidence index](evidence/README.md) includes the 30-area [UI baseline](evidence/ui-completion/2026-10-02-acceptance.md). Earlier maintenance, integration and qualification receipts are in the [November 29 snapshot](https://github.com/ZoOtMcNoOt/yap/blob/da9d4c94418babed269763e544201630dc429aaa/docs/CURRENT-STATUS.md).
