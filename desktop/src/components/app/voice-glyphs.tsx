import type { ReactNode } from "react";

type IconProps = { className?: string };

function VoiceGlyph({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      focusable="false"
      height="24"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.75"
      viewBox="0 0 24 24"
      width="24"
    >
      {children}
    </svg>
  );
}

export function RecordingFileIcon({ className }: IconProps) {
  return (
    <VoiceGlyph className={className}>
      <path d="M5 4.5A2 2 0 0 1 7 2.5h7l5.5 5.5v11.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2Z" />
      <path d="M13.5 3v5.5h5.5M8 15h1l2-4.5 2.5 7L15 15h2" fill="none" />
    </VoiceGlyph>
  );
}

export function LocalDictationIcon({ className }: IconProps) {
  return (
    <VoiceGlyph className={className}>
      <rect x="7.5" y="2.5" width="7" height="12" rx="3.5" />
      <path d="M4 11a7 7 0 0 0 14 0m-7 7v3h8" fill="none" />
    </VoiceGlyph>
  );
}
