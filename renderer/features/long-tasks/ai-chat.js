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
          ? `${localizeMessage(result.warning)}\n${tr("changesReady", { count: pendingOperations.length })}${tr("changesCheck")}`
          : tr("changesReady", { count: pendingOperations.length }),
      });
      renderMessages();
      $("#long-ai-preview").hidden = false;
      $("#long-ai-preview").innerHTML = `${pendingOperations.map((operation) => `<div class="operation-item"><strong>${{ create: tr("changeCreate"), update: tr("changeUpdate"), delete: tr("delete"), restore: tr("changeRestore") }[operation.action]}</strong> · ${escapeHTML(operation.task?.title || getTasks().find((task) => task.id === operation.id)?.title || operation.id)}</div>`).join("")}<div class="operation-actions"><button id="discard-ops" class="secondary-btn" type="button">${tr("discardChanges")}</button><button id="apply-ops" class="primary-btn" type="button">${tr("applyChanges")}</button></div>`;
    } catch (error) {
      chatHistory.push({ role: "assistant", content: tr("changesFailed", { message: error.message }) });
      renderMessages();
    } finally {
      $("#long-ai-send").disabled = false;
    }
  });
  $("#long-ai-preview").addEventListener("click", async (event) => { if (event.target.id === "discard-ops") { pendingOperations = []; $("#long-ai-preview").hidden = true; } if (event.target.id === "apply-ops") { if (pendingOperations.some((operation) => operation.action === "delete") && !confirm(tr("confirmDeletions"))) return; await api.applyLongTaskOperations(pendingOperations); pendingOperations = []; $("#long-ai-preview").hidden = true; } });
}
