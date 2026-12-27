const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..", "..");
// A checkout on Windows may have CRLF line ends. The checks look for LF.
const read = (...segments) => fs.readFileSync(path.join(root, ...segments), "utf8").replaceAll("\r\n", "\n");

/** Source of one main-process module, e.g. mainModule("services", "ai-client.js"). */
const mainModule = (...segments) => read("src", "main", ...segments);

/** main.js followed by every module under src/, for checks that must hold everywhere. */
function wholeMainProcess() {
  const files = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((file) => file.endsWith(".js")).sort();
  return [read("main.js"), ...files.map((file) => read("src", file))].join("\n");
}

/** Source of one page module, e.g. rendererModule("features", "focus", "focus-mode.js"). */
const rendererModule = (...segments) => read("renderer", ...segments);

function wholePage(page, entry) {
  const scripts = [...read("renderer", page).matchAll(/<script src="([^"]+)"/g)].map(([, src]) => src);
  if (!scripts.includes(entry)) throw new Error(`${page} does not load ${entry}`);
  return scripts.map((src) => read("renderer", src)).join("\n");
}
/** Every script renderer/index.html loads, in order, for checks that must hold everywhere. */
const wholeMainPage = () => wholePage("index.html", "app.js");
/** The same for renderer/long-tasks.html. */
const wholeLongTaskPage = () => wholePage("long-tasks.html", "long-tasks.js");

/** Text from start up to end. Throws when either marker is missing, so a check cannot pass on empty text. */
function sliceBetween(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`Marker not found: ${from < 0 ? start : end}`);
  return source.slice(from, to);
}

module.exports = { mainModule, rendererModule, sliceBetween, wholeLongTaskPage, wholeMainPage, wholeMainProcess };
