import { type Page } from "@playwright/test";
import { makeTestToneWav } from "./audio-fixture";

export const ordinarySpeakerUrl = `http://127.0.0.1:43123/media/${"c".repeat(64)}`;
export const verifiedSpeakerUrl = ordinarySpeakerUrl.replace("/media/", "/verified-media/");

declare global {
  interface Window { speakerPlaybackFixture: SpeakerPlaybackFixture }
}

type SpeakerPlaybackFixture = {
  check: "allow" | "hold" | "deny";
  release?: () => void;
  requests: string[];
};

export async function serveSpeakerWav(page: Page) {
  // Keep the reported media endpoint half a millisecond beyond the verified sample bound.
  const wav = Buffer.from(makeTestToneWav({ durationMs: 4000.5 }));
  await page.route("http://127.0.0.1:43123/**", async route => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? "");
    const start = Number(range?.[1] || 0);
    const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
    await route.fulfill({
      body: wav.subarray(start, end + 1), contentType: "audio/wav", status: range ? 206 : 200,
      headers: { "Accept-Ranges": "bytes", ...(range && { "Content-Range": `bytes ${start}-${end}/${wav.length}` }) },
    });
  });
  return wav.length;
}

export async function installSpeakerPlayback(page: Page, initialCheck: SpeakerPlaybackFixture["check"] = "allow") {
  const bytes = await serveSpeakerWav(page);
  await page.addInitScript(({ ordinary, verified, bytes, initialCheck }) => {
    const host = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } };
    const base = host.__TAURI_INTERNALS__.invoke;
    const state: SpeakerPlaybackFixture = { check: initialCheck, requests: [] };
    Object.assign(window, { speakerPlaybackFixture: state });
    host.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "history_catalog") {
        const catalog = await base(cmd, args) as { sessions: { name: string; sourcePath: string; outputPath: string; sessionId: string }[] };
        for (const entry of catalog.sessions) {
          const suffix = entry.sessionId === "restored-1" ? "1".repeat(32) : "2".repeat(32);
          entry.outputPath = entry.outputPath.replace(entry.sessionId, `job-${suffix}`);
          entry.sessionId = `s-${suffix}`;
          entry.name = entry.name.replace(".mp3", ".wav");
          entry.sourcePath = entry.sourcePath.replace(".mp3", ".wav");
        }
        return catalog;
      }
      if (cmd === "history_speaker_transcript") {
        const detail = await base(cmd, args) as { turns: { startMs: number; endMs: number }[] };
        if (detail.turns.length > 2) {
          detail.turns.forEach((turn, index) => {
            turn.startMs = index === detail.turns.length - 1 ? 4000 : index * 10 + 7;
            turn.endMs = turn.startMs + 10;
          });
        }
        return detail;
      }
      if (cmd === "restore_recording_playback_path") return {
        playbackPath: ordinary, byteLength: String(bytes), waveformEligible: true,
      };
      if (cmd === "history_speaker_playback_timeline") {
        const { identity, playbackPath, sourceResultSha256 } = args as {
          identity: { origin: string; outputPath: string; sessionId: string }; playbackPath: string; sourceResultSha256: string;
        };
        state.requests.push(playbackPath);
        if (state.check === "hold") await new Promise<void>(resolve => { state.release = () => { state.release = undefined; resolve(); }; });
        if (state.check === "deny" || identity.origin !== "remote" || identity.sessionId !== `s-${"1".repeat(32)}`
          || !identity.outputPath.includes(`\\job-${"1".repeat(32)}\\`) || sourceResultSha256 !== "a".repeat(64)
          || (playbackPath !== ordinary && playbackPath !== verified)) return null;
        return { sourceResultSha256, verifiedPlaybackPath: verified, durationSamples: 16_000 * 4 };
      }
      return base(cmd, args);
    };
  }, { ordinary: ordinarySpeakerUrl, verified: verifiedSpeakerUrl, bytes, initialCheck });
}

type PickerFixture = {
  result: "cancelled" | "mismatch" | "unavailable" | "ready" | "hold";
  prompts: unknown[];
  releases: string[];
  finish?: () => void;
  expired: boolean;
};

declare global {
  interface Window { speakerPickerFixture: PickerFixture }
}

export async function installSpeakerPicker(page: Page, format: "wav" | "flac" = "wav") {
  await serveSpeakerWav(page);
  await page.addInitScript((format) => {
    const host = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } };
    const base = host.__TAURI_INTERNALS__.invoke;
    const state: PickerFixture = { result: "cancelled", prompts: [], releases: [], expired: false };
    const grants = new Set<string>();
    Object.assign(window, { speakerPickerFixture: state });
    host.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "history_catalog") {
        const catalog = await base(cmd, args) as { sessions: { name: string; sourcePath: string }[] };
        for (const entry of catalog.sessions) {
          entry.name = entry.name.replace(".mp3", `.${format}`);
          entry.sourcePath = entry.sourcePath.replace(".mp3", `.${format}`);
        }
        return catalog;
      }
      if (cmd === "restore_recording_playback_path") return null;
      if (cmd === "history_speaker_transcript") {
        const detail = await base(cmd, args) as { sessionId: string };
        return { ...detail, playbackFileFormat: format, canChoosePlaybackFile: detail.sessionId === "restored-1" };
      }
      const input = args as { identity?: { sessionId: string }; sourceResultSha256?: string; playbackPath: string };
      if (cmd === "history_choose_original_playback") {
        state.prompts.push(args);
        const token = state.prompts.length.toString(16).padStart(64, "0");
        if (state.finish) return { status: "retryable" };
        if (state.result === "hold") {
          await new Promise<void>(resolve => { state.finish = resolve; });
          state.finish = undefined;
        } else if (state.result !== "ready") return { status: state.result };
        const path = `http://127.0.0.1:43123/verified-media/${token}`;
        grants.add(path);
        return { status: "ready", timeline: {
          verifiedPlaybackPath: path, sourceResultSha256: input.sourceResultSha256, durationSamples: 64000,
        } };
      }
      if (cmd === "history_speaker_playback_timeline") {
        if (!grants.has(input.playbackPath) || state.expired || input.identity?.sessionId !== "restored-1"
          || input.sourceResultSha256 !== "a".repeat(64)) return null;
        return { verifiedPlaybackPath: input.playbackPath, sourceResultSha256: input.sourceResultSha256, durationSamples: 64000 };
      }
      if (cmd === "release_recording_playback") {
        state.releases.push(input.playbackPath);
        grants.delete(input.playbackPath);
        return;
      }
      return base(cmd, args);
    };
  }, format);
}
