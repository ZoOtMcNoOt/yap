export const acceptedFormats =
  "16-bit PCM WAV, MP3, FLAC, Ogg Vorbis/FLAC and M4A/MP4 (AAC-LC)";

export function basename(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}
