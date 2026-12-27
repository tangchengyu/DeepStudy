// Click-to-edit clock shared by the focus and rest timers. It commits on Enter or as
// soon as focus leaves the fields, so pressing Start right after typing uses the new time.
/**
 * @param {object} options
 * @param {HTMLElement} options.display Element that shows the time and turns into the editor.
 * @param {() => boolean} options.canEdit
 * @param {() => number} options.getMs
 * @param {(ms: number) => void} options.setMs Called with a value above zero.
 * @param {() => void} options.render Restores the display once editing ends.
 * @param {string} options.label Translation key of the editor's name.
 * @param {number} options.maxHours
 */
function setupClockEditor({ display, canEdit, getMs, setMs, render, label, maxHours }) {
  function open() {
    if (!canEdit() || display.querySelector(".rest-edit-inline")) return;
    const total = Math.floor(getMs() / 1000);
    const fields = [
      ["hourShort", Math.floor(total / 3600), maxHours],
      ["minuteShort", Math.floor((total % 3600) / 60), 59],
      ["secondShort", total % 60, 59],
    ];
    const group = document.createElement("div");
    group.className = "rest-edit-inline";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", tr(label));
    const inputs = fields.map(([key, value, max], index) => {
      if (index) {
        const separator = document.createElement("span");
        separator.className = "rest-edit-sep";
        separator.textContent = ":";
        group.append(separator);
      }
      const field = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = tr(key);
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.max = String(max);
      input.value = String(value);
      field.append(caption, input);
      group.append(field);
      return input;
    });
    let closed = false;
    function close(save) {
      if (closed) return;
      closed = true;
      if (save && canEdit()) {
        const [hours, minutes, seconds] = inputs.map((input) =>
          Math.max(0, Math.min(Number(input.max), Math.floor(Number(input.value) || 0))));
        const ms = (hours * 3600 + minutes * 60 + seconds) * 1000;
        if (ms > 0) setMs(ms);
      }
      render();
    }
    group.addEventListener("pointerdown", (event) => {
      if (event.target.tagName !== "INPUT") event.preventDefault();
    });
    group.addEventListener("focusout", (event) => {
      if (!group.contains(event.relatedTarget)) close(true);
    });
    group.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") close(true);
      if (event.key === "Escape") close(false);
    });
    display.replaceChildren(group);
    const first = inputs.find((input) => Number(input.value) > 0) || inputs[1];
    first.focus();
    first.select();
  }
  display.addEventListener("click", open);
  display.addEventListener("keydown", (event) => {
    if (event.target !== display || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    open();
  });
}
