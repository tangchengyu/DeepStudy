// Programs of an earlier build that would keep files in dist/ locked.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

/**
 * Whether a program runs from the project's dist/ folder or is the packer the project installed.
 * The installed app and programs of other projects never match.
 * @param {{ Path?: string | null }} running
 * @param {string} projectRoot
 */
function isBuildLeftover(running, projectRoot) {
  if (!running?.Path) return false;
  const relative = path.relative(projectRoot, running.Path);
  if (!relative || path.isAbsolute(relative)) return false;
  const [folder, name] = relative.split(path.sep);
  return folder === "dist" || (folder === "node_modules" && name === "7zip-bin");
}

/** Stops the leftovers. Windows only; a failure is ignored, the build then reports the locked file. */
function stopBuildLeftovers(projectRoot) {
  if (process.platform !== "win32") return;
  const command = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-Process | Where-Object Path | Select-Object Id, Path)";
  const { stdout } = spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8", timeout: 20000, maxBuffer: 16 * 1024 * 1024 });
  let running = [];
  try { running = JSON.parse(stdout); } catch { return; }
  for (const { Id, Path } of running) {
    if (!isBuildLeftover({ Path }, projectRoot)) continue;
    try { process.kill(Id); } catch { /* It has ended in the meantime. */ }
  }
}

module.exports = { isBuildLeftover, stopBuildLeftovers };
