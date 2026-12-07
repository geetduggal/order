// Milkdown editor font preference: sans (default) or serif. Only affects the
// note EDITOR surface (prose) — the rest of the app stays sans. Sets
// `data-editor-font` on <html>; CSS maps that to `--editor-font`. Persisted in
// localStorage and kept in sync across consumers via a window event (same
// pattern as theme / text-scale).

import { useEffect, useState } from "react";

export type EditorFont = "sans" | "serif";
const KEY = "order.editorFont";
const EVENT = "order:editor-font";

export function getEditorFont(): EditorFont {
  try { return localStorage.getItem(KEY) === "serif" ? "serif" : "sans"; }
  catch { return "sans"; }
}

/** Apply the choice to <html>, persist it, and notify listeners. */
export function applyEditorFont(f: EditorFont): EditorFont {
  document.documentElement.dataset.editorFont = f;
  try { localStorage.setItem(KEY, f); } catch { /* non-fatal */ }
  window.dispatchEvent(new CustomEvent<EditorFont>(EVENT, { detail: f }));
  return f;
}

/** React hook: the current editor-font choice, kept in sync via the event. */
export function useEditorFont(): EditorFont {
  const [f, setF] = useState<EditorFont>(getEditorFont);
  useEffect(() => {
    const on = (e: Event) => setF((e as CustomEvent<EditorFont>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return f;
}
