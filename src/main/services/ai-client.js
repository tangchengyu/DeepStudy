const { sanitizeChatHistory } = require("../../../renderer/planner-utils");
const { cleanString } = require("../clean-string");
const { normalizeBaseUrl } = require("./ai-base-url");

const PLANNER_TIMEOUT_MS = 120000;

function collectTextParts(value, output = []) {
  if (typeof value === "string") {
    if (value.trim()) output.push(value.trim());
    return output;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectTextParts(item, output));
    return output;
  }
  if (value && typeof value === "object") {
    if (typeof value.text === "string") collectTextParts(value.text, output);
    if (typeof value.content === "string" || Array.isArray(value.content)) collectTextParts(value.content, output);
    if (typeof value.output_text === "string") collectTextParts(value.output_text, output);
    if (value.function?.arguments) collectTextParts(value.function.arguments, output);
    if (value.message) collectTextParts(value.message, output);
  }
  return output;
}

function extractModelContent(data, isApi) {
  const choice = data?.choices?.[0];
  const candidates = isApi
    ? [
      choice?.message?.content,
      choice?.message?.tool_calls,
      choice?.text,
      data?.output_text,
      data?.output,
      data?.message?.content,
    ]
    : [data?.message?.content, data?.response, data?.content];
  return collectTextParts(candidates).join("\n").trim();
}

function modelHeaders(settings) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${settings.api.apiKey}`,
  };
  if (/openrouter\.ai/i.test(settings.api.baseUrl)) {
    headers["HTTP-Referer"] = "https://my.feishu.cn/docx/Sr9RdRzFaop9BSxBgcAcdxDonOc";
    headers["X-Title"] = "DeepStudy";
  }
  return headers;
}

function modelNetworkError(error, baseUrl) {
  const message = cleanString(error?.message, String(error || ""));
  if (/fetch failed|ERR_|ENOTFOUND|ECONN|ETIMEDOUT|network/i.test(message)) {
    return `API 网络连接失败：无法连接 ${baseUrl}。请检查网络、代理/VPN、Base URL 和防火墙设置。原始错误：${message}`;
  }
  return message;
}

function buildChatCompletionBody(messages, settings, extraBody = {}) {
  const body = {
    model: settings.api.model,
    stream: false,
    max_tokens: 800,
    temperature: 0.2,
    messages,
    ...extraBody,
  };
  if (/generativelanguage\.googleapis\.com/i.test(settings.api.baseUrl) || /^gemini-/i.test(settings.api.model)) {
    body.reasoning_effort = body.reasoning_effort || "low";
  }
  return body;
}

function buildApiTestMessages(input = {}) {
  const prompt = cleanString(input.message, "Reply with a single word: ok.");
  return [
    { role: "user", content: prompt },
  ];
}

/**
 * Sends chat completion requests to the configured model.
 * @param {{ fetch: typeof globalThis.fetch, aiSettings: object, prompts: object }} options
 */
function createAiClient({ fetch, aiSettings, prompts }) {
  const { composeSystemPrompt } = prompts;

  function buildPlannerMessages(payload = {}, settings) {
    const userMessage = cleanString(payload.message);
    const date = cleanString(payload.date, new Date().toISOString().slice(0, 10));

    const history = sanitizeChatHistory(payload.history);
    return [
      {
        role: "system",
        content: composeSystemPrompt("planner", settings.systemPrompt),
      },
      ...history,
      {
        role: "user",
        content: [
          `Date: ${date}`,
          "User message:",
          userMessage,
        ].join("\n"),
      },
    ];
  }

  /**
   * Asks the planner model about today's plan.
   * @param {{ message: string, date?: string, history?: object[] }} payload
   * @returns {Promise<{ ok: true, message: string }>} the model text itself is not included
   * @throws {Error} for an empty message, HTTP errors, empty replies, timeouts and network failures
   */
  async function requestPlannerReply(payload) {
    const message = cleanString(payload && payload.message);
    if (!message) {
      throw new Error("Message is required.");
    }

    const settings = aiSettings.read();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), PLANNER_TIMEOUT_MS);

    try {
      const response = await fetch(`${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`, {
        method: "POST",
        headers: modelHeaders(settings),
        body: JSON.stringify(buildChatCompletionBody(buildPlannerMessages(payload, settings), settings)),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(
          `API 返回 HTTP ${response.status}: ${body.slice(0, 300)}`,
        );
      }

      const data = await response.json();
      const content = cleanString(extractModelContent(data, true));
      if (!content) {
        const debugInfo = JSON.stringify({
          choices: data?.choices,
          message: data?.choices?.[0]?.message,
          finish_reason: data?.choices?.[0]?.finish_reason,
        }, null, 2);
        throw new Error(`API 已连接，但模型返回了空内容。请检查：\n1. API Key 是否有效\n2. 模型名称是否正确（Gemini 免费版请用 gemini-3.5-flash）\n3. 是否触发了内容过滤\n\n调试信息：${debugInfo}`);
      }
      return { ok: true, message: "API 验证成功。" };
    } catch (error) {
      throw new Error(modelNetworkError(error, settings.api.baseUrl));
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Sends one tiny request to check unsaved or stored connection settings.
   * @returns {Promise<{ ok: true, message: string }>}
   * @throws {Error} with a message that can be shown to the user
   */
  async function testApiConfiguration(input = {}) {
    const settings = aiSettings.resolveInput(input);
    if (!settings.api.apiKey) {
      throw new Error("请先填写 API Key。");
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(`${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`, {
        method: "POST",
        headers: modelHeaders(settings),
        body: JSON.stringify(buildChatCompletionBody(buildApiTestMessages(input), settings, {
          max_tokens: 128,
          temperature: 0,
        })),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`API 返回 HTTP ${response.status}: ${body.slice(0, 300)}`);
      }
      const data = await response.json();
      const content = cleanString(extractModelContent(data, true));
      if (!content) {
        const debugInfo = JSON.stringify({
          choices: data?.choices,
          message: data?.choices?.[0]?.message,
          finish_reason: data?.choices?.[0]?.finish_reason,
        }, null, 2);
        throw new Error(`API 已连接，但模型返回了空内容。请检查：\n1. API Key 是否有效\n2. Base URL 是否对应当前模型服务\n3. 模型名称是否正确（Gemini 请用 gemini-3.5-flash）\n\n调试信息：${debugInfo}`);
      }
      return { ok: true, message: "API 验证成功。" };
    } catch (error) {
      throw new Error(modelNetworkError(error, settings.api.baseUrl));
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Sends prepared messages and returns the raw model text.
   * @param {object[]} messages
   * @param {AbortSignal|null} signal without one, the request stops after two minutes
   * @param {object} [settingsOverride] defaults to the planner settings
   * @returns {Promise<{ content: string, model: string }>}
   * @throws {Error} for HTTP errors, empty replies, timeouts and network failures
   */
  async function requestStructuredModel(messages, signal, settingsOverride) {
    const settings = settingsOverride || aiSettings.read();
    const controller = signal ? null : new AbortController();
    const timeoutId = controller ? setTimeout(() => controller.abort(), PLANNER_TIMEOUT_MS) : null;
    try {
      const response = await fetch(`${normalizeBaseUrl(settings.api.baseUrl)}/chat/completions`, {
        method: "POST",
        headers: modelHeaders(settings),
        signal: signal || controller.signal,
        body: JSON.stringify(buildChatCompletionBody(messages, settings, {
          max_tokens: 700,
          temperature: 0,
        })),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`模型返回 HTTP ${response.status}: ${body.slice(0, 300)}`);
      }
      const data = await response.json();
      const content = cleanString(extractModelContent(data, true));
      if (!content) {
        throw new Error("模型返回了空内容。");
      }
      return {
        content,
        model: cleanString(data?.model, settings.api.model),
      };
    } catch (error) {
      throw new Error(modelNetworkError(error, settings.api.baseUrl));
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  return { requestPlannerReply, testApiConfiguration, requestStructuredModel };
}

module.exports = { createAiClient };
