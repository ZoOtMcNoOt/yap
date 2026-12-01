<img src="desktop/public/yap-mark.svg" alt="Yap speech and waveform mark" width="64" height="64">

# Yap

**A private workspace for turning recordings into text you can use.**

Bring an interview, meeting or field recording. Queue it, review the transcript,
save corrections, and carry the useful parts into your work. Yap keeps the
original recording and transcript alongside what you change.

Built by **Grant McNatt** with Tauri, React and Rust.

[Get started](#get-started) · [Product](PRODUCT.md) · [Documentation](docs/README.md) · [Current status](docs/CURRENT-STATUS.md)

![Yap Home with a saved transcript, navigation and processing status](docs/evidence/design-refresh/2026-10-03/after/01-home.png)

*Browser preview of the refreshed interface, using synthetic records. See the
[design review](docs/evidence/design-refresh/2026-10-03/review.md) for screens,
references and motion checks.*

## From recording to working knowledge

- **Bring your recordings.** Import files into a durable queue with progress,
  cancellation and retry. Work resumes through the configured organization server.
- **Read, correct and keep the original.** Find saved transcripts, copy or export
  text, and save corrections as separate revisions. Accepted corrections can be
  reopened and exported offline.
- **Follow the sources.** Search your organization's knowledge, explore cited
  connections, and inspect proposals with their exact source excerpts. Publishing
  knowledge remains an explicit human review step.
- **Dictate on your device.** Start an explicit local session with an installed
  model. The compact top-edge island keeps recording controls close at hand.

Imported recordings use an **organization-owned server**. Local dictation runs on
your device. Connecting and signing in are explicit; an outage keeps imports
queued and leaves saved reading and local controls available.

## Where the project stands

Yap targets Windows, macOS and Linux desktops. The [current status](docs/CURRENT-STATUS.md) records what works in each installer and which checks need hardware or an organization account. The [active queue](docs/plans/active/2026-10-02-yap-project-hill-climb.md) tracks unfinished work across the [roadmap](docs/roadmap/ROADMAP.md).

Start with WAV, MP3, FLAC, Ogg or a supported M4A/MP4 recording. Check the container and codec in the [format guide](PRODUCT.md#recording-formats).

## Get started

### Preview the interface

Use **Node 26.14 or newer in the 26.x LTS line** and **pnpm 12.25.1**. From the repository root:

```bash
cd desktop
pnpm install --frozen-lockfile
pnpm dev
```

Open the local address printed by Vite. This is a browser preview: recording,
native file access and organization sign-in need the desktop app. Inference needs
the corresponding model or configured server.

### Develop the desktop and server

For the native app, use the [desktop setup and package guide](desktop/README.md). For service configuration and tests, see [server development](server/README.md). The [managed Debian runbook](docs/runbooks/cloud-development.md) installs the locked toolchain and covers PostgreSQL, native and browser checks.

## Find your way around

| Area | What lives here |
| --- | --- |
| [`desktop/`](desktop/README.md) | The interface, native client and desktop tests |
| [`server/`](server/README.md) | Transcription and knowledge services, contracts and orchestration |
| `infra/` | Private-server deployment and service supervision |
| `verification/` | Development checks and release qualification |
| [`docs/`](docs/README.md) | Setup guides, architecture, decisions and evidence |

For the wider picture, read [Design](DESIGN.md), the
[current architecture](docs/architecture/CURRENT-ARCHITECTURE.md) and the
[Voice OS direction](docs/VOICE-OS-ARCHITECTURE.md). [Security](docs/security/SECURITY-POSTURE.md),
[third-party provenance](docs/provenance/THIRD-PARTY.md) and the
[changelog](CHANGELOG.md) have their own records.
