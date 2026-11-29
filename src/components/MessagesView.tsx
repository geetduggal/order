// Messaging-style surface — the default interface. Progressive miller columns:
//   1. Folders: Notable Folders, most-recently-modified first.
//   2. Thread: the selected folder's notes ("scraps") as a chat — cover + pinned
//      at the top, then chronological (oldest→newest), auto-scrolled to the
//      newest at the bottom. A composer sends text or any media file.
//   3. Detail: the tapped scrap's full note.
// On a wide screen the three open side by side (each to the RIGHT of the last);
// on a phone it's one column at a time with a back button.
// A filter icon atop the folders column (text + area/category) and the thread
// column (text + file type) narrows each list. Purely presentational.

import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import {
  ChevronLeft, ImagePlus, ArrowUp, MessageSquare, Image as ImageIcon,
  FileText, Filter as FilterIcon, X as XIcon,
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
  detailPath: string | null;
  detailNode: ReactNode;
  wide: boolean;
  onOpenFolder: (ref: string) => void;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  onCloseDetail: () => void;
  onCompose: (text: string, folder?: string) => void;
  onComposeFile: (file: File, folder?: string) => void;
  onSelectView: (v: "messages" | "pile" | "week") => void;
}

// A self-contained message composer (its own draft) — used at the folder level
// (captures into the Frontier) and inside a thread (captures into that folder).
function Composer({ placeholder, onText, onFile }: {
  placeholder: string;
  onText: (text: string) => void;
  onFile: (file: File) => void;
}) {
  const [draft, setDraft] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const send = () => { const t = draft.trim(); if (!t) return; onText(t); setDraft(""); };
  return (
    <div className="msg-composer">
      <button type="button" className="msg-attach" onClick={() => fileRef.current?.click()} aria-label="Attach media">
        <ImagePlus size={18} strokeWidth={2} />
      </button>
      <input ref={fileRef} type="file" style={{ display: "none" }}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.currentTarget.value = ""; }} />
      <input
        className="msg-input"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => {
          const it = Array.from(e.clipboardData.items).find((x) => x.kind === "file");
          if (it) { const f = it.getAsFile(); if (f) { e.preventDefault(); onFile(f); } }
        }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
      />
      <button type="button" className="msg-send" onClick={send} disabled={!draft.trim()} aria-label="Send">
        <ArrowUp size={18} strokeWidth={2.4} />
      </button>
    </div>
  );
}

const KIND_BUCKET: Record<Message["kind"], "note" | "chat" | "html" | "image"> = {
  cover: "note", pinned: "note", note: "note", chat: "chat", html: "html", image: "image",
};

function KindIcon({ kind }: { kind: Conversation["previewKind"] }) {
  if (kind === "chat") return <MessageSquare size={13} strokeWidth={2} />;
  if (kind === "image") return <ImageIcon size={13} strokeWidth={2} />;
  return null;
}

export function MessagesView({
  openFolder, openFolderColor, frontierFolder, conversations, areas, categories, messages, detailPath, detailNode, wide,
  onOpenFolder, onBack, onOpenNote, onCloseDetail, onCompose, onComposeFile, onSelectView,
}: Props) {
  const threadRef = useRef<HTMLDivElement>(null);

  // Filters (client-side, local to this surface).
  const [fOpen, setFOpen] = useState(false);
  const [fQuery, setFQuery] = useState("");
  const [fArea, setFArea] = useState<string>("");
  const [fCategory, setFCategory] = useState<string>("");
  const [sOpen, setSOpen] = useState(false);
  const [sQuery, setSQuery] = useState("");
  const [sKinds, setSKinds] = useState<Set<string>>(new Set());

  const toggleKind = (k: string) => setSKinds((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const convShown = conversations.filter((c) =>
    (!fQuery.trim() || c.ref.toLowerCase().includes(fQuery.trim().toLowerCase())) &&
    (!fArea || c.area === fArea) &&
    (!fCategory || c.category === fCategory));
  const msgShown = messages.filter((m) =>
    (!sQuery.trim() || m.title.toLowerCase().includes(sQuery.trim().toLowerCase())) &&
    (sKinds.size === 0 || sKinds.has(KIND_BUCKET[m.kind])));

  // Chat behavior: newest sits at the bottom; open/new → scroll to the bottom.
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [openFolder, msgShown.length]);

  const segmented = (
    <div className="msg-segmented" role="tablist" aria-label="View">
      <button type="button" role="tab" aria-selected className="is-on" onClick={() => onBack()}>Messages</button>
      <button type="button" role="tab" aria-selected={false} onClick={() => onSelectView("pile")}>Grid</button>
      <button type="button" role="tab" aria-selected={false} onClick={() => onSelectView("week")}>Calendar</button>
    </div>
  );

  // Which columns are visible: on wide, all applicable side by side; on narrow,
  // only the deepest.
  const showFolders = wide || (!openFolder);
  const showThread = !!openFolder && (wide || !detailPath);
  const showDetail = detailPath != null && (wide || true);

  const foldersCol = showFolders && (
    <div className="msg-col msg-col-folders">
      <div className="messages-head">
        {!wide ? segmented : <span className="msg-col-title">Folders</span>}
        <button type="button" className={"msg-filter-btn" + (fArea || fCategory || fQuery ? " is-on" : "")} onClick={() => setFOpen((v) => !v)} aria-label="Filter folders">
          <FilterIcon size={16} strokeWidth={2} />
        </button>
      </div>
      {fOpen && (
        <div className="msg-filter">
          <div className="msg-filter-row">
            <input className="msg-filter-input" placeholder="Filter folders…" value={fQuery} onChange={(e) => setFQuery(e.target.value)} autoFocus />
            {(fQuery || fArea || fCategory) && (
              <button type="button" className="msg-filter-clear" onClick={() => { setFQuery(""); setFArea(""); setFCategory(""); }} aria-label="Clear"><XIcon size={13} strokeWidth={2.2} /></button>
            )}
          </div>
          {areas.length > 0 && (
            <div className="msg-filter-chips">
              {areas.map((a) => (
                <button key={a} type="button" className={"msg-chip" + (fArea === a ? " is-on" : "")} onClick={() => setFArea(fArea === a ? "" : a)}>{a}</button>
              ))}
            </div>
          )}
          {categories.length > 0 && (
            <div className="msg-filter-chips">
              {categories.map((c) => (
                <button key={c} type="button" className={"msg-chip" + (fCategory === c ? " is-on" : "")} onClick={() => setFCategory(fCategory === c ? "" : c)}>{c}</button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="msg-conv-list">
        {convShown.length === 0 && <div className="msg-empty">No matching folders.</div>}
        {convShown.map((c) => (
          <button key={c.ref} type="button" className={"msg-conv-row" + (openFolder === c.ref ? " is-selected" : "")} onClick={() => onOpenFolder(c.ref)}>
            <span className="msg-conv-dot" style={{ background: c.color }} />
            <span className="msg-conv-main">
              <span className="msg-conv-top">
                <span className="msg-conv-name">{c.ref}</span>
                <span className="msg-conv-time">{c.time}</span>
              </span>
              <span className="msg-conv-preview">
                <KindIcon kind={c.previewKind} />
                <span className="msg-conv-preview-text">{c.preview}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
      {frontierFolder && (
        <Composer
          placeholder={`Capture to ${frontierFolder}…`}
          onText={(t) => onCompose(t, frontierFolder)}
          onFile={(f) => onComposeFile(f, frontierFolder)}
        />
      )}
    </div>
  );

  const threadCol = showThread && (
    <div className="msg-col msg-col-thread">
      <div className="messages-head">
        {!wide && (
          <button type="button" className="msg-back" onClick={onBack} aria-label="Back to folders"><ChevronLeft size={18} strokeWidth={2} /></button>
        )}
        <span className="msg-thread-title">
          <span className="msg-conv-dot" style={{ background: openFolderColor }} />
          {openFolder}
        </span>
        <button type="button" className={"msg-filter-btn" + (sQuery || sKinds.size ? " is-on" : "")} onClick={() => setSOpen((v) => !v)} aria-label="Filter scraps">
          <FilterIcon size={16} strokeWidth={2} />
        </button>
      </div>
      {sOpen && (
        <div className="msg-filter">
          <div className="msg-filter-row">
            <input className="msg-filter-input" placeholder="Filter scraps…" value={sQuery} onChange={(e) => setSQuery(e.target.value)} autoFocus />
            {(sQuery || sKinds.size > 0) && (
              <button type="button" className="msg-filter-clear" onClick={() => { setSQuery(""); setSKinds(new Set()); }} aria-label="Clear"><XIcon size={13} strokeWidth={2.2} /></button>
            )}
          </div>
          <div className="msg-filter-chips">
            {([["note", "Notes"], ["chat", "Chat"], ["html", "HTML"], ["image", "Image"]] as const).map(([k, label]) => (
              <button key={k} type="button" className={"msg-chip" + (sKinds.has(k) ? " is-on" : "")} onClick={() => toggleKind(k)}>{label}</button>
            ))}
          </div>
        </div>
      )}
      <div className="msg-thread" ref={threadRef}>
        {msgShown.length === 0 && <div className="msg-empty">No scraps yet. Say something below.</div>}
        {msgShown.map((m) => (
          <button
            key={m.id}
            type="button"
            className={"msg-row kind-" + m.kind + (detailPath === m.path ? " is-selected" : "")}
            style={{ "--msg-accent": m.color } as CSSProperties}
            onClick={() => onOpenNote(m.path)}
          >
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
        ))}
      </div>
      <Composer
        placeholder={`Message ${openFolder}…`}
        onText={(t) => onCompose(t)}
        onFile={(f) => onComposeFile(f)}
      />
    </div>
  );

  const detailCol = showDetail && (
    <div className={"msg-col msg-col-detail" + (wide ? "" : " is-fullscreen")}>
      <div className="messages-detail-head">
        <button type="button" className="msg-back" onClick={onCloseDetail} aria-label="Close note"><ChevronLeft size={18} strokeWidth={2} /></button>
      </div>
      <div className="messages-detail-body">{detailNode}</div>
    </div>
  );

  return (
    <div className={"messages-view" + (wide && !openFolder ? " only-folders" : "")}>
      {foldersCol}
      {threadCol}
      {detailCol}
    </div>
  );
}
