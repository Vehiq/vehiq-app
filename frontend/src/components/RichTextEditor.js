import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Bold, List } from "lucide-react";

// Auto-capitalise first letter + collapse double spaces (mirrors backend tidy_text).
export const tidy = (s) => {
  const out = String(s || "").replace(/[ \t]{2,}/g, " ");
  const i = out.search(/\p{L}/u);
  return i >= 0 && i <= 4 ? out.slice(0, i) + out[i].toUpperCase() + out.slice(i + 1) : out;
};

export function RichTextEditor({ value, onChange, placeholder, testId = "rich-editor" }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const focusAt = (from, to) => setTimeout(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(from, to); } }, 0);
  const wrap = (before, after = "") => {
    const el = ref.current; if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const sel = value.slice(a, b) || t("timeline.editor.text");
    onChange(value.slice(0, a) + before + sel + after + value.slice(b));
    focusAt(a + before.length, a + before.length + sel.length);
  };
  const bullet = () => {
    const el = ref.current; const a = el?.selectionStart ?? value.length;
    const start = value.lastIndexOf("\n", a - 1) + 1;
    if (value.slice(start, start + 2) === "- ") { focusAt(a, a); return; }
    onChange(value.slice(0, start) + "- " + value.slice(start));
    focusAt(a + 2, a + 2);
  };
  return (
    <div className="rounded-md border border-vehiq-border bg-vehiq-bg/40">
      <div className="flex gap-1 p-1 border-b border-vehiq-border">
        <button type="button" onClick={() => wrap("**", "**")} className="w-9 h-9 inline-flex items-center justify-center rounded hover:bg-vehiq-card text-vehiq-text" title={t("timeline.editor.bold")} data-testid={`${testId}-bold`}><Bold size={14} /></button>
        <button type="button" onClick={bullet} className="w-9 h-9 inline-flex items-center justify-center rounded hover:bg-vehiq-card text-vehiq-text" title={t("timeline.editor.list")} data-testid={`${testId}-list`}><List size={14} /></button>
      </div>
      <textarea ref={ref} rows={3} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
        className="w-full bg-transparent p-2 text-sm text-vehiq-text outline-none resize-y" data-testid={testId} />
    </div>
  );
}
