const test = require("node:test");
const assert = require("node:assert/strict");
const { openIndexPage, openLongTasksPage, longTask } = require("./helpers/pages");

const HAN = /[\u4e00-\u9fff]/;
const english = (options = {}) => ({
  ...options,
  storage: { "deepstudy.language.v1": "en-US", ...options.storage },
  replies: { getAppPreferences: () => ({ language: "en-US" }), saveAppPreferences: (next) => next, ...options.replies },
});

/** Every text, tooltip, reader label and placeholder under an element, with the place it stands. */
function texts(root) {
  const found = [];
  const visit = (node, where) => {
    for (const child of node.childNodes || []) {
      if (child.nodeType === 3) {
        if (child.textContent.trim()) found.push(`${where}: ${child.textContent.trim().replace(/\s+/g, " ")}`);
        continue;
      }
      if (["SCRIPT", "STYLE"].includes(child.tagName)) continue;
      const place = child.id ? `#${child.id}` : `${where} ${child.className || child.tagName}`;
      for (const name of ["title", "aria-label", "placeholder", "alt"]) {
        const value = child.getAttribute(name) || (name === "aria-label" ? "" : child[name]);
        if (value) found.push(`${place}[${name}]: ${value}`);
      }
      visit(child, place);
    }
  };
  visit(root, "");
  return found;
}
// The name of a language is written in that language. The tutorial is filled in when it starts.
const chineseIn = (root) => texts(root).filter((text) => HAN.test(text) && !text.endsWith("中文（简体）") && !text.includes("tutorial-"));

test("both windows have no Chinese text, tooltip or reader label in English", async () => {
  const main = await openIndexPage(english());
  await main.advance(100);
  assert.deepEqual(chineseIn(main.document.body), []);
  const reminder = { kind: "none", at: null, time: "09:00", weekdays: [], enabled: false, lastTriggeredAt: null };
  const board = await openLongTasksPage(english({ tasks: [longTask("a", { title: "x", reminder })] }));
  await board.click(".long-task-card .long-card-main");
  assert.deepEqual(chineseIn(board.document.body), []);
  assert.equal(board.document.title, "Long Task Board");
});

test("the open view of the long-task window follows a language switch", async () => {
  const reminder = { kind: "weekly", at: null, time: "09:00", weekdays: [1, 3], enabled: true, lastTriggeredAt: null };
  const page = await openLongTasksPage({ tasks: [longTask("a", { title: "x", notes: "n", reminder })] });
  // The other views are drawn again when they open.
  const open = () => ["#quadrant-board-view", "#quadrant-list-view", "#task-detail-view"].map(page.$).find((view) => !view.hidden);
  const read = () => texts(open());
  const follows = async (view) => {
    const before = read();
    await page.emit("onAppPreferencesChanged", { language: "en-US" });
    assert.deepEqual(chineseIn(open()), [], view);
    await page.emit("onAppPreferencesChanged", { language: "zh-CN" });
    assert.deepEqual(read(), before, view);
  };
  await follows("board");
  await page.click('[data-open-quadrant="important-urgent"]');
  await follows("quadrant");
  await page.click("#quadrant-view-list .long-card-main");
  await follows("task");
  await page.type("#task-detail-title", "y");
  await page.advance(600);
  assert.equal(page.text("#task-detail-save-status"), "已自动保存");
  await follows("saved task");
  await page.type("#task-detail-title", " ");
  await follows("task without a name");
  assert.equal(page.$("#task-detail-title").value, " ");
});

test("a language switch keeps the note being written", async () => {
  const page = await openLongTasksPage({ tasks: [longTask("a", { title: "x", notes: "n" })] });
  await page.click(".long-task-card .long-card-main");
  const line = page.$("#task-detail-notes .markdown-line");
  await page.type("#task-detail-title", "半句");
  await page.emit("onAppPreferencesChanged", { language: "en-US" });
  assert.equal(page.$("#task-detail-title").value, "半句");
  assert.equal(page.$("#task-detail-notes .markdown-line"), line);
  await page.advance(600);
  assert.equal(page.callsTo("saveLongTask").at(-1)[0].title, "半句");
});

test("the tutorial is English from the first step to the last", async () => {
  const page = await openIndexPage(english());
  await page.click("#settings-open-tutorial");
  const layer = page.$(".tutorial-layer");
  page.$("#main-area").scrollTo = () => {};
  let steps = 0;
  while (!layer.hidden && steps < 60) {
    await page.advance(500);
    assert.deepEqual(texts(layer).filter((text) => HAN.test(text)), []);
    await page.click(".tutorial-next");
    steps += 1;
  }
  assert.ok(steps > 5 && layer.hidden, `${steps} steps`);
});

test("switching to English and back restores every Chinese text", async () => {
  const page = await openIndexPage({ replies: { saveAppPreferences: (next) => next } });
  await page.advance(100);
  // The open settings section and the "saved" line say what was just done.
  const read = () => texts(page.document.body).filter((text) => !/^#planner-settings-(title|status):/.test(text));
  const before = read();
  await page.choose("#app-language-select", "en-US");
  assert.deepEqual(chineseIn(page.document.body).filter((text) => !text.startsWith("#app-language")), []);
  await page.choose("#app-language-select", "zh-CN");
  const after = read();
  assert.deepEqual(after.filter((text) => !before.includes(text)), []);
  assert.deepEqual(before.filter((text) => !after.includes(text)), []);
});

test("the account panel is English before and after signing in", async () => {
  let status = { signedIn: false, credentialStorage: { warning: "登录令牌仅保留在本次运行的内存中，退出软件后需要重新登录。" } };
  const conflict = { id: "c1", entityType: "plan", entityId: "p1", local: { payload: { title: "a" }, revision: 1 }, remote: { payload: { title: "b" }, revision: 2 } };
  const page = await openIndexPage(english({ replies: {
    syncStatus: () => status,
    syncSession: () => ({ user: { username: "ann" } }),
    syncConfig: () => ({ turnstileSiteKey: "site", minimumPasswordLength: 12 }),
    syncTurnstileVerify: () => { throw new Error("人机验证已超时，请重新打开浏览器验证。"); },
    syncImportProgress: () => ({ importId: "i", snapshot: { records: [] }, counts: { local: 3, cloud: 2, additions: 1 }, deferredRecords: 4 }),
    syncConflicts: () => ({ conflicts: [conflict] }),
    syncRestoreBackup: () => { throw new Error("备份编号与清单不匹配。"); },
    confirm: () => false,
  } }));
  const panel = () => chineseIn(page.$("#sync-modal"));
  await page.click("#sync-account-open");
  assert.deepEqual(panel(), []);
  assert.equal(page.text("#sync-status"), "You are not signed in. Your sign-in is kept in memory only. You will need to sign in again after quitting the app.");
  assert.match(page.text("#sync-password-rule"), /^Password must have 12-128 characters/);
  await page.click("#sync-sign-in");
  assert.equal(page.text("#sync-status"), "The username must be 3-30 letters, digits, dots or underscores.");
  await page.click("#sync-turnstile-open");
  await page.settle();
  assert.equal(page.text("#sync-status"), "Verification timed out. Open the browser verification again.");
  assert.deepEqual(panel(), []);

  status = { signedIn: true, enrollmentComplete: false };
  await page.click("#sync-account-open");
  assert.equal(page.text("#sync-status"), "Signed in as ann. Complete the first sync of your local data.");
  await page.click("#sync-import-preview");
  await page.settle();
  assert.match(page.text("#sync-preview-result"), /^Records on this device: 3; in your account: 2; to upload: 1; .+first sync: 4\.$/);
  assert.equal(page.text("#sync-import-confirm"), "Confirm Merge and Sync");
  assert.deepEqual(panel(), []);

  await page.click("#sync-conflicts");
  await page.settle();
  assert.match(page.text("#sync-conflict-list"), /Local VersionCloud Version.*Sync information that differs \(1\).*Keep Cloud.*Keep Local/);
  await page.click("#sync-conflicts-keep-remote");
  assert.match(page.callsTo("confirm")[0][0], /^Keeping all cloud versions discards local changes/);
  page.$("#sync-backup-id").value = "b1";
  await page.click("#sync-backup-restore");
  await page.settle();
  assert.equal(page.text("#sync-status"), "The backup ID does not match its manifest.");
  assert.deepEqual(panel(), []);
  assert.deepEqual(chineseIn(page.$("#sync-account-open")), []);
});

test("breathing captions are English although the voice is Chinese", async () => {
  const page = await openIndexPage(english());
  await page.click('.mode-tab[data-mode="rest"]');
  await page.click('.breathing-btn[data-kind="box"]');
  await page.advance(100);
  assert.equal(page.text("#breathing-label"), "Belly breathing");
  assert.equal(page.text("#breathing-count"), "Synced with the voice · Round 1 / 3");
  page.$("#audio-breathing").currentTime = 5;
  await page.advance(50);
  assert.equal(page.text("#breathing-label"), "Follow the breath 3s");
  await page.click('.breathing-btn[data-kind="wim"]');
  page.$("#audio-wim").currentTime = 32.3;
  await page.advance(50);
  assert.match(page.text("#breathing-label"), /^2[2-5]$/);
});

test("completed tasks are read, edited and exported in English but stored in the shared format", async () => {
  const item = { id: "r1", date: "2026-09-19", kind: "completed-task-summary", content: "已完成：写论文\n已完成：Read", updatedAt: 1, sourceTaskIds: ["1", "2"] };
  const page = await openIndexPage(english({ storage: { "mytimer.dailyReflection.v1": [item], "mytimer.dailyPlan.v2": [] } }));
  await page.advance(100);
  const stored = () => page.stored("mytimer.dailyReflection.v1").map((entry) => entry.content).join("|");
  const original = stored();
  await page.click("#reflection-export");
  const [saved] = page.callsTo("saveFile").at(-1) || [{}];
  assert.equal(saved.defaultName, "Focus Reflections_2026-09-20.txt");
  assert.match(saved.content, /^Daily Focus Reflections \(Full History\)\r\n/);
  assert.doesNotMatch(saved.content, /已完成|【/);
  assert.equal(original, item.content);
  assert.match(page.text("#reflection-list"), /Completed: 写论文 Completed: Read/);
  await page.click('#reflection-list [data-action="edit"]');
  assert.equal(page.$("#reflection-input").value, "Completed: 写论文\nCompleted: Read");
  await page.click("#reflection-save");
  assert.equal(stored(), original);
});
