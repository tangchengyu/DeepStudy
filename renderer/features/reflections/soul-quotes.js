// The sentences on the welcome page and the list that manages them.

/**
 * @returns {{ fitGateQuote(): void, reloadFromStorage(): void, refreshLanguage(): void }} fitGateQuote() resizes the sentence to its frame on the next frames.
 */
function createSoulQuotes() {
  const DEFAULT_QUOTE = "Attention Is All You Need";
  const form = $("#soul-form");
  const editIdInput = $("#soul-edit-id");
  const textInput = $("#soul-input");
  const saveButton = $("#soul-save");
  const defaultLibraryButton = $("#soul-default-library-toggle");
  const cancelEditButton = $("#soul-cancel-edit");
  const list = $("#soul-list");
  const quoteScreen = $("#focus-quote-screen");
  const quoteText = $("#focus-quote-text");
  const defaultLibrary = Array.isArray(window.DeepStudyDefaultQuotes)
    ? window.DeepStudyDefaultQuotes.map((text) => String(text || "").replace(/\s+/g, " ").trim()).filter(Boolean)
    : [];
  let defaultLibraryEnabled = readJSON(KEYS.defaultSoulQuotesEnabled, false) === true;
  let fitFrame = 0;

  function normalizeItem(item) {
    const text =
      typeof item === "string"
        ? item
        : typeof item?.text === "string"
          ? item.text
          : "";
    const trimmed = text.replace(/\s+/g, " ").trim();
    if (!trimmed) return null;
    return {
      id: typeof item?.id === "string" && item.id ? item.id : createId(),
      text: trimmed.slice(0, 240),
    };
  }
  function load() {
    const stored = readJSON(KEYS.soulQuotes, null);
    const items = Array.isArray(stored)
      ? stored.map(normalizeItem).filter(Boolean)
      : [];
    if (items.length) return items;
    const seeded = [{ id: createId(), text: DEFAULT_QUOTE }];
    writeJSON(KEYS.soulQuotes, seeded);
    return seeded;
  }
  let quotes = load();

  function save() {
    writeJSON(KEYS.soulQuotes, quotes);
  }
  function quotePool() {
    const texts = quotes.map((quote) => quote.text);
    if (defaultLibraryEnabled) texts.push(...defaultLibrary);
    const seen = new Set();
    return texts.filter((text) => {
      const key = text.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function renderDefaultLibraryButton() {
    if (!defaultLibraryButton) return;
    defaultLibraryButton.textContent = defaultLibraryEnabled
      ? tr("disableQuoteLibrary")
      : tr("defaultQuoteLibrary");
    defaultLibraryButton.classList.toggle("active", defaultLibraryEnabled);
    defaultLibraryButton.setAttribute("aria-pressed", String(defaultLibraryEnabled));
    defaultLibraryButton.title = defaultLibraryEnabled
      ? tr("quoteLibraryOnTip")
      : tr("quoteLibraryOffTip");
  }
  function renderSaveButton() {
    saveButton.textContent = editIdInput.value ? tr("saveQuote") : tr("addQuote");
  }
  function clearForm() {
    editIdInput.value = "";
    textInput.value = "";
    renderSaveButton();
    cancelEditButton.hidden = true;
  }
  function pickRandomQuote(currentText = "") {
    const pool = quotePool();
    if (!pool.length) return DEFAULT_QUOTE;
    const candidates =
      pool.length > 1
        ? pool.filter((text) => text !== currentText)
        : pool;
    return candidates[Math.floor(Math.random() * candidates.length)] || DEFAULT_QUOTE;
  }
  function fitGateQuote() {
    const maxSize = 34;
    const minSize = 12;
    if (quoteScreen.offsetParent === null) return false;
    const quoteStyle = getComputedStyle(quoteScreen);
    const availableWidth =
      quoteScreen.clientWidth -
      parseFloat(quoteStyle.paddingLeft) -
      parseFloat(quoteStyle.paddingRight);
    const availableHeight =
      quoteScreen.clientHeight -
      parseFloat(quoteStyle.paddingTop) -
      parseFloat(quoteStyle.paddingBottom);
    if (availableWidth <= 0 || availableHeight <= 0) return false;
    quoteText.style.width = `${Math.max(120, availableWidth)}px`;
    quoteText.style.height = `${Math.max(40, availableHeight)}px`;
    quoteText.style.fontSize = `${maxSize}px`;
    quoteText.style.lineHeight = "1.16";
    quoteText.style.letterSpacing = "0";
    quoteText.style.display = "grid";
    quoteText.style.placeItems = "center";
    const fits = () =>
      quoteText.scrollHeight <= quoteText.clientHeight &&
      quoteText.scrollWidth <= quoteText.clientWidth;
    for (let size = maxSize; size >= minSize && !fits(); size -= 1) {
      quoteText.style.fontSize = `${size}px`;
    }
    return true;
  }
  function scheduleGateQuoteFit() {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(() => {
      fitFrame = requestAnimationFrame(() => fitGateQuote());
    });
  }
  function renderGateQuote(text = pickRandomQuote(quoteText.textContent)) {
    quoteText.textContent = text;
    quoteText.title = text;
    scheduleGateQuoteFit();
    quoteText.style.animation = "none";
    void quoteText.offsetWidth;
    quoteText.style.animation = "";
  }
  function renderList() {
    list.replaceChildren();
    if (!quotes.length) {
      const empty = document.createElement("div");
      empty.className = "soul-empty";
      empty.textContent = tr("noQuotes");
      list.append(empty);
      return;
    }
    PlannerUtils.orderSoulQuotes(quotes).forEach((quote) => {
      const row = document.createElement("div");
      row.className = "soul-item";

      const text = document.createElement("div");
      text.className = "soul-item-text";
      text.textContent = quote.text;

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "secondary-btn compact";
      edit.textContent = tr("editQuote");
      edit.addEventListener("click", () => {
        editIdInput.value = quote.id;
        textInput.value = quote.text;
        renderSaveButton();
        cancelEditButton.hidden = false;
        textInput.focus();
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary-btn compact danger-lite";
      remove.textContent = tr("delete");
      remove.addEventListener("click", () => {
        quotes = quotes.filter((item) => item.id !== quote.id);
        save();
        if (editIdInput.value === quote.id) clearForm();
        renderList();
      });

      row.append(text, edit, remove);
      list.append(row);
    });
  }
  /** Shows the buttons and the list in the current language. */
  function refreshLanguage() {
    renderSaveButton();
    renderDefaultLibraryButton();
    renderList();
  }
  function reloadFromStorage() {
    quotes = load();
    clearForm();
    renderDefaultLibraryButton();
    renderGateQuote(quoteText.textContent);
    renderList();
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = textInput.value.replace(/\s+/g, " ").trim().slice(0, 240);
    if (!text) {
      textInput.focus();
      return;
    }
    const editId = editIdInput.value;
    if (editId) {
      quotes = quotes.map((quote) =>
        quote.id === editId ? { ...quote, text } : quote,
      );
    } else {
      quotes = [{ id: createId(), text }, ...quotes];
    }
    save();
    clearForm();
    renderList();
  });
  cancelEditButton.addEventListener("click", clearForm);
  defaultLibraryButton?.addEventListener("click", () => {
    defaultLibraryEnabled = !defaultLibraryEnabled;
    writeJSON(KEYS.defaultSoulQuotesEnabled, defaultLibraryEnabled);
    renderDefaultLibraryButton();
    renderGateQuote();
  });
  quoteScreen.addEventListener("click", (event) => {
    if (event.button === 0) renderGateQuote();
  });
  quoteScreen.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    renderGateQuote();
  });
  window.addEventListener("resize", scheduleGateQuoteFit);
  if (window.ResizeObserver) {
    new ResizeObserver(scheduleGateQuoteFit).observe(quoteScreen);
  }
  document.fonts?.ready?.then(scheduleGateQuoteFit).catch(() => {});
  refreshLanguage();
  renderGateQuote();
  return { fitGateQuote: scheduleGateQuoteFit, reloadFromStorage, refreshLanguage };
}
