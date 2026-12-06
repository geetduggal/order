// Full-screen image inspector.
//   - Edit mode (a List NF image): Replace / Delete / Caption, windowed frame.
//   - Viewer mode (chat/preview, when `images` is supplied): a clean full-screen
//     viewer with pinch / double-tap zoom, drag-to-pan, and left/right swipe
//     between the images (with a slide cue). Closed by Esc, the × (safe-area
//     inset), or a tap on the empty backdrop.
//
// During an active gesture the transform is written straight to the DOM (no
// React re-render per move) so pinch/pan track the finger smoothly; the final
// value is committed to React state when the gesture ends.

import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { ImagePlus, Trash2, X as XIcon, Copy as CopyIcon, Check, ChevronLeft, ChevronRight } from "lucide-react";

interface Props {
  imageUrl: string;
  images?: string[];
  index?: number;
  onIndex?: (i: number) => void;
  initialCaption?: string;
  onCaptionChange: (next: string) => void;
  onReplaceImage?: (file: File) => Promise<string>;
  onDeleteItem?: () => void;
  onClose: () => void;
  readOnly?: boolean;
}

const MAX_SCALE = 8;

export function ImageInspector({
  imageUrl, images, index, onIndex, initialCaption, onCaptionChange, onReplaceImage, onDeleteItem, onClose, readOnly,
}: Props) {
  const gallery = Array.isArray(images) && images.length > 0;
  const idx = gallery ? Math.min(Math.max(0, index ?? 0), images!.length - 1) : 0;
  const current = gallery ? images![idx] : imageUrl;

  const [caption, setCaption] = useState(initialCaption ?? "");
  const [scale, setScale] = useState(1);
  const [dir, setDir] = useState(0); // slide-cue direction for the last swipe
  const [uploading, setUploading] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captionRef = useRef(initialCaption ?? "");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const [copied, setCopied] = useState(false);

  // Live transform (mutated during gestures, applied straight to the DOM).
  const live = useRef({ scale: 1, tx: 0, ty: 0 });
  const ptrs = useRef<Map<number, { x: number; y: number }>>(new Map());
  const g = useRef<{ dist: number; scale: number; mid: { x: number; y: number }; tx: number; ty: number; startX: number; startY: number; moved: boolean } | null>(null);
  const lastTap = useRef(0);

  function applyTransform(animate: boolean) {
    const el = imgRef.current;
    if (!el) return;
    el.style.transition = animate ? "transform 0.16s var(--ease-out)" : "none";
    const { scale: s, tx, ty } = live.current;
    el.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    if (pctRef.current) pctRef.current.textContent = `${Math.round(s * 100)}%`;
  }

  // Reset zoom/pan whenever the shown image changes.
  useEffect(() => {
    live.current = { scale: 1, tx: 0, ty: 0 };
    setScale(1);
    applyTransform(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  // Commit a discrete (button / double-tap) scale change, animated.
  function setZoom(next: number, resetPan = false) {
    const s = Math.min(MAX_SCALE, Math.max(1, next));
    live.current.scale = s;
    if (resetPan || s <= 1.02) { live.current.tx = 0; live.current.ty = 0; }
    setScale(s);
    applyTransform(true);
  }

  async function copyImage() {
    const img = imgRef.current;
    if (!img || !img.naturalWidth) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d"); if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, "image/png"));
      if (!blob) return;
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopied(true); setTimeout(() => setCopied(false), 1400);
    } catch (err) { console.error("copy image failed:", err); }
  }

  const go = (d: number) => {
    if (!gallery || !onIndex) return;
    const n = idx + d;
    if (n < 0 || n >= images!.length) return;
    setDir(d);
    onIndex(n);
  };

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (gallery && e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (gallery && e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    }
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gallery, idx, images]);

  function close() {
    const next = caption.trim();
    if (next !== (captionRef.current ?? "").trim()) onCaptionChange(next);
    onClose();
  }

  // ---- pointer gestures: pinch zoom, pan, swipe, double-tap ---------------
  function onPointerDown(e: RPointerEvent) {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.current.values()];
    const { scale: s, tx, ty } = live.current;
    if (pts.length === 1) {
      g.current = { dist: 0, scale: s, mid: { x: e.clientX, y: e.clientY }, tx, ty, startX: e.clientX, startY: e.clientY, moved: false };
    } else if (pts.length === 2) {
      const [a, b] = pts;
      g.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: s, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, tx, ty, startX: 0, startY: 0, moved: true };
    }
  }
  function onPointerMove(e: RPointerEvent) {
    if (!ptrs.current.has(e.pointerId) || !g.current) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.current.values()];
    const gc = g.current;
    if (pts.length >= 2) {
      const [a, b] = pts;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      live.current.scale = Math.min(MAX_SCALE, Math.max(1, gc.scale * (dist / (gc.dist || dist))));
      live.current.tx = gc.tx + (mid.x - gc.mid.x);
      live.current.ty = gc.ty + (mid.y - gc.mid.y);
      gc.moved = true;
      applyTransform(false);
    } else if (live.current.scale > 1.02) {
      const p = pts[0];
      live.current.tx = gc.tx + (p.x - gc.mid.x);
      live.current.ty = gc.ty + (p.y - gc.mid.y);
      gc.moved = true;
      applyTransform(false);
    } else {
      const p = pts[0];
      if (Math.abs(p.x - gc.startX) > 8) gc.moved = true;
    }
  }
  function onPointerUp(e: RPointerEvent) {
    const gc = g.current;
    const p = ptrs.current.get(e.pointerId);
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size > 0) return;
    if (gc && p) {
      if (live.current.scale <= 1.02) {
        const dx = p.x - gc.startX, dy = p.y - gc.startY;
        if (!gc.moved) {
          const now = Date.now();
          if (now - lastTap.current < 300) { lastTap.current = 0; setZoom(2.5); }
          else lastTap.current = now;
        } else if (gallery && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          go(dx < 0 ? 1 : -1);
        }
        live.current.tx = 0; live.current.ty = 0;
        applyTransform(true);
      } else {
        // commit zoomed scale to state (keeps React in sync for the % readout)
        setScale(live.current.scale);
      }
    }
    g.current = null;
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !onReplaceImage) return;
    setUploading(true);
    try {
      await onReplaceImage(file);
      const next = caption.trim();
      if (next !== (captionRef.current ?? "").trim()) onCaptionChange(next);
      onClose();
    } catch (err) { console.error("image replace failed:", err); }
    finally { setUploading(false); }
  }

  function onDeleteClick() {
    if (!onDeleteItem) return;
    if (confirmingDelete) {
      if (confirmTimerRef.current) { clearTimeout(confirmTimerRef.current); confirmTimerRef.current = null; }
      onDeleteItem(); onClose(); return;
    }
    setConfirmingDelete(true);
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = setTimeout(() => setConfirmingDelete(false), 4000);
  }

  function onWheel(e: React.WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(live.current.scale * (e.deltaY > 0 ? 0.9 : 1.1));
  }

  return (
    <div
      className={"img-inspector-backdrop" + (gallery ? " is-viewer" : "")}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className={"img-inspector-frame" + (gallery ? " is-viewer" : "")} onWheel={onWheel}>
        <button type="button" className="img-inspector-close" onClick={close} aria-label="Close" title="Close (Esc)">
          <XIcon size={18} strokeWidth={2} />
        </button>
        {gallery && images!.length > 1 && (
          <span className="img-inspector-count">{idx + 1} / {images!.length}</span>
        )}
        {gallery && images!.length > 1 && (
          <>
            <button type="button" className="img-inspector-arrow img-inspector-prev" onClick={() => go(-1)} disabled={idx <= 0} aria-label="Previous image"><ChevronLeft size={26} strokeWidth={2.2} /></button>
            <button type="button" className="img-inspector-arrow img-inspector-next" onClick={() => go(1)} disabled={idx >= images!.length - 1} aria-label="Next image"><ChevronRight size={26} strokeWidth={2.2} /></button>
          </>
        )}
        <div
          className="img-inspector-stage"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          style={{ touchAction: "none" }}
        >
          <img
            key={idx}
            ref={imgRef}
            src={current}
            alt={caption || ""}
            className={"img-inspector-img" + (dir > 0 ? " slide-next" : dir < 0 ? " slide-prev" : "")}
            draggable={false}
          />
        </div>
        <div className="img-inspector-controls">
          <div className="img-inspector-zoom">
            <button type="button" onClick={() => setZoom(live.current.scale * 0.8, true)} aria-label="Zoom out">−</button>
            <span ref={pctRef}>{Math.round(scale * 100)}%</span>
            <button type="button" onClick={() => setZoom(live.current.scale * 1.25)} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => setZoom(1, true)} aria-label="Reset zoom">⤺</button>
          </div>
          {!gallery && (
            <button type="button" className="img-inspector-action" onClick={copyImage} title="Copy image to clipboard">
              {copied ? <Check size={14} strokeWidth={2.4} /> : <CopyIcon size={14} strokeWidth={2.1} />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          )}
          {!gallery && (
            <input
              type="text"
              className="img-inspector-caption"
              value={caption}
              placeholder={readOnly ? "" : "Caption…"}
              onChange={(e) => setCaption(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); close(); } }}
              disabled={readOnly}
            />
          )}
          {!readOnly && !gallery && onReplaceImage && (
            <>
              <input ref={fileInputRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleFile} />
              <button type="button" className="img-inspector-action" onClick={() => fileInputRef.current?.click()} disabled={uploading} title="Replace this image">
                <ImagePlus size={14} strokeWidth={2.1} />
                <span>{uploading ? "Uploading…" : "Replace"}</span>
              </button>
            </>
          )}
          {!readOnly && !gallery && onDeleteItem && (
            <button type="button" className={"img-inspector-action img-inspector-action-delete" + (confirmingDelete ? " is-confirming" : "")} onClick={onDeleteClick} title={confirmingDelete ? "Click again to delete" : "Delete this image"}>
              <Trash2 size={14} strokeWidth={2.1} />
              <span>{confirmingDelete ? "Confirm" : "Delete"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
