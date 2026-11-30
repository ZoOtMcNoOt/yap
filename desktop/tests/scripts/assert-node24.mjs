const [major, minor, patch] = process.versions.node.split(".").map(Number);

if (major !== 24 || minor < 22 || (minor === 22 && patch < 1)) {
  console.error(
    `Yap desktop requires Node 24 LTS, version 24.22.1 or newer. Current runtime is ${process.version}. ` +
      "Switch to the version in ../.node-version before running desktop scripts.",
  );
  process.exit(1);
}
