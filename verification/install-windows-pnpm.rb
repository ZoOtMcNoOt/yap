# Windows hosted runners include Ruby/Psych. Read the manager section of pnpm's
# lockfile before the project's JavaScript dependencies or cache are available.
require "digest"
require "json"
require "tmpdir"
require "yaml"

abort "Expected a Windows x64 runner" unless ENV.values_at("RUNNER_OS", "RUNNER_ARCH") == %w[Windows X64]
desktop = File.expand_path("../desktop", __dir__)
manager = JSON.parse(File.read(File.join(desktop, "package.json"))).fetch("packageManager")
version = manager[/\Apnpm@(\d+\.\d+\.\d+)\z/, 1] or abort "Expected an exact pnpm version"
lock = YAML.safe_load_file(File.join(desktop, "pnpm-lock.yaml"))
unless lock.dig("importers", ".", "packageManagerDependencies", "pnpm", "version") == version
  abort "The locked pnpm version differs from desktop/package.json"
end
integrity = lock.fetch("packages").fetch("@pnpm/exe.win32-x64@#{version}").fetch("resolution").fetch("integrity")

directory = Dir.mktmpdir("yap-pnpm-", ENV.fetch("RUNNER_TEMP"))
archive = File.join(directory, "pnpm.tgz")
url = "https://registry.npmjs.org/@pnpm/exe.win32-x64/-/exe.win32-x64-#{version}.tgz"
puts "Downloading the locked Windows x64 pnpm #{version}"
system("curl.exe", "--disable", "--fail", "--silent", "--show-error", "--connect-timeout", "10",
       "--max-time", "75", "--speed-limit", "1024", "--speed-time", "15", "--retry", "2",
       "--retry-all-errors", "--retry-max-time", "100", "--output", archive, url, exception: true)
abort "pnpm archive SHA-512 mismatch" unless "sha512-#{Digest::SHA512.file(archive).base64digest}" == integrity

# Redirect a single archive member to a filename we own.
binary = File.join(directory, "pnpm.exe")
File.open(binary, "wb", 0o755) do |output|
  system("tar.exe", "-xOf", archive, "package/pnpm.exe", out: output, exception: true)
end
File.delete(archive)
%w[pnpm pn pnpx pnx].each do |name|
  File.link(binary, File.join(directory, "#{name}.exe")) unless name == "pnpm"
  File.binwrite(File.join(directory, "#{name}.cmd"), %Q(@"%~dp0#{name}.exe" %*\r\n@exit /b %ERRORLEVEL%\r\n))
end

actual = IO.popen([ENV.fetch("ComSpec"), "/d", "/s", "/c", ".\\pnpm.cmd", "--version"], chdir: directory, &:read).strip
abort "The verified pnpm.cmd didn't report #{version}" unless $?.success? && actual == version

File.open(ENV.fetch("GITHUB_PATH"), "a:utf-8") { |file| file.puts directory }
File.open(ENV.fetch("GITHUB_ENV"), "a:utf-8") { |file| file.puts "PNPM_HOME=#{directory}" }
puts "Verified pnpm #{actual} for Windows x64"
