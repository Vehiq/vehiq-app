import DOMPurify from "dompurify";

const ALLOWED = { ALLOWED_TAGS: ["strong", "b", "ul", "li", "br", "p"], ALLOWED_ATTR: [] };
const esc = (s) => s.replace(/&(?!amp;|lt;|gt;|quot;|#39;)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Limited formatting: **bold**, "- " bullet lists, new lines. Never raw user HTML.
export function richToHtml(text) {
  const lines = esc(String(text || "")).split(/\r?\n/);
  let html = "", inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    const m = line.match(/^\s*[-•]\s+(.*)$/);
    if (m) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${m[1]}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    html += line ? `${line}<br>` : "<br>";
  }
  if (inList) html += "</ul>";
  return DOMPurify.sanitize(html.replace(/(<br>)+$/, ""), ALLOWED);
}

export const RichText = ({ text, className = "", testId }) =>
  text ? <div className={`rich-text ${className}`} data-testid={testId} dangerouslySetInnerHTML={{ __html: richToHtml(text) }} /> : null;
