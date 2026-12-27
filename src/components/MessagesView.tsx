// Messaging-style surface — the default interface. Progressive miller columns:
//   1. Folders: Notable Folders, most-recently-modified first.
//   2. Thread: the selected folder's notes ("scraps"). The cover + pinned notes
//      are a STICKY header; the rest is a chronological chat stream (oldest→
//      newest) auto-scrolled to the newest at the bottom. A composer sends text
//      or media, with an AI toggle to start an agent chat instead.
//   3. Right pane: the tapped scrap's full note OR a calendar (filtered to the
//      folder in a thread). Side-by-side on desktop; one column + back on phone.
// Purely presentational: the parent derives all data + the detail/calendar nodes.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties, type TouchEvent as RTouchEvent } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft, ChevronDown, ImagePlus, ArrowUp, MessageSquare, Image as ImageIcon,
  FileText, Filter as FilterIcon, X as XIcon, Settings as SettingsIcon,
  CalendarDays, Sparkles, Search as SearchIcon, LayoutGrid, ArrowDownToLine, ArrowUpToLine,
  Link2, Play, PanelRight, Maximize2, Minimize2, CheckSquare, Trash2, Combine, Check, MoreHorizontal, FolderTree, FolderOpen,
} from "lucide-react";

export interface Conversation {
  ref: string;
  color: string;
  time: string;
  preview: string;
  previewKind: "chat" | "image" | "note" | "empty";
  area: string;
  category: string;
}

export interface Message {
  id: string;
  path: string;
  title: string;
  time: string;
  kind: "cover" | "pinned" | "chat" | "image" | "html" | "note" | "link";
  future?: boolean;
  thumbUrl?: string;
  color: string;
  /** Images filed in the same second as this message (shared timestamp) —
   *  shown as thumbnails under the bubble instead of as their own rows. */
  attachments?: { path: string; thumbUrl: string; name: string }[];
}

interface Props {
  openFolder: string | null;
  openFolderColor?: string;
  frontierFolder: string;
  conversations: Conversation[];
  areas: string[];
  categories: string[];
  messages: Message[];
  availableFolders: { name: string; color: string }[];
  recentFolders?: string[];
  detailPath: string | null;
  detailNode: ReactNode;
  calendarOn: boolean;
  calendarNode: ReactNode;
  calAll: boolean;
  masonryOn: boolean;
  masonryNode: ReactNode;
  contentsOn: boolean;
  contentsNode: ReactNode;
  contentsAvailable: boolean;
  onToggleContents: () => void;
  filesOn: boolean;
  filesNode: ReactNode;
  filesAvailable: boolean;
  onToggleFiles: () => void;
  wide: boolean;
  onOpenFolder: (ref: string) => void;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  onOpenImage: (path: string) => void;
  onCloseDetail: () => void;
  onPresent: () => void;
  onCompose: (text: string, folder?: string, files?: File[]) => void;
  onComposeChat: (text: string, folder: string) => void;
  onRenameMessage: (path: string, title: string) => void;
  onMoveMessage: (path: string, folderRef: string) => void;
  onDeleteMessage: (path: string) => void;
  onDeleteMessages: (paths: string[]) => void;
  onMergeMessages: (paths: string[]) => void;
  onToggleCalendar: () => void;
  onToggleCalScope: () => void;
  onToggleMasonry: () => void;
  onExpandMasonry: () => void;
  onOpenSettings: () => void;
  onQuickSwitch: () => void;
  onOpenClassic: () => void;
  onSelectView: (v: "messages" | "pile" | "week") => void;
}

const KIND_BUCKET: Record<Message["kind"], "note" | "chat" | "html" | "image"> = {
  cover: "note", pinned: "note", note: "note", chat: "chat", html: "html", image: "image", link: "note",
};

function KindIcon({ kind }: { kind: Conversation["previewKind"] }) {
  if (kind === "chat") return <MessageSquare size={13} strokeWidth={2} />;
  if (kind === "image") return <ImageIcon size={13} strokeWidth={2} />;
  return null;
}

// A self-contained composer. `folder` is the target; when `availableFolders` is
// given it shows an inline destination picker. `onChat` (when present) enables a
// subtle AI toggle that routes a send to starting an agent chat.
function Composer({ folder, availableFolders, recentFolders, placeholder, onText, onChat }: {
  folder: string;
  availableFolders?: { name: string; color: string }[];
  recentFolders?: string[];
  placeholder: string;
  onText: (text: string, folder: string, files?: File[]) => void;
  onChat?: (text: string, folder: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [dest, setDest] = useState(folder);
  const [pickOpen, setPickOpen] = useState(false);
  const [pickQuery, setPickQuery] = useState("");
  const [ai, setAi] = useState(false);
  // Images/files staged for the NEXT send — they ride along with the message
  // text so the resulting note embeds them (shared timestamp → grouped).
  const [pending, setPending] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setDest(folder); }, [folder]);
  const addFiles = (files: File[]) => { if (files.length) setPending((p) => [...p, ...files]); };
  // Object URLs for image previews; revoked when the set changes / unmounts.
  const previews = useMemo(
    () => pending.map((f) => ({ file: f, isImage: f.type.startsWith("image/"), url: f.type.startsWith("image/") ? URL.createObjectURL(f) : "" })),
    [pending],
  );
  useEffect(() => () => { previews.forEach((p) => { if (p.url) URL.revokeObjectURL(p.url); }); }, [previews]);
  const send = () => {
    const t = draft.trim();
    if (!t && pending.length === 0) return;
    // AI chat is text-only; attachments always go through the note path.
    if (ai && onChat && pending.length === 0) onChat(t, dest);
    else onText(t, dest, pending.length ? pending : undefined);
    setDraft("");
    setPending([]);
  };
  return (
    <div className="msg-composer-wrap">
      {pending.length > 0 && (
        <div className="msg-attach-strip">
          {previews.map((p, i) => (
            <div key={i} className={"msg-attach-chip" + (p.isImage ? " is-image" : "")}>
              {p.isImage
                ? <img src={p.url} alt={p.file.name} />
                : <span className="msg-attach-file"><FileText size={14} strokeWidth={2} />{p.file.name}</span>}
              <button type="button" className="msg-attach-x" onClick={() => setPending((prev) => prev.filter((_, j) => j !== i))} aria-label={`Remove ${p.file.name}`}><XIcon size={12} strokeWidth={2.6} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="msg-composer">
        {availableFolders && (
          <div className="msg-dest">
            <button type="button" className="msg-dest-btn" onClick={() => { setPickQuery(""); setPickOpen(true); }} aria-expanded={pickOpen} title={`Send to ${dest || "…"}`}>
              <span className="msg-dest-dot" style={{ background: (availableFolders.find((f) => f.name === dest)?.color) }} />
              <span className="msg-dest-name">{dest || "Folder…"}</span>
              <ChevronDown size={13} strokeWidth={2} />
            </button>
            {pickOpen && createPortal(
              <div className="msg-dest-backdrop" onClick={() => setPickOpen(false)}>
                <div className="msg-dest-sheet" onClick={(e) => e.stopPropagation()}>
                  <div className="msg-dest-sheet-head">
                    <span>Send to…</span>
                    <button type="button" className="msg-dest-sheet-close" onClick={() => setPickOpen(false)} aria-label="Close"><XIcon size={16} strokeWidth={2.2} /></button>
                  </div>
                  <input className="msg-dest-search" placeholder="Filter folders…" value={pickQuery} onChange={(e) => setPickQuery(e.target.value)} />
                  <div className="msg-dest-list">
                    {availableFolders
                      .filter((f) => !pickQuery.trim() || f.name.toLowerCase().includes(pickQuery.trim().toLowerCase()))
                      .map((f) => (
                        <button key={f.name} type="button" className={"msg-dest-opt" + (f.name === dest ? " is-on" : "")} onClick={() => { setDest(f.name); setPickOpen(false); }}>
                          <span className="msg-dest-dot" style={{ background: f.color }} />
                          <span className="msg-dest-name">{f.name}</span>
                        </button>
                      ))}
                  </div>
                </div>
              </div>,
              document.body,
            )}
          </div>
        )}
        {onChat && (
          <button type="button" className={"msg-ai-toggle" + (ai ? " is-on" : "")} onClick={() => setAi((v) => !v)} title={ai ? "AI chat on — a send starts an agent chat" : "Start an AI chat"} aria-pressed={ai}>
            <Sparkles size={16} strokeWidth={2} />
          </button>
        )}
        <button type="button" className="msg-attach" onClick={() => fileRef.current?.click()} aria-label="Attach media">
          <ImagePlus size={18} strokeWidth={2} />
        </button>
        <input ref={fileRef} type="file" multiple style={{ display: "none" }}
          onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.currentTarget.value = ""; }} />
        <input
          className="msg-input"
          value={draft}
          placeholder={pending.length ? `Add a message (or send ${pending.length} file${pending.length > 1 ? "s" : ""})…` : (ai ? `Ask AI in ${dest}…` : placeholder)}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            // Stage every pasted file (image or otherwise) to ride with the next
            // send — they land as embeds in the message note, not separate rows.
            const files = Array.from(e.clipboardData.items)
              .filter((x) => x.kind === "file")
              .map((x) => x.getAsFile())
              .filter((f): f is File => !!f);
            if (files.length) { e.preventDefault(); addFiles(files); return; }
            // A big / multi-line paste can't survive the single-line input (it
            // strips newlines). Capture it whole and send it as one message —
            // the note keeps the full text in its body, filename truncated.
            const text = e.clipboardData.getData("text");
            if (text && (text.includes("\n") || text.length > 140)) {
              e.preventDefault();
              const base = draft.trim();
              const full = base ? `${base}\n${text}` : text;
              if (ai && onChat && pending.length === 0) onChat(full, dest);
              else onText(full, dest, pending.length ? pending : undefined);
              setDraft(""); setPending([]);
            }
          }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button type="button" className="msg-send" onClick={send} disabled={!draft.trim() && pending.length === 0} aria-label="Send">
          <ArrowUp size={18} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}

function MessageRow({ m, selected, editing, selecting, checked, onOpen, onOpenImage, onMenu, onToggleSelect, onCommitEdit, onCancelEdit }: {
  m: Message; selected: boolean; editing: boolean; selecting?: boolean; checked?: boolean; onOpen: () => void;
  onOpenImage?: (path: string) => void;
  onMenu: () => void; onToggleSelect?: () => void; onCommitEdit: (title: string) => void; onCancelEdit: () => void;
}) {
  const [draft, setDraft] = useState(m.title);
  useEffect(() => { if (editing) setDraft(m.title); }, [editing, m.title]);
  // Long-press (phone) / double-click / right-click (desktop) → actions menu.
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const startPress = () => {
    longPressed.current = false;
    if (selecting) return;
    pressTimer.current = setTimeout(() => { longPressed.current = true; onMenu(); }, 500);
  };
  const clearPress = () => { if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null; } };

  if (editing) {
    return (
      <div className={"msg-row kind-" + m.kind + " is-editing"} style={{ "--msg-accent": m.color } as CSSProperties}>
        {m.thumbUrl && <img className="msg-thumb" src={m.thumbUrl} alt="" loading="lazy" />}
        {!m.thumbUrl && m.kind === "html" && <span className="msg-ficon"><FileText size={16} strokeWidth={2} /></span>}
        <input
          className="msg-row-edit"
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); onCommitEdit(draft); }
            else if (e.key === "Escape") { e.preventDefault(); onCancelEdit(); }
          }}
          onBlur={() => onCommitEdit(draft)}
        />
      </div>
    );
  }
  const selectable = selecting && m.kind !== "cover";
  return (
    <button type="button" className={"msg-row kind-" + m.kind + (selected ? " is-selected" : "") + (selectable ? " is-selecting" : "") + (checked ? " is-checked" : "") + (m.future ? " is-future" : "")} style={{ "--msg-accent": m.color } as CSSProperties}
      onClick={() => { if (longPressed.current) { longPressed.current = false; return; } if (selectable) { onToggleSelect?.(); return; } if (selecting) return; onOpen(); }}
      onDoubleClick={(e) => { e.preventDefault(); if (!selecting) onMenu(); }}
      onTouchStart={startPress} onTouchEnd={clearPress} onTouchMove={clearPress} onContextMenu={(e) => { e.preventDefault(); if (!selecting) onMenu(); }}>
      {selectable && <span className={"msg-check" + (checked ? " is-on" : "")} aria-hidden>{checked && <Check size={13} strokeWidth={3} />}</span>}
      {m.kind === "link" && m.thumbUrl && (
        <span className="msg-link-media"><img className="msg-thumb" src={m.thumbUrl} alt="" loading="lazy" /><span className="msg-play" aria-hidden><Play size={20} strokeWidth={2.4} fill="currentColor" /></span></span>
      )}
      {m.kind !== "link" && m.thumbUrl && <img className="msg-thumb" src={m.thumbUrl} alt="" loading="lazy" />}
      {!m.thumbUrl && m.kind === "link" && <span className="msg-ficon"><Link2 size={16} strokeWidth={2} /></span>}
      {!m.thumbUrl && m.kind === "html" && <span className="msg-ficon"><FileText size={16} strokeWidth={2} /></span>}
      <span className="msg-row-body">
        <span className="msg-row-title">{m.title || "Untitled"}</span>
        {m.attachments && m.attachments.length > 0 && (
          <span className="msg-attachments">
            {m.attachments.map((a) => (
              <img key={a.path} className="msg-attachment-thumb" src={a.thumbUrl} alt={a.name} loading="lazy"
                onClick={(e) => { if (selecting) return; e.stopPropagation(); onOpenImage?.(a.path); }} />
            ))}
          </span>
        )}
        <span className="msg-row-meta">
          {m.kind === "chat" && <span className="msg-ai">AI</span>}
          {(m.kind === "cover" || m.kind === "pinned") && <span className="msg-tag">{m.kind}</span>}
          {m.attachments && m.attachments.length > 0 && <span className="msg-tag"><ImageIcon size={11} strokeWidth={2} />{m.attachments.length}</span>}
          <span className="msg-row-time">{m.time}</span>
        </span>
      </span>
    </button>
  );
}

export function MessagesView({
  openFolder, openFolderColor, frontierFolder, conversations, areas, categories, messages,
  availableFolders, recentFolders, detailPath, detailNode, calendarOn, calendarNode, calAll,
  masonryOn, masonryNode, contentsOn, contentsNode, contentsAvailable, onToggleContents,
  filesOn, filesNode, filesAvailable, onToggleFiles, wide,
  onOpenFolder, onBack, onOpenNote, onOpenImage, onCloseDetail, onPresent, onCompose, onComposeChat,
  onRenameMessage, onMoveMessage, onDeleteMessage, onDeleteMessages, onMergeMessages, onToggleCalendar, onToggleCalScope, onToggleMasonry, onExpandMasonry, onOpenSettings, onQuickSwitch, onOpenClassic, onSelectView,
}: Props) {
  const threadRef = useRef<HTMLDivElement>(null);
  const laterRef = useRef<HTMLDivElement>(null); // B5: present/future boundary
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [menuMsg, setMenuMsg] = useState<Message | null>(null);
  // Message being moved to another folder (shows a folder picker), + its filter.
  const [moveMsg, setMoveMsg] = useState<Message | null>(null);
  const [moveQuery, setMoveQuery] = useState("");
  // B3: multi-select mode — pick messages to delete or merge into one note.
  const [selectMode, setSelectMode] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const toggleSel = (path: string) => setSel((prev) => { const n = new Set(prev); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const exitSelect = () => { setSelectMode(false); setSel(new Set()); };
  useEffect(() => { setSelectMode(false); setSel(new Set()); }, [openFolder]);
  // On desktop a tapped note opens as a right-hand side pane (Slack-style)
  // beside the thread; the user can then expand it to full screen. On phone it
  // is always full screen. `detailFull` only applies on wide screens.
  const [detailFull, setDetailFull] = useState(false);
  useEffect(() => { setDetailFull(false); }, [detailPath]);
  const rowEditProps = (m: Message) => ({
    editing: editingPath === m.path,
    onMenu: () => setMenuMsg(m),
    onCommitEdit: (title: string) => { setEditingPath(null); const t = title.trim(); if (t && t !== m.title) onRenameMessage(m.path, t); },
    onCancelEdit: () => setEditingPath(null),
  });
  const takeoverBodyRef = useRef<HTMLDivElement>(null);
  // When the masonry takeover mounts, its cards load their bodies async; nudge
  // the grid-layout engine to re-measure once they've painted so the masonry
  // row-spans aren't frozen at the empty/0-height first measure.
  useEffect(() => {
    if (!masonryOn) return;
    const t1 = setTimeout(() => window.dispatchEvent(new Event("resize")), 120);
    const t2 = setTimeout(() => window.dispatchEvent(new Event("resize")), 500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [masonryOn, openFolder]);
  const scrollThreadBottom = () => { const el = threadRef.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); };
  const scrollThreadTop = () => { const el = threadRef.current; if (el) el.scrollTo({ top: 0, behavior: "smooth" }); };
  const scrollMasonryTop = () => { const el = takeoverBodyRef.current; if (el) el.scrollTo({ top: 0, behavior: "smooth" }); };
  const scrollMasonryBottom = () => {
    onExpandMasonry();
    // Let the newly-revealed cards mount + the masonry relayout before scrolling.
    setTimeout(() => { const el = takeoverBodyRef.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }, 220);
  };

  const [fOpen, setFOpen] = useState(false);
  const [fQuery, setFQuery] = useState("");
  const [fArea, setFArea] = useState("");
  const [fCategory, setFCategory] = useState("");
  const [sOpen, setSOpen] = useState(false);
  const [mOpen, setMOpen] = useState(false);
  const [sQuery, setSQuery] = useState("");
  const [sKinds, setSKinds] = useState<Set<string>>(new Set());
  const toggleKind = (k: string) => setSKinds((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const convShown = conversations.filter((c) =>
    (!fQuery.trim() || c.ref.toLowerCase().includes(fQuery.trim().toLowerCase())) &&
    (!fArea || c.area === fArea) && (!fCategory || c.category === fCategory));

  // Cover + pinned are a sticky header; the rest is the chat stream.
  const pinned = messages.filter((m) => m.kind === "cover" || m.kind === "pinned");
  const stream = messages.filter((m) => m.kind !== "cover" && m.kind !== "pinned")
    .filter((m) => (!sQuery.trim() || m.title.toLowerCase().includes(sQuery.trim().toLowerCase())) && (sKinds.size === 0 || sKinds.has(KIND_BUCKET[m.kind])));
  // B5: present scraps, then a "Later" divider, then future-scheduled scraps.
  const streamPast = stream.filter((m) => !m.future);
  const streamFuture = stream.filter((m) => m.future);

  // Always land at the bottom (newest) EVERY time the thread appears — a fresh
  // open, a folder switch, OR a remount (e.g. returning from a full-screen note
  // on a phone, where deps don't change). Driven off the element's mount (ref
  // callback) + folder change, and pinned repeatedly across async image/layout
  // settling via rAF, timers, a ResizeObserver, and image-load — until the user
  // scrolls up themselves.
  const stickBottomRef = useRef(true);
  const threadCleanup = useRef<(() => void) | null>(null);
  const pinThread = useCallback(() => {
    const el = threadRef.current;
    if (!el || !stickBottomRef.current) return;
    // B5: if there's a "Later" (future) divider, land at the present/future
    // boundary — the divider at the bottom edge — so the newest PAST scrap is in
    // view and the future sits just below, waiting to be scrolled into. With no
    // future scraps, land at the very bottom as before.
    const later = laterRef.current;
    if (later) {
      const r = later.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      el.scrollTop = Math.max(0, el.scrollTop + (r.bottom - er.top) - el.clientHeight + 8);
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, []);
  const pinToBottom = useCallback(() => {
    stickBottomRef.current = true; // a (re)appearance ALWAYS forces the bottom
    pinThread();
    requestAnimationFrame(() => { pinThread(); requestAnimationFrame(pinThread); });
    for (const t of [50, 150, 300, 600, 1000]) setTimeout(pinThread, t);
  }, [pinThread]);
  const setThreadEl = useCallback((el: HTMLDivElement | null) => {
    threadCleanup.current?.(); threadCleanup.current = null;
    threadRef.current = el;
    if (!el) return;
    pinToBottom();
    const onScroll = () => { stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(pinThread) : null;
    if (ro) { ro.observe(el); el.querySelectorAll("*").forEach((n) => ro.observe(n)); }
    const imgs = Array.from(el.querySelectorAll("img"));
    const onImg = () => pinThread();
    imgs.forEach((img) => { if (!img.complete) img.addEventListener("load", onImg); });
    threadCleanup.current = () => { el.removeEventListener("scroll", onScroll); ro?.disconnect(); imgs.forEach((img) => img.removeEventListener("load", onImg)); };
  }, [pinToBottom, pinThread]);
  // Folder switch reuses the same element (no remount) → force bottom here too.
  useEffect(() => { pinToBottom(); }, [openFolder, pinToBottom]);
  // A new message while already at the bottom keeps you pinned (doesn't yank
  // you down if you've scrolled up to read).
  useEffect(() => { pinThread(); }, [stream.length, pinThread]);

  // Ordered note paths for swipe navigation in the full-screen detail (pinned
  // header first, then the chronological stream — the visible order).
  const navPaths = messages.map((m) => m.path);
  const navIndex = detailPath ? navPaths.indexOf(detailPath) : -1;
  const goPrevNote = () => { if (navIndex > 0) onOpenNote(navPaths[navIndex - 1]); };
  const goNextNote = () => { if (navIndex >= 0 && navIndex < navPaths.length - 1) onOpenNote(navPaths[navIndex + 1]); };

  // Calendar / masonry REPLACE the message thread (they take its place in the
  // main area) rather than opening as an extra column beside it. A single note
  // is a full-screen overlay. The folders list stays as left-nav on desktop.
  const takeover = calendarOn || masonryOn || contentsOn || filesOn;
  const noteDetail = detailPath != null && !takeover;
  const showFolders = wide ? !noteDetail : (!openFolder && !takeover && !noteDetail);
  const showThread = !!openFolder && !takeover && (wide || !noteDetail);
  const showTakeover = takeover;

  const foldersCol = showFolders && (
    <div className="msg-col msg-col-folders">
      <div className="messages-head">
        <span className="msg-col-title">Folders</span>
        <button type="button" className="msg-filter-btn" onClick={onQuickSwitch} aria-label="Quick switch folder"><SearchIcon size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (fArea || fCategory || fQuery ? " is-on" : "")} onClick={() => setFOpen((v) => !v)} aria-label="Filter folders"><FilterIcon size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (calendarOn && !openFolder ? " is-on" : "")} onClick={onToggleCalendar} aria-label="Calendar"><CalendarDays size={16} strokeWidth={2} /></button>
        <button type="button" className="msg-filter-btn" onClick={onOpenClassic} aria-label="Classic notable-folder view"><PanelRight size={16} strokeWidth={2} /></button>
        <button type="button" className="msg-filter-btn" onClick={onOpenSettings} aria-label="Settings"><SettingsIcon size={16} strokeWidth={2} /></button>
      </div>
      {fOpen && (
        <div className="msg-filter">
          <div className="msg-filter-row">
            <input className="msg-filter-input" placeholder="Filter folders…" value={fQuery} onChange={(e) => setFQuery(e.target.value)} autoFocus />
            {(fQuery || fArea || fCategory) && <button type="button" className="msg-filter-clear" onClick={() => { setFQuery(""); setFArea(""); setFCategory(""); }} aria-label="Clear"><XIcon size={13} strokeWidth={2.2} /></button>}
          </div>
          {areas.length > 0 && <div className="msg-filter-chips">{areas.map((a) => <button key={a} type="button" className={"msg-chip" + (fArea === a ? " is-on" : "")} onClick={() => setFArea(fArea === a ? "" : a)}>{a}</button>)}</div>}
          {categories.length > 0 && <div className="msg-filter-chips">{categories.map((c) => <button key={c} type="button" className={"msg-chip" + (fCategory === c ? " is-on" : "")} onClick={() => setFCategory(fCategory === c ? "" : c)}>{c}</button>)}</div>}
        </div>
      )}
      <div className="msg-conv-list">
        {convShown.length === 0 && <div className="msg-empty">No matching folders.</div>}
        {convShown.map((c) => (
          <button key={c.ref} type="button" className={"msg-conv-row" + (openFolder === c.ref ? " is-selected" : "")} onClick={() => onOpenFolder(c.ref)}>
            <span className="msg-conv-dot" style={{ background: c.color }} />
            <span className="msg-conv-main">
              <span className="msg-conv-top"><span className="msg-conv-name">{c.ref}</span><span className="msg-conv-time">{c.time}</span></span>
              <span className="msg-conv-preview"><KindIcon kind={c.previewKind} /><span className="msg-conv-preview-text">{c.preview}</span></span>
            </span>
          </button>
        ))}
      </div>
      {frontierFolder && (
        <Composer folder={frontierFolder} availableFolders={availableFolders} recentFolders={recentFolders}
          placeholder="Capture…" onText={(t, f, files) => onCompose(t, f, files)} />
      )}
    </div>
  );

  const threadCol = showThread && openFolder && (
    <div className="msg-col msg-col-thread">
      <div className="messages-head">
        <button type="button" className="msg-back" onClick={onBack} aria-label={wide ? "Close folder" : "Back to folders"} title={wide ? "Close folder" : "Back to folders"}><ChevronLeft size={18} strokeWidth={2} /></button>
        <span className="msg-thread-title"><span className="msg-conv-dot" style={{ background: openFolderColor }} />{openFolder}</span>
        <button type="button" className="msg-filter-btn" onClick={onQuickSwitch} aria-label="Quick switch folder"><SearchIcon size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (calendarOn ? " is-on" : "")} onClick={onToggleCalendar} aria-label="Calendar for this folder"><CalendarDays size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (masonryOn ? " is-on" : "")} onClick={onToggleMasonry} aria-label="Masonry view of this folder"><LayoutGrid size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (mOpen || sQuery || sKinds.size || selectMode || contentsOn || filesOn ? " is-on" : "")} onClick={() => setMOpen((v) => !v)} aria-label="More actions"><MoreHorizontal size={16} strokeWidth={2} /></button>
      </div>
      {mOpen && (
        <div className="msg-overflow">
          {filesAvailable && <button type="button" className={"msg-overflow-item" + (filesOn ? " is-on" : "")} onClick={() => { setMOpen(false); onToggleFiles(); }}><FolderOpen size={16} strokeWidth={2} />Browse files</button>}
          {contentsAvailable && <button type="button" className={"msg-overflow-item" + (contentsOn ? " is-on" : "")} onClick={() => { setMOpen(false); onToggleContents(); }}><FolderTree size={16} strokeWidth={2} />Folder contents</button>}
          <button type="button" className="msg-overflow-item" onClick={() => { setMOpen(false); scrollThreadTop(); }}><ArrowUpToLine size={16} strokeWidth={2} />Scroll to top</button>
          <button type="button" className="msg-overflow-item" onClick={() => { setMOpen(false); scrollThreadBottom(); }}><ArrowDownToLine size={16} strokeWidth={2} />Scroll to bottom</button>
          <button type="button" className={"msg-overflow-item" + (sQuery || sKinds.size ? " is-on" : "")} onClick={() => { setMOpen(false); setSOpen((v) => !v); }}><FilterIcon size={16} strokeWidth={2} />Filter scraps</button>
          <button type="button" className={"msg-overflow-item" + (selectMode ? " is-on" : "")} onClick={() => { setMOpen(false); if (selectMode) exitSelect(); else setSelectMode(true); }}><CheckSquare size={16} strokeWidth={2} />Select messages</button>
        </div>
      )}
      {sOpen && (
        <div className="msg-filter">
          <div className="msg-filter-row">
            <input className="msg-filter-input" placeholder="Filter scraps…" value={sQuery} onChange={(e) => setSQuery(e.target.value)} autoFocus />
            {(sQuery || sKinds.size > 0) && <button type="button" className="msg-filter-clear" onClick={() => { setSQuery(""); setSKinds(new Set()); }} aria-label="Clear"><XIcon size={13} strokeWidth={2.2} /></button>}
          </div>
          <div className="msg-filter-chips">{([["note", "Notes"], ["chat", "Chat"], ["html", "HTML"], ["image", "Image"]] as const).map(([k, label]) => <button key={k} type="button" className={"msg-chip" + (sKinds.has(k) ? " is-on" : "")} onClick={() => toggleKind(k)}>{label}</button>)}</div>
        </div>
      )}
      {pinned.length > 0 && (
        <div className="msg-pinned">
          {pinned.map((m) => <MessageRow key={m.id} m={m} selected={detailPath === m.path} selecting={selectMode} checked={sel.has(m.path)} onToggleSelect={() => toggleSel(m.path)} onOpen={() => onOpenNote(m.path)} onOpenImage={onOpenImage} {...rowEditProps(m)} />)}
        </div>
      )}
      <div className="msg-thread" ref={setThreadEl}>
        {stream.length === 0 && <div className="msg-empty">No scraps yet. Say something below.</div>}
        {streamPast.map((m) => <MessageRow key={m.id} m={m} selected={detailPath === m.path} selecting={selectMode} checked={sel.has(m.path)} onToggleSelect={() => toggleSel(m.path)} onOpen={() => onOpenNote(m.path)} onOpenImage={onOpenImage} {...rowEditProps(m)} />)}
        {streamFuture.length > 0 && <div className="msg-later" ref={laterRef}><span>Later</span></div>}
        {streamFuture.map((m) => <MessageRow key={m.id} m={m} selected={detailPath === m.path} selecting={selectMode} checked={sel.has(m.path)} onToggleSelect={() => toggleSel(m.path)} onOpen={() => onOpenNote(m.path)} onOpenImage={onOpenImage} {...rowEditProps(m)} />)}
      </div>
      {selectMode ? (
        <div className="msg-select-bar">
          <button type="button" className="msg-select-cancel" onClick={exitSelect}>Cancel</button>
          <span className="msg-select-count">{sel.size} selected</span>
          <button type="button" className="msg-select-act" disabled={sel.size < 2} onClick={() => { const paths = [...sel]; exitSelect(); onMergeMessages(paths); }} title="Merge into one note (each a bullet)"><Combine size={16} strokeWidth={2} />Merge</button>
          <button type="button" className="msg-select-act is-danger" disabled={sel.size === 0} onClick={() => { const paths = [...sel]; exitSelect(); onDeleteMessages(paths); }}><Trash2 size={16} strokeWidth={2} />Delete</button>
        </div>
      ) : (
        <Composer folder={openFolder} placeholder={`Message ${openFolder}…`}
          onText={(t, _f, files) => onCompose(t, openFolder, files)} onChat={(t) => onComposeChat(t, openFolder)} />
      )}
    </div>
  );

  const closeTakeover = calendarOn ? onToggleCalendar : contentsOn ? onToggleContents : filesOn ? onToggleFiles : onToggleMasonry;
  const takeoverLabel = calendarOn ? (openFolder ? (calAll ? "Calendar · All" : `Calendar · ${openFolder}`) : "Calendar")
    : contentsOn ? (openFolder ? `Contents · ${openFolder}` : "Contents")
    : filesOn ? (openFolder ? `Files · ${openFolder}` : "Files")
    : (openFolder ? `Grid · ${openFolder}` : "Grid");
  // Calendar / masonry take the thread's place in the main area.
  const takeoverCol = showTakeover && (
    <div className={"msg-col msg-col-takeover" + (!wide ? " is-fullscreen" : "")}>
      <div className="messages-head">
        <button type="button" className="msg-back" onClick={closeTakeover} aria-label="Back to messages"><ChevronLeft size={18} strokeWidth={2} /></button>
        <span className="msg-thread-title">{takeoverLabel}</span>
        {calendarOn && openFolder && (
          <button type="button" className={"msg-scope-toggle" + (calAll ? " is-on" : "")} onClick={onToggleCalScope}
            title={calAll ? "Showing all folders — tap to scope to this folder" : `Showing ${openFolder} — tap for all folders`}>
            {calAll ? "All folders" : openFolder}
          </button>
        )}
        <button type="button" className="msg-filter-btn" onClick={onQuickSwitch} aria-label="Quick switch folder"><SearchIcon size={16} strokeWidth={2} /></button>
        {masonryOn && <button type="button" className="msg-filter-btn" onClick={scrollMasonryTop} aria-label="Scroll to top of folder"><ArrowUpToLine size={16} strokeWidth={2} /></button>}
        {masonryOn && <button type="button" className="msg-filter-btn" onClick={scrollMasonryBottom} aria-label="Scroll to bottom of folder"><ArrowDownToLine size={16} strokeWidth={2} /></button>}
        <button type="button" className="msg-detail-close" onClick={closeTakeover} aria-label="Back to messages"><XIcon size={16} strokeWidth={2.2} /></button>
      </div>
      <div className="messages-detail-body" ref={takeoverBodyRef} key={calendarOn ? "cal" : contentsOn ? "contents" : filesOn ? "files" : "grid"}>
        {calendarOn ? calendarNode : contentsOn ? contentsNode : filesOn ? filesNode : masonryNode}
      </div>
    </div>
  );

  // Swipe left/right to move between notes (full-screen note only). A mostly-
  // horizontal drag past the threshold flips to the prev/next scrap.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: RTouchEvent) => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY }; };
  const onTouchEnd = (e: RTouchEvent) => {
    const s = touch.current; touch.current = null;
    if (!s) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) goNextNote(); else goPrevNote();
  };
  // A single note is ALWAYS a full-screen overlay (even on desktop).
  const detailIsFull = !wide || detailFull;
  const noteCol = noteDetail && (
    <div className={"msg-col msg-col-detail" + (detailIsFull ? " is-fullscreen" : "")}>
      <div className="messages-detail-head">
        <button type="button" className="msg-back" onClick={onCloseDetail} aria-label="Close"><ChevronLeft size={18} strokeWidth={2} /></button>
        <span className="msg-detail-spacer" />
        {wide && (
          <button type="button" className="msg-filter-btn" onClick={() => setDetailFull((v) => !v)} aria-label={detailFull ? "Exit full screen" : "Full screen"} title={detailFull ? "Exit full screen" : "Full screen"}>
            {detailFull ? <Minimize2 size={16} strokeWidth={2} /> : <Maximize2 size={16} strokeWidth={2} />}
          </button>
        )}
        <button type="button" className="msg-filter-btn" onClick={onPresent} aria-label="Present (slideshow)" title="Present — each line as a big slide"><Play size={16} strokeWidth={2} /></button>
        <button type="button" className="msg-filter-btn" onClick={onQuickSwitch} aria-label="Quick switch folder"><SearchIcon size={16} strokeWidth={2} /></button>
        <button type="button" className="msg-detail-close" onClick={onCloseDetail} aria-label="Close note">
          <XIcon size={16} strokeWidth={2.2} />
        </button>
      </div>
      <div className="messages-detail-body" key={detailPath ?? "none"} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {detailNode}
      </div>
    </div>
  );

  return (
    <div className={"messages-view" + (wide && !openFolder && !takeover && !noteDetail ? " only-folders" : "")}>
      {foldersCol}
      {threadCol}
      {takeoverCol}
      {noteCol}
      {menuMsg && createPortal(
        <div className="msg-dest-backdrop" onClick={() => setMenuMsg(null)}>
          <div className="msg-dest-sheet msg-action-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="msg-action-title">{menuMsg.title || "Untitled"}</div>
            <button type="button" className="msg-action" onClick={() => { const m = menuMsg; setMenuMsg(null); onOpenNote(m.path); }}>Open</button>
            {menuMsg.kind !== "cover" && (
              <button type="button" className="msg-action" onClick={() => { const m = menuMsg; setMenuMsg(null); setEditingPath(m.path); }}>Rename</button>
            )}
            {menuMsg.kind !== "cover" && (
              <button type="button" className="msg-action" onClick={() => { const m = menuMsg; setMenuMsg(null); setMoveQuery(""); setMoveMsg(m); }}>Move to folder…</button>
            )}
            {menuMsg.kind !== "cover" && (
              <button type="button" className="msg-action" onClick={() => { const m = menuMsg; setMenuMsg(null); setSelectMode(true); setSel(new Set([m.path])); }}>Select…</button>
            )}
            {menuMsg.kind !== "cover" && (
              <button type="button" className="msg-action msg-action-danger" onClick={() => { const m = menuMsg; setMenuMsg(null); onDeleteMessage(m.path); }}>Delete</button>
            )}
            <button type="button" className="msg-action msg-action-cancel" onClick={() => setMenuMsg(null)}>Cancel</button>
          </div>
        </div>,
        document.body,
      )}
      {moveMsg && createPortal(
        <div className="msg-dest-backdrop" onClick={() => setMoveMsg(null)}>
          <div className="msg-dest-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="msg-dest-sheet-head">
              <span>Move “{moveMsg.title || "Untitled"}” to…</span>
              <button type="button" className="msg-dest-sheet-close" onClick={() => setMoveMsg(null)} aria-label="Close"><XIcon size={16} strokeWidth={2.2} /></button>
            </div>
            <input className="msg-dest-search" placeholder="Filter folders…" value={moveQuery} onChange={(e) => setMoveQuery(e.target.value)} autoFocus />
            <div className="msg-dest-list">
              {availableFolders
                .filter((f) => f.name !== openFolder && (!moveQuery.trim() || f.name.toLowerCase().includes(moveQuery.trim().toLowerCase())))
                .map((f) => (
                  <button key={f.name} type="button" className="msg-dest-opt" onClick={() => { const m = moveMsg; setMoveMsg(null); onMoveMessage(m.path, f.name); }}>
                    <span className="msg-dest-dot" style={{ background: f.color }} />
                    <span className="msg-dest-name">{f.name}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
