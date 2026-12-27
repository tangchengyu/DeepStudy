const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const renderer = path.resolve(__dirname, "..", "renderer");
const scriptsOf = (page) => [...fs.readFileSync(path.join(renderer, page), "utf8").matchAll(/<script src="([^"]+)"/g)].map(([, src]) => src);
const modulesOf = (page) => scriptsOf(page).filter((src) => /^(shared|features)\//.test(src));
const PAGES = ["index.html", "long-tasks.html"];
const ENTRY = { "index.html": "app.js", "long-tasks.html": "long-tasks.js" };
const LEAST_NAMES = { "index.html": 30, "long-tasks.html": 30 };
const isLongTaskModule = (src) => src.startsWith("features/long-tasks/");

test("each page loads its modules exactly once, before the scripts that start the page", () => {
  const onDisk = ["shared", "features"].flatMap((folder) => fs.readdirSync(path.join(renderer, folder), { recursive: true })
    .filter((file) => file.endsWith(".js")).map((file) => `${folder}/${file.replaceAll("\\", "/")}`)).sort();
  assert.deepEqual(modulesOf("index.html").sort(), onDisk.filter((src) => !isLongTaskModule(src)));
  assert.deepEqual(modulesOf("long-tasks.html").sort(), onDisk.filter((src) => isLongTaskModule(src) || src === "shared/locale-format.js"));
  for (const page of PAGES) {
    const scripts = scriptsOf(page);
    for (const src of modulesOf(page)) assert.ok(scripts.indexOf(src) < scripts.indexOf("i18n.js"), src);
    assert.ok(scripts.indexOf(ENTRY[page]) > scripts.indexOf("i18n.js"), page);
    for (const src of scripts) assert.ok(fs.existsSync(path.join(renderer, src)), src);
  }
});

// Several scripts may let a reply of the main process in between them. Startup must therefore
// happen in app.js or long-tasks.js alone; a module that touches the page while loading would
// bring that race in.
test("page modules only define things when they load, and never overwrite each other", () => {
  for (const page of PAGES) {
    const context = vm.createContext({});
    const owners = new Map();
    for (const src of modulesOf(page)) {
      const code = fs.readFileSync(path.join(renderer, src), "utf8");
      vm.runInContext(code, context, { filename: src });
      for (const [, name] of code.matchAll(/^(?:async )?(?:function|const|let) ([\w$]+)/gm)) {
        assert.equal(owners.get(name), undefined, `${name} is defined in ${owners.get(name)} and ${src}`);
        owners.set(name, src);
      }
    }
    assert.ok(owners.size > LEAST_NAMES[page], page);
  }
});
