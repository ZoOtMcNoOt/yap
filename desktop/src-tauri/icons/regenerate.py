"""Render the checked-in desktop icon set from Yap's vector master."""

import shutil
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET

ICONS = Path(__file__).resolve().parent
DESKTOP = ICONS.parent.parent
MASTER = DESKTOP / "public" / "yap-mark.svg"


def stabilize_icns(path):
    data = path.read_bytes()
    if len(data) < 8 or data[:4] != b"icns" or int.from_bytes(data[4:8], "big") != len(data):
        raise ValueError("Invalid ICNS file header or length")

    chunks = []
    offset = 8
    while offset < len(data):
        if len(data) - offset < 8:
            raise ValueError("Truncated ICNS chunk header")
        length = int.from_bytes(data[offset + 4:offset + 8], "big")
        end = offset + length
        if length < 8 or end > len(data):
            raise ValueError("Invalid ICNS chunk length")
        chunks.append(data[offset:end])
        offset = end

    # The Tauri encoder emits the same icon chunks in varying order.
    path.write_bytes(data[:8] + b"".join(sorted(chunks)))


def main():
    pnpm = shutil.which("pnpm")
    if pnpm is None:
        raise SystemExit("Run with the repository's pnpm on PATH.")

    with tempfile.TemporaryDirectory() as directory:
        output = Path(directory)

        def render(source, *args):
            subprocess.run(
                [pnpm, "exec", "tauri", "icon", str(source), "--output", str(output), *args],
                cwd=DESKTOP,
                check=True,
            )

        render(MASTER)
        stabilize_icns(output / "icon.icns")
        desktop_names = ["32x32.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.ico", "icon.icns", "StoreLogo.png"]
        desktop_names.extend(f"Square{n}x{n}Logo.png" for n in (30, 44, 71, 89, 107, 142, 150, 284, 310))
        for name in desktop_names:
            shutil.copyfile(output / name, ICONS / name)
        shutil.copyfile(output / "32x32.png", DESKTOP / "public" / "favicon.png")
        shutil.copyfile(output / "icon.png", DESKTOP / "public" / "app-icon.png")

        # AppKit draws the mask at 18 points and supplies the menu bar foreground.
        ET.register_namespace("", "http://www.w3.org/2000/svg")
        tree = ET.parse(MASTER)
        root = tree.getroot()
        root.remove(root.find("*[@id='tile']"))
        root.set("viewBox", "7 4 50 50")
        for path in root.findall(".//*[@stroke]"):
            path.set("stroke", "#000")
        silhouette = output / "silhouette.svg"
        tree.write(silhouette, encoding="utf-8")
        render(silhouette, "--png", "36")
        shutil.copyfile(output / "36x36.png", ICONS / "tray-template.png")


if __name__ == "__main__":
    main()
