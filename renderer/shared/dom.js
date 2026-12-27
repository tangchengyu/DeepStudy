// DOM helpers for the main page. timer.html and long-tasks.html have their own versions.

/** First element matching the selector, or null. */
const $ = (selector) => document.querySelector(selector);

/** All matching elements, as an array. */
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

/** True when the event comes from a field the user can type in. */
function isTyping(event) {
  return (
    ["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName) ||
    event.target?.isContentEditable
  );
}

/** Text made safe for use inside innerHTML. */
function escapeHTML(value) {
  const node = document.createElement("div");
  node.textContent = String(value);
  return node.innerHTML;
}
