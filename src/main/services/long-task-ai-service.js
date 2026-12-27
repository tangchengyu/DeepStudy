const { fallbackAiOperationsFromText, normalizeAiOperations } = require("../../../renderer/long-task-utils");
const { sanitizeChatHistory } = require("../../../renderer/planner-utils");
const { cleanString } = require("../clean-string");

/**
 * Turns a chat message into proposed long-task changes. Nothing is applied here: the user
 * confirms the proposal first.
 * @param {{ longTasks: object, aiSettings: object, prompts: object, aiClient: object }} options
 */
function createLongTaskAiService({ longTasks, aiSettings, prompts, aiClient }) {
  /**
   * @param {{ message: string, history?: object[] }} payload
   * @returns {Promise<{ content: string, operations: object[], fallback?: true, warning?: string }>}
   *   fallback is set when the reply was malformed and the request text was parsed instead
   * @throws {Error} when the request fails, or nothing usable can be derived from it
   */
  async function propose(payload = {}) {
    const tasks = longTasks.list();
    const history = sanitizeChatHistory(payload.history, 6);
    const requestText = cleanString(payload.message);
    const settings = aiSettings.read("long-tasks");
    const messages = [{
      role: "system",
      content: prompts.composeSystemPrompt("long-tasks", settings.systemPrompt),
    }, ...history, {
      role: "user",
      content: `Current local time: ${new Date().toString()}\nExisting tasks: ${JSON.stringify(tasks.map(({ id, title, quadrant, status, reminder }) => ({ id, title, quadrant, status, reminder })))}\nRequest: ${requestText}`,
    }];
    try {
      const reply = await aiClient.requestStructuredModel(messages, null, settings);
      return { content: reply.content, operations: normalizeAiOperations(reply.content, tasks) };
    } catch (error) {
      const recoverable = /空内容|结构化结果|JSON|Unexpected token|变更列表无效/.test(error.message);
      if (!recoverable) throw error;
      const operations = fallbackAiOperationsFromText(requestText);
      if (!operations.length) throw error;
      return {
        content: JSON.stringify({ operations }),
        operations,
        fallback: true,
        warning: "模型返回格式不完整，已根据原始请求生成待确认变更。",
      };
    }
  }

  return { propose };
}

module.exports = { createLongTaskAiService };
