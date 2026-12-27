// English versions of the messages that modules without access to the page's dictionary produce:
// the main process, the sync modules and the shared helpers. Those modules keep writing Chinese,
// and the message is translated where it leaves the main process or is shown on a page.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DeepStudyMessages = api;
})(typeof window !== "undefined" ? window : null, function () {
  // {name} stands for a changing part. The part itself is translated too when it is listed.
  const ENGLISH = {
    // Tray, windows, notifications and dialogs
    "打开 DeepStudy": "Open DeepStudy",
    "长期任务": "Long Tasks",
    "退出": "Quit",
    "长期任务提醒": "Long Task Reminder",
    "、": ", ",
    "长期任务备忘录": "Long Task Board",
    "秒表": "Stopwatch",
    "倒计时": "Countdown",
    "导出每日反思": "Export Daily Reflections",
    "专注力反思.txt": "Focus Reflections.txt",

    // Human verification in the browser
    "DeepStudy 安全验证": "DeepStudy Security Check",
    "现在可以关闭这个浏览器窗口，回到 DeepStudy。": "You can now close this browser window and return to DeepStudy.",
    "验证完成。": "Verification complete.",
    "验证状态不匹配，请回到 DeepStudy 重新打开浏览器验证。": "This verification does not match the current request. Return to DeepStudy and open the browser verification again.",
    "人机验证失败，请回到 DeepStudy 重新尝试。": "Verification failed. Return to DeepStudy and try again.",
    "没有收到验证结果，请回到 DeepStudy 重新尝试。": "No verification result was received. Return to DeepStudy and try again.",
    "人机验证状态不匹配。": "The verification does not match the current request.",
    "没有收到人机验证结果。": "No verification result was received.",
    "验证已取消，可重新验证。": "Verification was cancelled. You can verify again.",
    "人机验证已超时，请重新打开浏览器验证。": "Verification timed out. Open the browser verification again.",
    "人机验证动作无效。": "The verification action is not valid.",
    "人机验证加载失败": "The verification could not be loaded.",
    "人机验证暂不可用": "Verification is not available right now.",
    "人机验证失败，请重试。": "Verification failed. Please try again.",
    "请输入同步服务地址。": "Enter the sync service address.",
    "同步服务地址格式无效。": "The sync service address is not valid.",
    "同步服务地址必须使用 HTTPS。": "The sync service address must use HTTPS.",

    // Updates
    "检查更新失败：GitHub 返回 HTTP {status}": "Could not check for updates: GitHub returned HTTP {status}",
    "没有找到适用于当前设备的更新安装包。": "No update installer was found for this device.",
    "没有找到适用于当前设备的更新包。": "No update was found for this device.",
    "下载更新失败：HTTP {status}": "Could not download the update: HTTP {status}",
    "安装包已下载，但打开失败：{reason}": "The installer was downloaded but could not be opened: {reason}",
    "发现新版本。": "A new version is available.",
    "当前已是最新版本。": "You are using the latest version.",

    // AI settings and requests
    "推荐的免费模型": "Recommended Free Models",
    "服务地址格式不正确，请填写以 http:// 或 https:// 开头的完整地址。": "The service address is not valid. Enter the full address, starting with http:// or https://.",
    "服务地址必须以 http:// 或 https:// 开头。": "The service address must start with http:// or https://.",
    "API 网络连接失败：无法连接 {address}。请检查网络、代理/VPN、Base URL 和防火墙设置。原始错误：{reason}": "Could not connect to {address}. Check your network, proxy/VPN, Base URL and firewall settings. Original error: {reason}",
    "API 返回 HTTP {status}: {body}": "The API returned HTTP {status}: {body}",
    "模型返回 HTTP {status}: {body}": "The model returned HTTP {status}: {body}",
    "API 已连接，但模型返回了空内容。请检查：\n1. API Key 是否有效\n2. 模型名称是否正确（Gemini 免费版请用 gemini-3.5-flash）\n3. 是否触发了内容过滤\n\n调试信息：{details}": "The API is connected, but the model returned an empty reply. Check:\n1. Whether the API Key is valid\n2. Whether the model name is correct (use gemini-3.5-flash for free Gemini)\n3. Whether a content filter was triggered\n\nDebug information: {details}",
    "API 已连接，但模型返回了空内容。请检查：\n1. API Key 是否有效\n2. Base URL 是否对应当前模型服务\n3. 模型名称是否正确（Gemini 请用 gemini-3.5-flash）\n\n调试信息：{details}": "The API is connected, but the model returned an empty reply. Check:\n1. Whether the API Key is valid\n2. Whether the Base URL belongs to this model service\n3. Whether the model name is correct (use gemini-3.5-flash for Gemini)\n\nDebug information: {details}",
    "请先填写 API Key。": "Enter an API Key first.",
    "API 验证成功。": "The API works.",
    "模型返回了空内容。": "The model returned an empty reply.",
    "当前系统无法安全保存 API Key。": "This system cannot store the API Key securely.",
    "API 模式需要模型名称和 API Key。": "API mode needs a model name and an API Key.",
    "请选择要删除的 API 配置。": "Choose the API profile to delete.",
    "未找到要删除的 API 配置。": "The API profile to delete was not found.",
    "API 配置": "API profile",
    "服务返回了网页/HTML 内容，不是 OpenAI 兼容接口需要的 JSON。请检查 API Base URL 是否填写到 /api/v1 或兼容接口根路径，或确认该模型服务是否可用。": "The service returned a web page instead of the JSON expected from an OpenAI-compatible API. Check that the API Base URL ends at /api/v1 or the compatible root path, and that the model service is available.",
    "服务没有返回错误正文。": "The service gave no details.",
    "模型返回格式不完整，已根据原始请求生成待确认变更。": "The model's reply was incomplete, so the changes below were made from your request.",
    "模型没有返回结构化结果。": "The model did not return a structured result.",
    "模型返回的 JSON 不完整。": "The JSON returned by the model is incomplete.",
    "模型变更列表无效。": "The model's list of changes is not valid.",
    "模型引用了不存在的长期任务。": "The model referred to a long task that does not exist.",
    "请关闭当前页面，并从 deepstudy.exe 或桌面快捷方式启动应用。": "Close this page and start the app from deepstudy.exe or the desktop shortcut.",

    // Tasks, images and audio
    "任务名称不能为空。": "The task name cannot be empty.",
    "长期任务标题不能为空。": "The long task title cannot be empty.",
    "长期任务不存在或已完成。": "The long task does not exist or is already completed.",
    "长期任务不存在。": "The long task does not exist.",
    "长期任务不存在或已移入今日计划。": "The long task does not exist or was moved to today's plan.",
    "请选择有效的本地图片。": "Choose a valid local image.",
    "图片不能超过 16 MB。": "Images cannot be larger than 16 MB.",
    "图片引用无效。": "The image reference is not valid.",
    "图片必须使用绝对路径。": "The image must have an absolute path.",
    "本地图片不存在。": "The local image does not exist.",
    "本地图片路径必须指向文件。": "The local image path must point to a file.",
    "不支持此图片格式。": "This image format is not supported.",
    "图片存储名称无效。": "The stored image name is not valid.",
    "仅支持常见音频文件。": "Only common audio files are supported.",
    "音频文件为空。": "The audio file is empty.",
    "音频文件不能超过 200MB。": "Audio files cannot be larger than 200 MB.",
    "白噪音不存在。": "The white noise does not exist.",

    // Account sync
    "登录令牌仅保留在本次运行的内存中，退出软件后需要重新登录。": "Your sign-in is kept in memory only. You will need to sign in again after quitting the app.",
    "同步状态临时写入读取校验失败。": "The sync state could not be verified after a temporary write.",
    "同步状态写入读取校验失败，已恢复备份。": "The sync state could not be verified after writing, so the backup was restored.",
    "未能读取钥匙串。可直接使用账号密码登录，本次运行不会再尝试保存凭据。": "The Keychain could not be read. You can sign in with your password; credentials will not be saved during this run.",
    "自动同步已暂停。可从 Mac 钥匙串恢复登录，或使用账号密码重新登录。": "Automatic sync is paused. Restore your sign-in from the Mac Keychain, or sign in again with your password.",
    "同步账号不能为空。": "The sync account cannot be empty.",
    "同步变更格式无效。": "The sync change is not valid.",
    "同步账号已切换。": "The sync account was switched.",
    "同步游标已经变化。": "The sync position has changed.",
    "写入长期任务前必须提供有效的备份编号。": "A valid backup ID is needed before long tasks are written.",
    "备份编号与清单不匹配。": "The backup ID does not match its manifest.",
    "该备份编号已经使用，不能重复写入。": "This backup ID was already used and cannot be written again.",
    "long-tasks.json 在备份后发生变化；已停止写入，请重新预览。": "long-tasks.json changed after the backup. Nothing was written; preview again.",
    "同步服务地址必须使用 HTTPS；本机调试可使用 localhost HTTP。": "The sync service address must use HTTPS. HTTP is only allowed for localhost.",
    "同步服务地址不能包含账号、查询参数或片段。": "The sync service address cannot contain an account, a query or a fragment.",
    "同步账号在操作期间发生变化，已停止本次操作。": "The sync account changed during this operation, so it was stopped.",
    "请先登录 DeepStudy 账号。": "Sign in to your DeepStudy account first.",
    "同步服务请求超时，请检查网络后重试。": "The sync service timed out. Check your network and try again.",
    "无法连接同步服务：{reason}": "Could not connect to the sync service: {reason}",
    "同步服务返回 HTTP {status}": "The sync service returned HTTP {status}",
    "同步服务没有返回登录凭据。": "The sync service returned no sign-in credentials.",
    "首次导入进度无效。": "The first sync progress is not valid.",
    "冲突编号无效。": "The conflict ID is not valid.",
    "冲突恢复信息无效。": "The conflict recovery information is not valid.",
    "远端计时器只能通过明确点击“接管并继续”来接管。": "A timer on another device can only be taken over by clicking “Take Over and Continue”.",
    "同步操作失败，请稍后重试。": "The sync operation failed. Please try again later.",
    "同步服务返回了无进展的拉取游标。": "The sync service returned no further progress while downloading.",
    "计时器回读与本次操作不一致": "The saved timer does not match this operation.",
    "设备登记稍后重试：{reason}": "Device registration will be retried later: {reason}",
    "同步记录分页过多，已停止以保护本地数据。": "There were too many pages of sync records, so sync stopped to protect your local data.",
    "云端读取校验失败：{record} 尚未完整保存，本地数据未改动。": "Cloud verification failed: {record} is not completely saved. Your local data was not changed.",
    "备份中缺少 LocalStorage 数据。": "The backup has no LocalStorage data.",
    "备份恢复校验失败：{key}": "The restored backup could not be verified: {key}",
    "请先预览旧数据导入结果。": "Preview the first sync before confirming.",
    "确认前旧数据已经变化，预览已刷新；请检查后再次确认。": "Your local data changed before you confirmed. The preview was refreshed; check it and confirm again.",
    "云端数据在提交期间发生变化；请重新采集并预览后再确认。": "The cloud data changed during the upload. Preview again before confirming.",
    "云端首次导入游标与本机记录不匹配，已停止续传。": "The cloud's first sync position does not match this device, so the upload was stopped.",
    "首次导入没有取得进展，已停止以保护本地数据。": "The first sync made no progress, so it stopped to protect your local data.",
    "首次导入分块过多，尚未完成。": "The first sync has too many parts and is not finished yet.",
    "云端提交后本地旧数据又发生变化；云端数据已安全保存，但尚未覆盖本地，请重新拉取。": "Your local data changed again after the upload. The cloud data is safe but was not written to this device yet; sync again.",
    "当前没有可接管的远端计时器。": "There is no timer on another device to take over.",
    "旧数据 {key} 不是有效 JSON；为避免丢失，已停止导入。": "The local data {key} is not valid JSON. The import was stopped to avoid losing data.",
    "旧数据 {key} 的结构无效；为避免丢失，已停止导入。": "The local data {key} has an invalid structure. The import was stopped to avoid losing data.",
    "旧数据 {key} 第 {number} 项结构无效。": "Item {number} of the local data {key} has an invalid structure.",
    "旧数据 {key} 结构无效。": "The local data {key} has an invalid structure.",
    "长期任务图片分片 {number} 结构无效。": "Part {number} of a long task image has an invalid structure.",
    "桌面设备编号无效。": "The device ID is not valid.",
    "long-tasks.json 的 tasks 结构无效。": "The tasks in long-tasks.json have an invalid structure.",
    "每日计划旧数据结构无效；为避免丢失，已停止导入。": "The local daily plan has an invalid structure. The import was stopped to avoid losing data.",
    "每日计划旧数据结构无效。": "The local daily plan has an invalid structure.",
    "采集期间旧数据仍在变化，请暂停编辑后重试；尚未写入任何数据。": "Your local data was still changing. Stop editing and try again; nothing was written.",
    "同步前本机数据已变化，已保留本机修改，请重试。": "Your local data changed before the sync. Your changes were kept; please try again.",
    "无法创建同步前备份，已停止写入。": "The backup before the sync could not be created, so nothing was written.",
    "LocalStorage 在备份后发生变化；尚未覆盖任何本地数据，请重试。": "LocalStorage changed after the backup. No local data was overwritten; please try again.",
    "LocalStorage 在备份后发生变化；长期任务已恢复，请重试。": "LocalStorage changed after the backup. Your long tasks were restored; please try again.",
    "同步写入后的读取校验失败。": "The synced data could not be verified after writing.",
  };

  const patterns = Object.entries(ENGLISH)
    .filter(([chinese]) => /\{\w+\}/.test(chinese))
    .map(([chinese, english]) => {
      const names = [...chinese.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
      const source = chinese.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)");
      return { expression: new RegExp(`^${source}$`), names, english };
    });

  /**
   * The message in the given language. A message that is not listed is returned unchanged.
   * @param {string} message The Chinese message.
   * @param {string} language "zh-CN" or "en-US".
   * @returns {string}
   */
  function translateMessage(message, language) {
    const text = String(message ?? "");
    if (language !== "en-US") return text;
    if (Object.hasOwn(ENGLISH, text)) return ENGLISH[text];
    for (const { expression, names, english } of patterns) {
      const match = expression.exec(text);
      if (!match) continue;
      const parts = Object.fromEntries(names.map((name, index) => [name, translateMessage(match[index + 1], language)]));
      return english.replace(/\{(\w+)\}/g, (_whole, name) => parts[name]);
    }
    return text;
  }

  return { translateMessage };
});
