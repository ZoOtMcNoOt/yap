export const acceptedFormats =
  "16-bit PCM WAV, MP3, FLAC, Ogg Vorbis/FLAC/Opus (.ogg, .oga, .opus) and M4A/MP4 (AAC-LC)";

export function basename(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}
