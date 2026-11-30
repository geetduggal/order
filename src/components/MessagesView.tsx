// Messaging-style surface — the default interface. Progressive miller columns:
//   1. Folders: Notable Folders, most-recently-modified first.
//   2. Thread: the selected folder's notes ("scraps"). The cover + pinned notes
//      are a STICKY header; the rest is a chronological chat stream (oldest→
//      newest) auto-scrolled to the newest at the bottom. A composer sends text
//      or media, with an AI toggle to start an agent chat instead.
//   3. Right pane: the tapped scrap's full note OR a calendar (filtered to the
//      folder in a thread). Side-by-side on desktop; one column + back on phone.
// Purely presentational: the parent derives all data + the detail/calendar nodes.

import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft, ChevronDown, ImagePlus, ArrowUp, MessageSquare, Image as ImageIcon,
  FileText, Filter as FilterIcon, X as XIcon, Settings as SettingsIcon,
  CalendarDays, Sparkles,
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
  kind: "cover" | "pinned" | "chat" | "image" | "html" | "note";
  thumbUrl?: string;
  color: string;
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
  wide: boolean;
  onOpenFolder: (ref: string) => void;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  onCloseDetail: () => void;
  onCompose: (text: string, folder?: string) => void;
  onComposeFile: (file: File, folder?: string) => void;
  onComposeChat: (text: string, folder: string) => void;
  onToggleCalendar: () => void;
  onOpenSettings: () => void;
  onSelectView: (v: "messages" | "pile" | "week") => void;
}

const KIND_BUCKET: Record<Message["kind"], "note" | "chat" | "html" | "image"> = {
  cover: "note", pinned: "note", note: "note", chat: "chat", html: "html", image: "image",
};

function KindIcon({ kind }: { kind: Conversation["previewKind"] }) {
  if (kind === "chat") return <MessageSquare size={13} strokeWidth={2} />;
  if (kind === "image") return <ImageIcon size={13} strokeWidth={2} />;
  return null;
}

// A self-contained composer. `folder` is the target; when `availableFolders` is
// given it shows an inline destination picker. `onChat` (when present) enables a
// subtle AI toggle that routes a send to starting an agent chat.
function Composer({ folder, availableFolders, recentFolders, placeholder, onText, onFile, onChat }: {
  folder: string;
  availableFolders?: { name: string; color: string }[];
  recentFolders?: string[];
  placeholder: string;
  onText: (text: string, folder: string) => void;
  onFile: (file: File, folder: string) => void;
  onChat?: (text: string, folder: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [dest, setDest] = useState(folder);
  const [pickOpen, setPickOpen] = useState(false);
  const [pickQuery, setPickQuery] = useState("");
  const [ai, setAi] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setDest(folder); }, [folder]);
  const send = () => {
    const t = draft.trim(); if (!t) return;
    if (ai && onChat) onChat(t, dest); else onText(t, dest);
    setDraft("");
  };
  return (
    <div className="msg-composer-wrap">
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
        <input ref={fileRef} type="file" style={{ display: "none" }}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f, dest); e.currentTarget.value = ""; }} />
        <input
          className="msg-input"
          value={draft}
          placeholder={ai ? `Ask AI in ${dest}…` : placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => { const it = Array.from(e.clipboardData.items).find((x) => x.kind === "file"); if (it) { const f = it.getAsFile(); if (f) { e.preventDefault(); onFile(f, dest); } } }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button type="button" className="msg-send" onClick={send} disabled={!draft.trim()} aria-label="Send">
          <ArrowUp size={18} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}

function MessageRow({ m, selected, onOpen }: { m: Message; selected: boolean; onOpen: () => void }) {
  return (
    <button type="button" className={"msg-row kind-" + m.kind + (selected ? " is-selected" : "")} style={{ "--msg-accent": m.color } as CSSProperties} onClick={onOpen}>
      {m.thumbUrl && <img className="msg-thumb" src={m.thumbUrl} alt="" loading="lazy" />}
      {!m.thumbUrl && m.kind === "html" && <span className="msg-ficon"><FileText size={16} strokeWidth={2} /></span>}
      <span className="msg-row-body">
        <span className="msg-row-title">{m.title || "Untitled"}</span>
        <span className="msg-row-meta">
          {m.kind === "chat" && <span className="msg-ai">AI</span>}
          {(m.kind === "cover" || m.kind === "pinned") && <span className="msg-tag">{m.kind}</span>}
          <span className="msg-row-time">{m.time}</span>
        </span>
      </span>
    </button>
  );
}

export function MessagesView({
  openFolder, openFolderColor, frontierFolder, conversations, areas, categories, messages,
  availableFolders, recentFolders, detailPath, detailNode, calendarOn, calendarNode, wide,
  onOpenFolder, onBack, onOpenNote, onCloseDetail, onCompose, onComposeFile, onComposeChat,
  onToggleCalendar, onOpenSettings, onSelectView,
}: Props) {
  const threadRef = useRef<HTMLDivElement>(null);

  const [fOpen, setFOpen] = useState(false);
  const [fQuery, setFQuery] = useState("");
  const [fArea, setFArea] = useState("");
  const [fCategory, setFCategory] = useState("");
  const [sOpen, setSOpen] = useState(false);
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

  useEffect(() => { const el = threadRef.current; if (el) el.scrollTop = el.scrollHeight; }, [openFolder, stream.length]);

  const rightOpen = calendarOn || detailPath != null;
  const showFolders = wide || !openFolder;
  const showThread = !!openFolder && (wide || !rightOpen);
  const showRight = rightOpen;

  const foldersCol = showFolders && (
    <div className="msg-col msg-col-folders">
      <div className="messages-head">
        <span className="msg-col-title">Folders</span>
        <button type="button" className={"msg-filter-btn" + (fArea || fCategory || fQuery ? " is-on" : "")} onClick={() => setFOpen((v) => !v)} aria-label="Filter folders"><FilterIcon size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (calendarOn && !openFolder ? " is-on" : "")} onClick={onToggleCalendar} aria-label="Calendar"><CalendarDays size={16} strokeWidth={2} /></button>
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
          placeholder="Capture…" onText={(t, f) => onCompose(t, f)} onFile={(f, fl) => onComposeFile(f, fl)} />
      )}
    </div>
  );

  const threadCol = showThread && openFolder && (
    <div className="msg-col msg-col-thread">
      <div className="messages-head">
        {!wide && <button type="button" className="msg-back" onClick={onBack} aria-label="Back to folders"><ChevronLeft size={18} strokeWidth={2} /></button>}
        <span className="msg-thread-title"><span className="msg-conv-dot" style={{ background: openFolderColor }} />{openFolder}</span>
        <button type="button" className={"msg-filter-btn" + (sQuery || sKinds.size ? " is-on" : "")} onClick={() => setSOpen((v) => !v)} aria-label="Filter scraps"><FilterIcon size={16} strokeWidth={2} /></button>
        <button type="button" className={"msg-filter-btn" + (calendarOn ? " is-on" : "")} onClick={onToggleCalendar} aria-label="Calendar for this folder"><CalendarDays size={16} strokeWidth={2} /></button>
      </div>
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
          {pinned.map((m) => <MessageRow key={m.id} m={m} selected={detailPath === m.path} onOpen={() => onOpenNote(m.path)} />)}
        </div>
      )}
      <div className="msg-thread" ref={threadRef}>
        {stream.length === 0 && <div className="msg-empty">No scraps yet. Say something below.</div>}
        {stream.map((m) => <MessageRow key={m.id} m={m} selected={detailPath === m.path} onOpen={() => onOpenNote(m.path)} />)}
      </div>
      <Composer folder={openFolder} placeholder={`Message ${openFolder}…`}
        onText={(t) => onCompose(t, openFolder)} onFile={(f) => onComposeFile(f, openFolder)} onChat={(t) => onComposeChat(t, openFolder)} />
    </div>
  );

  const rightCol = showRight && (
    <div className={"msg-col msg-col-detail" + (wide ? "" : " is-fullscreen")}>
      <div className="messages-detail-head">
        <button type="button" className="msg-back" onClick={calendarOn ? onToggleCalendar : onCloseDetail} aria-label="Close"><ChevronLeft size={18} strokeWidth={2} /></button>
        {calendarOn && <span className="msg-detail-label">{openFolder ? `Calendar · ${openFolder}` : "Calendar"}</span>}
        <span className="msg-detail-spacer" />
        <button type="button" className="msg-detail-close" onClick={calendarOn ? onToggleCalendar : onCloseDetail} aria-label={calendarOn ? "Close calendar" : "Close note"}>
          <XIcon size={16} strokeWidth={2.2} />
        </button>
      </div>
      <div className="messages-detail-body" key={calendarOn ? "cal" : (detailPath ?? "none")}>
        {calendarOn ? calendarNode : detailNode}
      </div>
    </div>
  );

  return (
    <div className={"messages-view" + (wide && !openFolder && !rightOpen ? " only-folders" : "")}>
      {foldersCol}
      {threadCol}
      {rightCol}
    </div>
  );
}
