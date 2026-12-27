// The AI assistant of the long task page. It only proposes changes; they are applied after confirmation.

/**
 * Connects the panel. A failed request is shown as an answer.
 * @param {object} deps
 * @param {object} deps.api window.electronAPI.
 * @param {() => object[]} deps.getTasks Used to name the tasks in the preview.
 */
function setupAiChat({ api, getTasks }) {
  let chatHistory = [];
  let pendingOperations = [];
  function renderMessages() { $("#long-ai-messages").innerHTML = chatHistory.map((message) => `<div class="long-ai-message ${message.role}">${escapeHTML(message.content)}</div>`).join(""); }
  function openAiPanel() {
    $("#long-ai-panel").hidden = false;
    $("#long-ai-input").focus();
  }
  $("#long-ai-toggle").addEventListener("click", openAiPanel);
  $("#quadrant-ai-toggle").addEventListener("click", openAiPanel);
  $("#long-ai-close").addEventListener("click", () => $("#long-ai-panel").hidden = true);
  $("#long-ai-new").addEventListener("click", () => { chatHistory = []; pendingOperations = []; $("#long-ai-preview").hidden = true; renderMessages(); $("#long-ai-input").focus(); });
  $("#long-ai-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#long-ai-input").value.trim();
    if (!message) return;
    const history = chatHistory.slice(-6);
    chatHistory.push({ role: "user", content: message });
    renderMessages();
    $("#long-ai-input").value = "";
    $("#long-ai-send").disabled = true;
    try {
      const result = await api.chatWithLongTasks({ message, history });
      pendingOperations = result.operations;
      chatHistory.push({
        role: "assistant",
        content: result.fallback
          ? `${result.warning}\n已生成 ${pendingOperations.length} 项待确认变更。请检查提醒时间和象限后再确认。`
          : `已生成 ${pendingOperations.length} 项待确认变更。`,
      });
      renderMessages();
      $("#long-ai-preview").hidden = false;
      $("#long-ai-preview").innerHTML = `${pendingOperations.map((operation) => `<div class="operation-item"><strong>${{ create: "新增", update: "修改", delete: "删除", restore: "恢复" }[operation.action]}</strong> · ${escapeHTML(operation.task?.title || getTasks().find((task) => task.id === operation.id)?.title || operation.id)}</div>`).join("")}<div class="operation-actions"><button id="discard-ops" class="secondary-btn" type="button">放弃</button><button id="apply-ops" class="primary-btn" type="button">确认应用</button></div>`;
    } catch (error) {
      chatHistory.push({ role: "assistant", content: `无法生成变更：${error.message}` });
      renderMessages();
    } finally {
      $("#long-ai-send").disabled = false;
    }
  });
  $("#long-ai-preview").addEventListener("click", async (event) => { if (event.target.id === "discard-ops") { pendingOperations = []; $("#long-ai-preview").hidden = true; } if (event.target.id === "apply-ops") { if (pendingOperations.some((operation) => operation.action === "delete") && !confirm("变更中包含删除操作，确认继续？")) return; await api.applyLongTaskOperations(pendingOperations); pendingOperations = []; $("#long-ai-preview").hidden = true; } });
}
