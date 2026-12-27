// Shows one line of a note as Markdown, and converts character positions between the
// source of a line and what is shown (the marks "# ", "- " and "1. " are not shown).

function renderInlineMarkdown(value) {
  return escapeHTML(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}
function markdownToHTML(value) {
  const lines = String(value || "").split(/\r?\n/);
  const html = [];
  let listType = "";
  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = "";
    }
  };
  const openList = (type) => {
    if (listType === type) return;
    closeList();
    html.push(`<${type}>`);
    listType = type;
  };
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      return;
    }
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      closeList();
      html.push(`<h${heading[1].length}>${renderInlineMarkdown(heading[2])}</h${heading[1].length}>`);
      return;
    }
    const listItem = trimmed.match(/^[-*]\s+(.+)$/);
    if (listItem) {
      openList("ul");
      html.push(`<li>${renderInlineMarkdown(listItem[1])}</li>`);
      return;
    }
    const orderedItem = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (orderedItem) {
      openList("ol");
      html.push(`<li>${renderInlineMarkdown(orderedItem[1])}</li>`);
      return;
    }
    closeList();
    html.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  });
  closeList();
  return html.join("");
}

/** HTML of one source line. Text is escaped; images are limited to data: and deepstudy-image: addresses. */
function markdownLineToHTML(value) {
  const raw = String(value || "");
  const trimmed = raw.trim();
  if (!trimmed) return "<br>";
  const obsidianImagePath = LongTaskUtils.parseObsidianImagePath(trimmed);
  if (obsidianImagePath) return `<span class="markdown-image-status">${escapeHTML(tr("imageImporting"))}</span>`;
  const image = trimmed.match(/^!\[([^\]]*)\]\((data:image\/[^)]+|deepstudy-image:\/\/[a-z0-9._-]+)\)$/i);
  if (image) {
    const alt = escapeHTML(image[1] || tr("pastedImageAlt"));
    const localId = image[2].match(/^deepstudy-image:\/\/([a-z0-9._-]+)$/i)?.[1];
    if (localId) return `<figure class="markdown-image"><img data-local-image="${escapeHTML(localId)}" alt="${alt}" /></figure>`;
    return `<figure class="markdown-image"><img src="${escapeHTML(image[2])}" alt="${alt}" /></figure>`;
  }
  const leading = raw.match(/^[\t ]+/)?.[0] || "";
  const body = raw.slice(leading.length);
  const heading = body.match(/^(#{1,3})\s+(.+)$/);
  if (heading) return `<h${heading[1].length}>${renderInlineMarkdown(heading[2])}</h${heading[1].length}>`;
  const listItem = body.match(/^[-*]\s+(.+)$/);
  if (listItem) return `<ul><li>${renderInlineMarkdown(listItem[1])}</li></ul>`;
  const orderedItem = body.match(/^(\d+)[.)]\s+(.+)$/);
  if (orderedItem) return `<ol start="${Number(orderedItem[1])}"><li>${renderInlineMarkdown(orderedItem[2])}</li></ol>`;
  return `<p>${renderInlineMarkdown(body) || "<br>"}</p>`;
}

/** Width of the leading white space; a tab counts as two. */
function noteLineIndentColumns(raw) {
  return (String(raw || "").match(/^[\t ]+/)?.[0] || "").split("").reduce((total, char) => total + (char === "\t" ? 2 : 1), 0);
}

/** Position in the source for a position in the shown text. */
function displayOffsetToRawOffset(raw, displayOffset) {
  const source = String(raw || "");
  const offset = Math.max(0, Number(displayOffset) || 0);
  const leading = source.match(/^[\t ]+/)?.[0] || "";
  const body = source.slice(leading.length);
  const heading = body.match(/^(#{1,3})\s+/);
  if (heading) return Math.min(source.length, leading.length + heading[0].length + offset);
  const unordered = body.match(/^[-*]\s+/);
  if (unordered) return Math.min(source.length, leading.length + unordered[0].length + offset);
  const ordered = body.match(/^\d+[.)]\s+/);
  if (ordered) return Math.min(source.length, leading.length + ordered[0].length + offset);
  return Math.min(source.length, leading.length + offset);
}

/** Position in the shown text for a position in the source. */
function rawOffsetToDisplayOffset(raw, rawOffset) {
  const source = String(raw || "");
  const offset = Math.min(source.length, Math.max(0, Number(rawOffset) || 0));
  const leading = source.match(/^[\t ]+/)?.[0] || "";
  const body = source.slice(leading.length);
  const heading = body.match(/^(#{1,3})\s+/);
  const unordered = body.match(/^[-*]\s+/);
  const ordered = body.match(/^\d+[.)]\s+/);
  const hiddenLength = leading.length + (heading?.[0].length || unordered?.[0].length || ordered?.[0].length || 0);
  return Math.max(0, Math.min(source.length - hiddenLength, offset - hiddenLength));
}
