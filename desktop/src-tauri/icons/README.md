# Yap icons

Grant McNatt owns Yap’s original **Spoken lines** mark. Two voice contours settle into lines of different lengths like a transcribed phrase. The upper line is paper white, the lower line is mint, and the tile uses Yap’s primary violet. Both contours remain recognizable in a single ink. [Vector master](../../public/yap-mark.svg)

After installing the locked desktop dependencies, run `python desktop/src-tauri/icons/regenerate.py` from the repository root. The script runs the project’s Tauri CLI and puts its ICNS chunks in a stable order so repeated runs produce the same bytes. It updates the existing desktop PNG sizes, ICO and ICNS, the web app icon and favicon, and a 36 px alpha mask for the macOS menu bar. The mask comes from the same two paths with the tile removed. The web and Windows tray use the full-color mark. [Generator](regenerate.py)

The **Recording file** and **Local dictation** glyphs belong to the task controls. They use a 24-unit canvas, 1.75-unit strokes, round caps and joins, and inherited foreground color. The small pulse inside the folded page identifies recorded audio. The microphone’s stand extends into a written line to distinguish the local dictation route. Their accompanying control labels provide their accessible names. [Task glyphs](../../src/components/app/voice-glyphs.tsx)
