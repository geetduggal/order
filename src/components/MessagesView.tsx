// Messaging-style surface — the default interface. Two levels plus a detail:
//   1. Conversation list: Notable Folders, most-recently-modified first.
//   2. Thread: a folder's notes as a stream of "messages" (the note's name IS
//      the message), newest first, with the folder cover + pinned notes on top.
//   3. Detail: tapping a message opens the full note — a right-hand pane on a
//      wide screen, a full-screen push on a phone.
// Purely presentational: the parent (CardGrid) derives all data + the detail
// card (via cardNode) and passes it in, so this file carries no Order types.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ImagePlus, ArrowUp, MessageSquare, Image as ImageIcon } from "lucide-react";

export interface Conversation {
  ref: string;
  color: string;
  time: string;      // formatted last-activity label
  preview: string;   // latest note's name
  previewKind: "chat" | "image" | "note" | "empty";
}

export interface Message {
  id: string;
  path: string;
  title: string;     // the note's name (the message text)
  time: string;      // formatted time label
  kind: "cover" | "pinned" | "chat" | "image" | "note";
  thumbUrl?: string;
  color: string;
}

interface Props {
  openFolder: string | null;
  openFolderColor?: string;
  conversations: Conversation[];
  messages: Message[];
  detailPath: string | null;
  detailNode: ReactNode;
  wide: boolean;
  onOpenFolder: (ref: string) => void;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  onCloseDetail: () => void;
  onCompose: (text: string) => void;
  onComposeImage: (file: File) => void;
  onSelectView: (v: "messages" | "pile" | "week") => void;
}

function KindIcon({ kind }: { kind: Conversation["previewKind"] | Message["kind"] }) {
  if (kind === "chat") return <MessageSquare size={13} strokeWidth={2} />;
  if (kind === "image") return <ImageIcon size={13} strokeWidth={2} />;
  return null;
}

export function MessagesView({
  openFolder, openFolderColor, conversations, messages, detailPath, detailNode, wide,
  onOpenFolder, onBack, onOpenNote, onCloseDetail, onCompose, onComposeImage, onSelectView,
}: Props) {
  const [draft, setDraft] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // Thread shows newest-first (column-reverse), so "scroll to newest" = top.
  useEffect(() => { if (openFolder) threadRef.current?.scrollTo({ top: 0 }); }, [openFolder, messages.length]);

  const send = () => { const t = draft.trim(); if (!t) return; onCompose(t); setDraft(""); };

  const segmented = (
    <div className="msg-segmented" role="tablist" aria-label="View">
      <button type="button" role="tab" aria-selected className="is-on" onClick={() => onBack()}>Messages</button>
      <button type="button" role="tab" aria-selected={false} onClick={() => onSelectView("pile")}>Grid</button>
      <button type="button" role="tab" aria-selected={false} onClick={() => onSelectView("week")}>Calendar</button>
    </div>
  );

  // Detail: full-screen push on a phone, right-hand column on a wide screen.
  const detail = detailPath != null && (
    <div className={"messages-detail" + (wide ? " is-pane" : " is-fullscreen")}>
      <div className="messages-detail-head">
        <button type="button" className="msg-back" onClick={onCloseDetail} aria-label="Close note">
          <ChevronLeft size={18} strokeWidth={2} />
        </button>
      </div>
      <div className="messages-detail-body">{detailNode}</div>
    </div>
  );

  return (
    <div className={"messages-view" + (detailPath != null ? " has-detail" : "")}>
      <div className="messages-main">
        {openFolder === null ? (
          // ---- Conversation list ----
          <>
            <div className="messages-head">{segmented}</div>
            <div className="msg-conv-list">
              {conversations.length === 0 && (
                <div className="msg-empty">No notable folders yet. Create one, then start capturing.</div>
              )}
              {conversations.map((c) => (
                <button key={c.ref} type="button" className="msg-conv-row" onClick={() => onOpenFolder(c.ref)}>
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
          </>
        ) : (
          // ---- Thread ----
          <>
            <div className="messages-head">
              <button type="button" className="msg-back" onClick={onBack} aria-label="Back to conversations">
                <ChevronLeft size={18} strokeWidth={2} />
              </button>
              <span className="msg-thread-title">
                <span className="msg-conv-dot" style={{ background: openFolderColor }} />
                {openFolder}
              </span>
              {segmented}
            </div>
            <div className="msg-thread" ref={threadRef}>
              {messages.length === 0 && <div className="msg-empty">No messages yet. Say something below.</div>}
              {messages.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={"msg-row kind-" + m.kind + (detailPath === m.path ? " is-selected" : "")}
                  style={{ "--msg-accent": m.color } as React.CSSProperties}
                  onClick={() => onOpenNote(m.path)}
                >
                  {m.thumbUrl && <img className="msg-thumb" src={m.thumbUrl} alt="" loading="lazy" />}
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
            <div className="msg-composer">
              <button type="button" className="msg-attach" onClick={() => fileRef.current?.click()} aria-label="Attach image">
                <ImagePlus size={18} strokeWidth={2} />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onComposeImage(f); e.currentTarget.value = ""; }}
              />
              <input
                className="msg-input"
                value={draft}
                placeholder={`Message ${openFolder}…`}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              />
              <button type="button" className="msg-send" onClick={send} disabled={!draft.trim()} aria-label="Send">
                <ArrowUp size={18} strokeWidth={2.4} />
              </button>
            </div>
          </>
        )}
      </div>
      {detail}
    </div>
  );
}
