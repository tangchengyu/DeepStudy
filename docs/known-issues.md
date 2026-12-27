# 桌面端已知旧问题

这些问题在分层重构（基于 1.2.59）之前就存在。重构只移动代码，所以全部原样保留，留待单独修复。

- **已核实**：运行时复现过，或对照代码后结论明确。
- **读代码得出**：代码会导致这个结果，但还没有在界面上复现。修之前先复现。

位置写到函数或文件。建议一次修一个：先写出失败的测试，再改代码。修好后从本表删除。

## 优先修

| # | 问题 | 用户会看到什么 | 位置 | 状态 |
|---|---|---|---|---|
| 1 | 每日计划 AI 丢弃模型的回答，固定返回“API 验证成功。” | AI 对话显示空回复，并把用户原话切开当作任务加入 | `src/main/services/ai-client.js`（对话请求的返回值）、`renderer/features/planner-chat/planner-chat.js` | 已核实（对照代码） |
| 2 | 备注改动等待 500 毫秒才保存，关闭窗口时不会立即保存 | 刚输入就关窗，最后的改动丢失 | `renderer/long-tasks.js` 的 `saveDetailEdits` | 读代码得出 |
| 3 | 备注保存失败后不会自动重试，要等下一次编辑 | 只显示错误文字；此时关窗，改动丢失 | `renderer/long-tasks.js` 的 `flushDetailSave` | 读代码得出 |
| 4 | “完成长期任务”的反思记录依赖只在内存里的列表 | 同一天重启后，这些记录消失 | `renderer/features/reflections/reflections.js` 的 `completedLongReflectionTasks` | 读代码得出 |
| 5 | 每日计划的日期只在读取时确定 | 跨过午夜不重启，新任务记到前一天 | `renderer/features/daily-plan/daily-plan.js` | 读代码得出 |

## 一般

| # | 问题 | 用户会看到什么 | 位置 | 状态 |
|---|---|---|---|---|
| 6 | 等待保存之后 `event.currentTarget` 已为空 | 在详情页勾选完成时如果失败，没有提示，勾选框一直不可用 | `renderer/long-tasks.js` 的 `#task-detail-check` 监听 | 已核实（对照代码） |
| 7 | 移动到上下行时，失焦先重画了原来的行，列位置丢失 | 备注里按上下方向键，光标总跳到目标行的行首 | `renderer/features/long-tasks/notes-editor.js` 的 `moveMarkdownLineByKeyboard` | 已核实（运行） |
| 8 | 切换语言时重建了 `#volume-value`，白噪音模块仍指向旧元素 | 切换语言后，音量百分比不再更新 | `renderer/i18n.js`、`renderer/features/audio/white-noise.js` | 已核实（运行） |
| 9 | 专注完成后有 900 毫秒的等待，其间重置会再存一次 | 多出一条专注记录 | `renderer/features/focus/focus-mode.js` 的 `finish` | 读代码得出 |
| 10 | API 地址格式错误时直接抛出系统错误 | 显示英文 `Invalid URL` | `src/main/services/ai-base-url.js` | 已核实 |
| 11 | 从另一处删除 API 配置时，比较的是没有去掉空格的编号 | 编号带空格时，另一处的同一配置不会被删除；正常操作不会遇到 | `src/main/services/ai-settings-service.js` 的 `deleteApiProfileFromOtherScope` | 已核实 |
| 12 | 部分文字只有中文：删除确认、AI 助手的“已生成 N 项待确认变更”等 | 英文界面出现中文 | `renderer/features/long-tasks/task-board.js`、`ai-chat.js` | 读代码得出 |

## 工具、测试和无用代码

| # | 问题 | 位置 | 状态 |
|---|---|---|---|
| 13 | 打包脚本会强制结束所有名称含 `deepstudy` 的进程，包括正在使用的软件 | `scripts/pack.js` | 已核实 |
| 14 | 冒烟脚本过期：没有处理首次语言选择层，仍在找已移除的专注时长弹窗和旧的休息时长输入框 | `scripts/electron-smoke.js` | 已核实（运行） |
| 15 | 断言检查 `desktop-turnstile.js` 的加载顺序，但页面已不加载它，断言恒为真 | `test/desktop-sync-ui.test.js` | 已核实 |
| 16 | 每日计划快照 `dailyPlanSnapshot` 只写不读；`daily-plan:replace` 有监听但没有发送方 | `src/main/ipc/daily-plan.js`、`renderer/features/daily-plan/daily-plan.js` | 已核实 |
| 17 | 没有被调用的函数 `markdownToHTML`、`indentMarkdownLine` | `renderer/features/long-tasks/note-markdown.js`、`notes-editor.js` | 已核实 |

## 修复时注意

- 有些测试固定了现在的错误行为（例如第 7、11 条），修复时要一起改期望值。
- 第 2、3 条涉及保存与远端更新的先后顺序，改之前先看 `docs/architecture.md` 的“一次 IPC 调用”。
- 第 4、5 条涉及用户数据，不能改变已有的键名和格式。
