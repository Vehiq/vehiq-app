import { useEffect, useRef } from "react";

// Paczka 15A #5: while a modal is open, browser/phone "back" closes it instead of leaving the page.
// Nested modals: only the top-most one reacts. Returns close() for X/backdrop (goes through history too).
const stack = [];

export function useBackClose(onClose) {
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    const id = {};
    stack.push(id);
    // Idempotent per depth (React StrictMode mounts effects twice in dev).
    if (window.history.state?.sgDepth !== stack.length) {
      window.history.pushState({ ...(window.history.state || {}), sgDepth: stack.length }, "");
    }
    const onPop = (e) => {
      if (e.sgHandled || stack[stack.length - 1] !== id) return;
      e.sgHandled = true;
      stack.pop();
      cb.current();
    };
    const onKey = (e) => { if (e.key === "Escape" && stack[stack.length - 1] === id) window.history.back(); };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
    };
  }, []);
  return () => window.history.back();
}
