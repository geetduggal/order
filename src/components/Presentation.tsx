// Full-screen "slideshow" of a note (G31): each non-empty line becomes one
// slide shown as very large text. Arrow keys / space / click zones / swipe move
// between lines; Escape (or the close button) exits. Purely presentational —
// the parent extracts the lines from the note body and owns the open/close.

import { useEffect, useRef, useState, type TouchEvent as RTouchEvent } from "react";
import { ChevronLeft, ChevronRight, X as XIcon } from "lucide-react";

export function Presentation({ lines, onClose }: { lines: string[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const n = lines.length;
  const go = (d: number) => setI((v) => Math.max(0, Math.min(n - 1, v + d)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === " " || e.key === "PageDown") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); go(-1); }
      else if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);

  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: RTouchEvent) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; };
  const onTouchEnd = (e: RTouchEvent) => {
    const s = touch.current; touch.current = null; if (!s) return;
    const t = e.changedTouches[0]; const dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    go(dx < 0 ? 1 : -1);
  };

  if (n === 0) return null;
  return (
    <div className="present-overlay" role="dialog" aria-modal="true" aria-label="Presentation"
      onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <button type="button" className="present-close" onClick={onClose} aria-label="Exit presentation"><XIcon size={22} strokeWidth={2.2} /></button>
      <button type="button" className="present-zone present-prev" onClick={() => go(-1)} disabled={i === 0} aria-label="Previous">
        <ChevronLeft size={34} strokeWidth={2} />
      </button>
      <div className="present-stage" onClick={() => go(1)}>
        <span className={"present-text" + (lines[i].includes("\n") ? " is-block" : "")}>{lines[i]}</span>
      </div>
      <button type="button" className="present-zone present-next" onClick={() => go(1)} disabled={i === n - 1} aria-label="Next">
        <ChevronRight size={34} strokeWidth={2} />
      </button>
      <div className="present-progress">{i + 1} / {n}</div>
    </div>
  );
}
