// The note editor of the long task page: every line is shown as Markdown until it is edited.
const test = require("node:test");
const assert = require("node:assert/strict");
const { longTask, openLongTasksPage } = require("./helpers/pages");

/** Opens the details of one task. Points on the page are (character, 10 * line). */
async function openNotes(notes, options = {}) {
  const page = await openLongTasksPage({ tasks: [longTask("a", { notes }), longTask("b", { notes: "乙" })], ...options });
  await page.click('[data-id="a"] .long-task-title-button');
  const lines = () => page.$$("#task-detail-notes .markdown-line");
  const place = (element, offset) => {
    const walker = page.document.createTreeWalker(element);
    let left = offset;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (left <= node.data.length) return { offsetNode: node, offset: left };
      left -= node.data.length;
    }
    return { offsetNode: element, offset: element.childNodes.length };
  };
  page.document.elementFromPoint = (x, y) => lines()[Math.floor(y / 10)] || null;
  page.document.caretPositionFromPoint = (x, y) => place(lines()[Math.floor(y / 10)], x);
  const at = (line, character) => ({ button: 0, clientX: character, clientY: line * 10 });
  const editing = () => page.$$("#task-detail-notes .markdown-line.editing");
  return Object.assign(page, {
    lines, editing,
    raw: () => lines().map((line) => (line.classList.contains("editing") ? line.textContent : line.dataset.raw)),
    caret: () => { const range = page.window.getSelection().getRangeAt(0); return [lines().findIndex((line) => line.contains(range.startContainer)), range.startOffset]; },
    /** A click with the mouse, which starts editing at that character. */
    async edit(line, character) {
      await page.fire(lines()[line], "mousedown", at(line, character));
      await page.fire(lines()[line], "mouseup", at(line, character));
      await page.fire(lines()[line], "click", at(line, character));
      await page.advance(20);
      assert.equal(editing()[0], lines()[line]);
    },
    async dragSelect(from, to) {
      await page.fire(lines()[from[0]], "mousedown", at(...from));
      await page.fire(page.document.body, "mousemove", at(...to));
      await page.fire(page.document.body, "mouseup", at(...to));
      await page.advance(20);
    },
    press: (key, init = {}) => page.key(editing()[0] || page.$("#task-detail-notes"), { key, ...init }),
    async saved() { await page.advance(500); return page.storedTasks()[0].notes; },
  });
}
const clipboard = (text = "", files = []) => ({ text, files, items: [], types: files.length ? ["Files"] : [], getData() { return this.text; }, setData(type, value) { this.text = value; } });
const image = (name = "a.png", fields = {}) => ({ name, type: "image/png", size: 4, arrayBuffer: async () => new ArrayBuffer(4), ...fields });
const IMAGE_LINE = "![粘贴的图片](deepstudy-image://i1.png)";

test("lines are shown as Markdown with their text made safe", async () => {
  const page = await openNotes("# 大\n### 小\n- 项\n3. 三\n**粗** *斜* `码` <i>\n    缩进\n\n![x](https://evil.test/a.png)");
  assert.deepEqual(page.lines().map((line) => line.innerHTML), [
    "<h1>大</h1>", "<h3>小</h3>", "<ul><li>项</li></ul>", '<ol start="3"><li>三</li></ol>',
    "<p><strong>粗</strong> <em>斜</em> <code>码</code> &lt;i&gt;</p>", "<p>缩进</p>", "<br>", "<p>![x](https://evil.test/a.png)</p>",
  ]);
  assert.deepEqual(page.lines().map((line) => line.style["--note-line-indent"]).slice(4, 6), ["0rem", "3.2rem"]);
});

test("a click edits the source of a line at the clicked character, blur saves it", async () => {
  const page = await openNotes("## 标题\n第二行");
  await page.edit(0, 1);
  assert.deepEqual([page.editing()[0].textContent, page.editing()[0].contentEditable, page.caret()], ["## 标题", "true", [0, 4]]);
  page.editing()[0].textContent = "## 新\u00a0标题";
  page.editing()[0].blur();
  await page.settle();
  assert.equal(page.lines()[0].innerHTML, "<h2>新 标题</h2>");
  assert.equal(await page.saved(), "## 新 标题\n第二行");
});

test("typing saves the note while the line stays open", async () => {
  const page = await openNotes("一\n二");
  await page.edit(1, 1);
  page.editing()[0].textContent = "二二";
  await page.fire(page.editing()[0], "input");
  assert.equal(await page.saved(), "一\n二二");
  assert.equal(page.editing().length, 1);
});

test("Enter splits a line, Backspace at its start joins it again and Ctrl+Z undoes both", async () => {
  const page = await openNotes("你好世界");
  await page.edit(0, 2);
  await page.press("Enter");
  await page.advance(20);
  assert.deepEqual([page.raw(), page.caret()], [["你好", "世界"], [1, 0]]);
  assert.equal(await page.saved(), "你好\n世界");
  await page.press("Backspace");
  await page.advance(20);
  assert.deepEqual([page.raw(), page.caret()], [["你好世界"], [0, 2]]);
  await page.press("z", { ctrlKey: true });
  assert.deepEqual(page.raw(), ["你好", "世界"]);
  await page.press("z", { ctrlKey: true });
  assert.deepEqual(page.raw(), ["你好世界"]);
  assert.equal((await page.press("z", { ctrlKey: true })).defaultPrevented, true);
  assert.equal(await page.saved(), "你好世界");
});

// Leaving a line redraws it, which moves the caret to its start before the column is read.
test("the arrow keys move between lines and put the caret at the start", async () => {
  const page = await openNotes("一二三\n四五六");
  await page.edit(0, 2);
  assert.equal((await page.press("ArrowUp")).defaultPrevented, false);
  await page.press("ArrowDown");
  await page.advance(20);
  assert.deepEqual(page.caret(), [1, 0]);
  assert.equal((await page.press("ArrowUp", { shiftKey: true })).defaultPrevented, false);
  await page.press("ArrowUp");
  assert.equal(page.editing()[0], page.lines()[0]);
});

test("Tab indents the open line and Shift+Tab takes it back", async () => {
  const page = await openNotes("一\n二");
  await page.edit(1, 1);
  await page.press("Tab");
  assert.deepEqual(page.raw(), ["一", "  二"]);
  await page.press("Tab", { shiftKey: true });
  assert.deepEqual(page.raw(), ["一", "二"]);
});

test("a selection across lines is marked, copied, replaced and indented", async () => {
  const page = await openNotes("一二三\n四五六\n七八九");
  await page.dragSelect([0, 1], [2, 2]);
  assert.deepEqual(page.lines().map((line) => line.className), ["markdown-line selected partial-selected", "markdown-line selected", "markdown-line selected partial-selected"]);
  const copied = clipboard();
  assert.equal((await page.fire(page.document.body, "copy", { clipboardData: copied })).defaultPrevented, true);
  assert.equal(copied.text, "二三四五六七八");
  await page.press("Tab");
  assert.deepEqual(page.raw(), ["  一二三", "  四五六", "  七八九"]);
  await page.press("z", { ctrlKey: true });
  await page.dragSelect([2, 1], [0, 2]);
  await page.press("X");
  await page.advance(20);
  assert.deepEqual([page.raw(), page.caret()], [["一二X八九"], [0, 3]]);
  await page.press("z", { ctrlKey: true });
  assert.equal(await page.saved(), "一二三\n四五六\n七八九");
});

test("Backspace, Enter, cut and paste work on a selection", async () => {
  for (const [act, expected] of [
    [(page) => page.press("Backspace"), ["一六"]],
    [(page) => page.press("Enter"), ["一", "六"]],
    [(page) => page.fire("#task-detail-notes", "cut", { clipboardData: clipboard() }), ["一六"]],
    [(page) => page.fire("#task-detail-notes", "paste", { clipboardData: clipboard("甲\r\n乙") }), ["一甲", "乙六"]],
  ]) {
    const page = await openNotes("一二三\n四五六");
    await page.dragSelect([0, 1], [1, 2]);
    assert.equal((await act(page)).defaultPrevented, true);
    assert.deepEqual(page.raw(), expected);
    assert.equal(await page.saved(), expected.join("\n"));
  }
});

test("pasted text goes to the caret and keeps its lines", async () => {
  const page = await openNotes("前后");
  await page.edit(0, 1);
  await page.fire(page.editing()[0], "paste", { clipboardData: clipboard("甲\n乙") });
  await page.advance(20);
  assert.deepEqual([page.raw(), page.caret()], [["前甲", "乙后"], [1, 1]]);
  assert.equal(await page.saved(), "前甲\n乙后");
});

test("pasted and dropped images are stored and shown", async () => {
  let next = 0;
  const page = await openNotes("前后", { replies: { saveLongTaskImage: () => ({ id: `i${next += 1}.png` }), readLongTaskImage: () => ({ buffer: new ArrayBuffer(2), type: "image/png" }) } });
  await page.edit(0, 1);
  await page.fire(page.editing()[0], "paste", { clipboardData: clipboard("", [image()]) });
  assert.deepEqual(page.raw(), ["前", IMAGE_LINE, "后"]);
  assert.deepEqual(page.callsTo("saveLongTaskImage")[0][0].name, "a.png");
  await new Promise((done) => setImmediate(done));
  assert.match(page.$('img[data-local-image="i1.png"]').src, /^blob:/);
  const dataTransfer = clipboard("", [image("b.png", { type: "" })]);
  await page.fire("#task-detail-notes", "dragover", { dataTransfer });
  assert.ok(page.$("#task-detail-notes").classList.contains("image-drop-active"));
  await page.fire("#task-detail-notes", "drop", { dataTransfer, clientX: 0, clientY: 20 });
  assert.ok(!page.$("#task-detail-notes").classList.contains("image-drop-active"));
  assert.equal(await page.saved(), `前\n${IMAGE_LINE}\n后\n${IMAGE_LINE.replace("i1", "i2")}`);
});

test("files that are not images, or are too large, are refused", async () => {
  const page = await openNotes("一");
  await page.fire("#task-detail-notes", "paste", { clipboardData: clipboard("", [image(), image("a.pdf", { type: "application/pdf" })]) });
  await page.fire("#task-detail-notes", "drop", { dataTransfer: clipboard("", [image("a.txt", { type: "text/plain" })]) });
  await page.fire("#task-detail-notes", "drop", { dataTransfer: clipboard("", [image("a.png", { size: 16 * 1024 * 1024 + 1 })]), clientX: 0, clientY: 0 });
  assert.equal(page.callsTo("alert").length, 3);
  assert.equal(page.callsTo("saveLongTaskImage").length, 0);
  assert.deepEqual(page.raw(), ["一"]);
});

test("images that cannot be inserted any more are removed again", async () => {
  const waiting = [];
  const page = await openNotes("一", { replies: { saveLongTaskImage: ({ name }) => new Promise((resolve, reject) => waiting.push({ name, resolve, reject })) } });
  const drop = (...files) => page.fire("#task-detail-notes", "drop", { dataTransfer: clipboard("", files), clientX: 0, clientY: 0 });
  await drop(image("1.png"), image("2.png"));
  waiting[0].resolve({ id: "ok.png" });
  waiting[1].reject(new Error("满了"));
  await page.settle();
  assert.deepEqual([page.callsTo("discardLongTaskImage"), page.callsTo("alert").length], [[["ok.png"]], 1]);
  await drop(image("3.png"));
  await page.click("#task-detail-back");
  waiting[2].resolve({ id: "late.png" });
  await page.settle();
  assert.deepEqual(page.callsTo("discardLongTaskImage").at(-1), ["late.png"]);
  assert.equal(page.storedTasks()[0].notes, "一");
});

test("an Obsidian image path is imported, or marked when that fails", async () => {
  const page = await openNotes("![[C:\\图\\a.png]]\n![[D:/b.jpg]]", { replies: { importLongTaskImage: (source) => { if (source.startsWith("D")) throw new Error("没有"); return { id: "i1.png" }; }, readLongTaskImage: () => { throw new Error("图片丢失"); } } });
  assert.deepEqual(page.callsTo("importLongTaskImage"), [["C:\\图\\a.png"], ["D:/b.jpg"]]);
  assert.ok(page.lines()[1].querySelector(".markdown-image-error"));
  const shown = page.$('img[data-local-image="i1.png"]');
  assert.deepEqual([shown.alt, shown.classList.contains("load-error")], ["图片丢失", true]);
  assert.equal(await page.saved(), `${IMAGE_LINE}\n![[D:/b.jpg]]`);
});

test("an open line survives an update from elsewhere", async () => {
  const page = await openNotes("一");
  await page.edit(0, 1);
  page.editing()[0].textContent = "一，还在写";
  await page.fire(page.editing()[0], "input");
  await page.receive(page.storedTasks().map((task) => ({ ...task, notes: "另一台设备" })));
  assert.deepEqual([page.raw(), page.editing().length], [["一，还在写"], 1]);
  assert.equal(await page.saved(), "一，还在写");
});
