# DeepStudy 桌面端架构

本文说明桌面端代码放在哪里、谁可以依赖谁、一次 IPC 调用怎样经过各层，以及新功能该加在哪里。
范围是 `main.js`、`preload.js`、`src/main/`、`renderer/`，不含手机端、同步网关和其他子项目。

桌面端用 Electron 和普通 JavaScript 编写，没有框架、打包工具和 TypeScript。

## 目录职责

### 主进程

| 位置 | 职责 | 不做什么 |
|---|---|---|
| `main.js` | 决定数据目录和启动顺序，创建各模块并把依赖传进去 | 不写业务规则 |
| `src/main/ipc/` | 接收页面的调用，转给服务，原样返回结果 | 不读写文件，不写业务规则 |
| `src/main/services/` | 业务规则：长期任务、提醒、AI 设置与请求、偏好、白噪音 | 不直接使用 Electron 窗口或托盘 |
| `src/main/repositories/` | 读写 `userData` 里的文件 | 不判断业务规则 |
| `src/main/platform/` | 窗口、托盘、通知、悬浮球、更新、文件对话框、真人验证 | 不写业务规则 |
| `preload.js` | 页面唯一能用的主进程入口 `window.electronAPI` | — |

### 页面

| 页面 | 入口 | 模块 |
|---|---|---|
| 主窗口 `renderer/index.html` | `renderer/app.js` | `renderer/shared/`，以及 `renderer/features/` 下除 `long-tasks/` 外的目录 |
| 长期任务 `renderer/long-tasks.html` | `renderer/long-tasks.js` | `renderer/features/long-tasks/`、`renderer/shared/locale-format.js` |
| 独立秒表与倒计时 `renderer/timer.html` | `renderer/timer.js` | 无 |
| 悬浮球 `renderer/focus-ball.html` | `renderer/focus-ball.js` | 无 |

`renderer/` 根目录的其他文件是同步、翻译、教程和工具函数。其中一部分在 Node 里运行，由 `main.js` 或
`src/main/` 直接 `require`，例如 `long-task-utils.js`、`planner-utils.js`、`desktop-sync-service.js`、
`focus-ball-window.js`、`turnstile-callback-server.js`。改这些文件时，两边都要考虑。

长期任务页的分工：

| 文件 | 内容 |
|---|---|
| `long-tasks.js` | 任务列表和当前视图的唯一持有者；任务详情、自动保存队列、接收远端更新 |
| `task-core.js` | 取页面元素、象限名称、提醒文字 |
| `task-board.js` | 四象限看板、任务卡片、拖动、右键菜单 |
| `task-form.js` | 新增任务窗口 |
| `completion-undo.js` | “撤回完成”按钮 |
| `notes-editor.js` | 备注编辑：换行、选区、撤销、剪贴板、插入图片 |
| `note-markdown.js` / `note-caret.js` / `note-images.js` | 一行 Markdown 的显示、光标位置换算、图片的筛选与读取 |
| `ai-chat.js` / `ai-settings.js` | AI 对话与预览；AI 设置窗口 |

同步相关文件（`sync-credentials.json`、`sync-device.json`、同步备份）由 `renderer/desktop-sync-service.js` 读写。
它在同步和恢复备份时也会直接读写 `long-tasks.json`，改这个文件的格式时要两边一起看。

## 依赖方向

```mermaid
flowchart TD
  Page["页面：入口文件"] --> Features["renderer/features"]
  Features --> Shared["renderer/shared"]
  Features --> API["window.electronAPI（preload.js）"]
  API -- IPC --> Ipc["src/main/ipc"]
  Ipc --> Services["src/main/services"]
  Ipc --> Platform["src/main/platform"]
  Services --> Repositories["src/main/repositories"]
  Main["main.js"] -. 创建并传入依赖 .-> Ipc
```

- 箭头只能朝一个方向。服务不引用 IPC 或窗口，仓库不引用服务，功能模块不引用入口文件。
- 下层需要通知上层时，由 `main.js` 传入回调。例如长期任务服务只调用 `onChanged(tasks)`，
  向所有窗口广播这件事写在 `main.js` 里。
- 有状态或有依赖的模块导出工厂函数 `createXxx({ ... })`，依赖全部从参数传入；没有返回值的叫 `setupXxx`
  或 `connectXxx`。没有状态的工具直接是普通函数。

## 一次 IPC 调用：勾选完成长期任务

```mermaid
sequenceDiagram
  participant B as task-board.js
  participant P as preload.js
  participant I as ipc/long-tasks.js
  participant S as long-task-service.js
  participant R as long-task-repository.js
  B->>P: electronAPI.completeLongTask(id)
  P->>I: long-tasks:complete
  I->>S: longTasks.complete(id)
  S->>R: readAll()
  S->>R: writeAll(tasks)
  S-->>B: onChanged 广播 long-tasks:changed
  S-->>I: { completed, task }
  I-->>B: Promise 完成
  B->>B: 显示“撤回完成”
```

1. 看板调用 `api.completeLongTask(id)`，`preload.js` 把它变成 `long-tasks:complete` 通道的调用。
2. IPC 层只转发，不加判断。
3. 服务检查任务是否存在且未完成，修改状态和时间，关闭提醒，再交给仓库写文件。
   检查不通过时抛出错误，页面用弹窗显示原因。
4. 仓库先写临时文件再替换 `long-tasks.json`。
5. 服务在方法返回之前先广播新列表，然后通知主窗口把任务加入反思。

**第 5 步的顺序不能改。** 长期任务页靠“广播先到、调用后返回”来区分自己的保存和别处的修改，
顺序反了会覆盖正在输入的内容。

## 页面脚本的规则

页面用普通 `<script>`，同一页面的脚本共享全局作用域，所以有三条规则，由 `test/page-structure.test.js` 检查：

1. **模块文件只放定义，加载时不碰页面。** 脚本之间有空隙，主进程的回复可能插进来；全部启动动作都由入口文件一次做完。
2. **模块文件排在 `i18n.js` 之前，入口文件排在它之后。**
3. **同一页面里顶层名称不能重复**，否则后加载的会悄悄覆盖先加载的。

另外：

- 先创建的模块要用到后创建的模块时，在入口文件里传一个调用时才查找的对象，见 `app.js` 的 `later`。
- `tutorial.js` 使用 `app.js` 的全局 `switchMode` 和 `setGateVisible`；`scripts/electron-smoke.js` 使用
  `long-tasks.js` 的全局 `render` 和 `saveDetailEdits`。改名前先查这两处。
- 计时器有两份：主窗口内是 `features/focus/embedded-timers.js`，独立窗口是 `timer.js`。改一份时检查另一份。

## 悬浮球与计时

- 主窗口的页面是唯一的时钟。`focus-ball-mirror.js` 每 200 毫秒把要显示的内容发给悬浮球，悬浮球自己不计时。
- 主进程的 `focus-ball-window.js` 区分单击、双击和拖动。单击会等 300 毫秒，确认没有第二次点击才生效。
- 单击作用于球上正在显示的计时，由 `FocusBallCore.ballSource` 判断，和显示用的是同一个函数。
- 没有专注记录时，单击启动 `plain-timer.js` 的独立计时，悬浮球为白色。它不写专注记录、时间审计和同步，
  开始专注后自动结束。
- 主窗口和悬浮球只显示一个。程序打开主窗口时直接收起悬浮球，不监听窗口的 `show` 事件：
  macOS 退出全屏后会迟到地补发一次，那时主窗口其实已经隐藏。

## 界面文字与翻译

| 文字来自 | 写在哪里 | 怎样变成英文 |
|---|---|---|
| 页面 | `renderer/i18n.js` 的词典，中英文各一条 | 页面标记由 `apply()` 设置，脚本用 `tr("键名")` 读取 |
| 主进程、同步模块、Node 工具函数 | 原处写中文，英文写在 `renderer/message-translations.js` | 主进程的错误经 `src/main/ipc/localized-ipc.js` 翻译；托盘、通知和对话框用传入的 `translate`；页面显示返回的提示或同步错误时用 `localizeMessage()` |
| 呼吸练习的字幕 | `breathing_cues.json` 的 `translations` | `breathing.js` 按当前语言选取，语音仍是中文 |

- 服务内部始终用中文原文，所以根据错误文字做的判断不受语言影响。
- 切换语言时要重画的内容登记在 `app.js` 的 `refreshLocaleSensitiveViews`；账号同步面板和 `long-tasks.js` 自己监听 `deepstudy:language-changed`。
- 漏写英文时，`test/message-translations.test.js` 和 `test/page-english.test.js` 会失败。

## 用户数据

以下内容关系到旧版本用户升级，不能随意修改：

- `userData` 目录名和其中的文件名与格式，如 `long-tasks.json`、`planner-settings.json`、`long-task-images/`。
- Local Storage 键名（`mytimer.*`、`deepstudy.*`）和存储格式。主窗口的键集中在 `shared/local-store.js`。
- API Key 的加密方式（Electron `safeStorage`）。

## 新增功能放在哪里

| 要加的东西 | 位置 |
|---|---|
| 主窗口的一块新功能 | `renderer/features/<功能>/` 新文件，加入 `index.html`，在 `app.js` 里创建 |
| 长期任务页的新功能 | `renderer/features/long-tasks/` 新文件，加入 `long-tasks.html`，在 `long-tasks.js` 里创建 |
| 页面要调用主进程 | `preload.js` 加方法 → `src/main/ipc/` 加通道 → 服务里实现 |
| 一条业务规则 | `src/main/services/` |
| 一个新的本地文件 | `src/main/repositories/` 新模块，在 `main.js` 里传入 `userDataPath` |
| 窗口、托盘、通知等系统能力 | `src/main/platform/` |
| 界面文字 | 见“界面文字与翻译”，中英文都要加 |

如果新文件放在 `src/` 和 `renderer/` 之外，还要加进 `package.json` 的 `build.files`，否则打包后会缺文件。

## 测试

`npm test` 运行全部测试，不需要启动 Electron。

| 测试 | 方式 |
|---|---|
| `test/main-*.test.js` | 用假的 Electron 启动真实的 `main.js`，读写临时目录 |
| `test/page-*.test.js` | 在小型假页面上运行真实的 HTML 和全部脚本，时间由测试控制（`test/helpers/pages.js`） |
| 其余 | 单个模块，或检查源码中的关键写法（`test/helpers/source.js`） |

假页面没有排版和绘制。涉及位置、字号、真实拖动或系统窗口的改动，需要在真实应用里检查。
启动真实应用做检查时，必须设置 `DEEPSTUDY_TEST_MODE=1`，并把 `DEEPSTUDY_TEST_USER_DATA` 指向系统临时目录下的
子文件夹，避免读写真实数据。

`npm run pack` 和 `npm run pack:dir` 会先结束所有正在运行的 DeepStudy。
