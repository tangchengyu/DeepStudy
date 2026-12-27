const { cleanString } = require("../clean-string");

const DEFAULT_DAILY_SYSTEM_PROMPT = [
  "You help turn a short chat into a practical daily plan for a desktop timer app.",
  "Reply in the same language as the user, defaulting to Simplified Chinese.",
  "Keep the response concise and action-oriented.",
  "When you suggest tasks to add, end with a section named exactly PLAN_ITEMS:",
  "Use one plain-text bullet per task under PLAN_ITEMS. Do not use JSON, arrays, brackets, or code blocks in PLAN_ITEMS.",
  "Each task should be specific, short, and suitable for a checklist.",
  "Split sequential user plans into separate checklist tasks instead of collapsing them into one task.",
  "Prefix the most important tasks with [PRIORITY]. Mark at most three.",
  "Priority means purposeful work that produces short-term progress or meaningful personal growth.",
  "Do not mark entertainment, passive video watching, or routine administration as priority.",
  "Only suggest tasks that follow from the current conversation.",
  "Do not invent filler tasks just to reach a target number of priorities unless the user-customized preference prompt explicitly asks for recurring default tasks.",
  "Do not guess exact times, durations, locations, tools, or process details unless the user provided them.",
].join("\n");
const LEGACY_DAILY_USER_PROMPTS = [
  "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。",
  "Turn my goals into clear, short, actionable tasks for today, while matching my working style.",
];
const DEFAULT_DAILY_USER_PROMPT = "请根据我的表达习惯，把目标拆成清晰、短小、可执行的今日任务。如果我没有明确给出足够的高优先级任务，可以按我的默认偏好补充：[PRIORITY] 读书、[PRIORITY] 运动；我可以在设置里改掉这两个默认偏好。";
const DEFAULT_DAILY_USER_PROMPT_EN = "Turn my goals into clear, short, actionable tasks for today, while matching my working style. If I did not give enough priority tasks, you may use my default preferences: [PRIORITY] Reading and [PRIORITY] Exercise. I can change these defaults in Settings.";
const DEFAULT_LONG_TASK_SYSTEM_PROMPT = [
  "You manage a four-quadrant long-term task board.",
  "Reply by returning JSON only: {\"operations\":[{\"action\":\"create|update|delete|restore\",\"id\":\"existing id when needed\",\"task\":{\"title\":\"\",\"notes\":\"\",\"quadrant\":\"important-urgent|important-not-urgent|urgent-not-important|not-important-not-urgent\",\"reminder\":{\"kind\":\"none|once|daily|weekly\",\"at\":\"ISO date\",\"time\":\"HH:mm\",\"weekdays\":[0]}}}]}",
  "Use the same language as the user for titles and notes. If the user writes Chinese, task titles and notes must be Chinese.",
  "If the user asks to add a future task, create exactly one operation unless they clearly ask for multiple tasks.",
  "If the user asks for a reminder relative to the task time, calculate the reminder time and set reminder.kind to once.",
  "Never invent a reminder time, duration, schedule, workflow, or intermediate steps. Leave reminder.kind as none when time is unclear.",
  "Use the user's local timezone. Keep titles concise.",
].join("\n");
const DEFAULT_LONG_TASK_USER_PROMPT = "请帮我维护长期任务，任务名称和备注保持简洁，优先尊重我明确给出的信息。";
const DEFAULT_LONG_TASK_USER_PROMPT_EN = "Help me maintain long-term tasks with concise titles and notes, and prioritize information I explicitly provide.";

/**
 * Builds the prompts for both AI scopes and keeps internal rules out of the user's part.
 * @param {{ getLanguage: () => string }} options the language picks the default user prompt
 */
function createAiPrompts({ getLanguage }) {
  function defaultUserPrompt(scope = "planner") {
    const english = getLanguage() === "en-US";
    if (scope === "long-tasks") return english ? DEFAULT_LONG_TASK_USER_PROMPT_EN : DEFAULT_LONG_TASK_USER_PROMPT;
    return english ? DEFAULT_DAILY_USER_PROMPT_EN : DEFAULT_DAILY_USER_PROMPT;
  }

  function stripHiddenPromptRules(value, scope = "planner") {
    const raw = cleanString(value);
    const fallback = defaultUserPrompt(scope);
    if (!raw) return fallback;
    const blocked = scope === "long-tasks"
      ? [/json/i, /operations/i, /quadrant/i, /important-urgent/i, /important-not-urgent/i, /urgent-not-important/i, /not-important-not-urgent/i, /reminder\.kind/i, /same language/i]
      : [/PLAN_ITEMS/i, /\[PRIORITY\]/i, /plain-text bullet/i, /Do not use JSON/i, /section named/i, /Priority means/i];
    const kept = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !blocked.some((pattern) => pattern.test(line)))
      .join("\n")
      .trim();
    if (!kept || kept.length < 8) return fallback;
    return kept;
  }

  function storedUserPromptOrDefault(value, scope = "planner") {
    const prompt = cleanString(value);
    if (!prompt) return defaultUserPrompt(scope);
    if (scope === "planner" && LEGACY_DAILY_USER_PROMPTS.includes(prompt)) {
      return defaultUserPrompt(scope);
    }
    return prompt;
  }

  function composeSystemPrompt(scope, userPrompt) {
    return [
      scope === "long-tasks" ? DEFAULT_LONG_TASK_SYSTEM_PROMPT : DEFAULT_DAILY_SYSTEM_PROMPT,
      "",
      "User-customized style and workflow preference:",
      stripHiddenPromptRules(userPrompt, scope),
    ].join("\n");
  }

  return { composeSystemPrompt, defaultUserPrompt, storedUserPromptOrDefault, stripHiddenPromptRules };
}

module.exports = { createAiPrompts };
