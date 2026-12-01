import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const minimum = readFileSync(new URL("../.node-version", import.meta.url), "utf8").trim();
const [requiredMajor, requiredMinor, requiredPatch] = minimum.split(".").map(Number);

export function supportsDesktopNode(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const [major, minor, patch] = version.split(".").map(Number);
  return major === requiredMajor
    && (minor > requiredMinor || (minor === requiredMinor && patch >= requiredPatch));
}

const isEntryPoint = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isEntryPoint && !supportsDesktopNode(process.versions.node)) {
  console.error(`Yap desktop requires Node ${minimum} or newer in the ${requiredMajor}.x LTS line. Current runtime is ${process.version}.`);
  process.exitCode = 1;
}
