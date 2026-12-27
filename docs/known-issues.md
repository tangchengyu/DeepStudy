# 桌面端已知旧问题

分层重构（基于 1.2.59）时记录的 17 个旧问题已经修好，只剩第 12 条的一部分。编号不重排，新问题从 18 开始。

- **已核实**：运行时复现过，或对照代码后结论明确。
- **读代码得出**：代码会导致这个结果，但还没有在界面上复现。修之前先复现。

位置写到函数或文件。建议一次修一个：先写出失败的测试，再改代码。修好后从本表删除。

| # | 问题 | 用户会看到什么 | 位置 | 状态 |
|---|---|---|---|---|
| 12 | 部分文字仍然只有中文：账号同步面板、主进程返回的错误和提示、按钮的悬停说明和读屏文字、呼吸练习的字幕（与中文语音同步）、导出的 TXT 标题和文件名 | 英文界面出现中文 | `renderer/sync-enrollment-ui.js`、`src/main/services/`、`renderer/index.html`、`renderer/long-tasks.html`、`renderer/assets/audio/breathing_cues.json`、`renderer/features/reflections/reflections.js` | 已核实（运行） |

## 修复时注意

- 涉及保存与远端更新先后顺序的改动，先看 `docs/architecture.md` 的“一次 IPC 调用”。
- 涉及用户数据的改动，不能改变已有的键名和格式。反思里的“【今日已完成任务（自动同步）】”和“已完成：”是存储格式的一部分，不能翻译。
- 页面代码里给用户看的文字写进 `renderer/i18n.js`，用 `tr()` 读取。切换语言时要重画的内容登记在 `renderer/app.js` 的 `refreshLocaleSensitiveViews`。
