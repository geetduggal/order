// A lightweight directory browser for a notable folder's on-disk contents —
// including nested subfolders (e.g. a `sggs/` corpus) that the flat message
// thread deliberately hides. Built entirely from the already-loaded notes, so
// no extra vault walk. Tapping a subfolder descends (controlled `sub` state);
// tapping a file opens it in the detail pane via `onOpenNote`.

import { useMemo, useState } from "react";
import { ChevronRight, Folder, FileText, Image as ImageIcon, MessageSquare, CornerLeftUp, Pencil, Check, X as XIcon } from "lucide-react";

export interface BrowseFile { rel: string; path: string }

function isImg(name: string) { return /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|svg)$/i.test(name); }
function isChat(name: string) { return /\.chat\.md$/i.test(name); }

function prettyName(name: string) {
  return name
    .replace(/\.chat\.md$/i, "")
    .replace(/\.(md|txt|mw|ya?ml|html?|csv)$/i, "")
    .replace(/^[!$]\s+/, ""); // strip cover / pin sort markers
}

export function FileBrowser({
  rootDir, rootName, files, sub, onSub, onOpenNote, onRenameFile,
}: {
  rootDir: string;
  rootName: string;
  files: BrowseFile[];
  sub: string[];
  onSub: (s: string[]) => void;
  onOpenNote: (path: string) => void;
  onRenameFile?: (path: string, newStem: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const startEdit = (path: string, name: string) => { setEditing(path); setDraft(name); };
  const commitEdit = (path: string) => { const v = draft.trim(); if (v) onRenameFile?.(path, v); setEditing(null); };
  const curRel = [rootDir, ...sub].join("/");
  const prefix = curRel + "/";

  const { dirs, leaves } = useMemo(() => {
    const dirCount = new Map<string, number>();
    const leaves: BrowseFile[] = [];
    for (const f of files) {
      if (!f.rel.startsWith(prefix)) continue;
      const rem = f.rel.slice(prefix.length);
      const slash = rem.indexOf("/");
      if (slash === -1) leaves.push(f);
      else {
        const d = rem.slice(0, slash);
        dirCount.set(d, (dirCount.get(d) ?? 0) + 1);
      }
    }
    const dirs = [...dirCount.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    leaves.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
    return { dirs, leaves };
  }, [files, prefix]);

  return (
    <div className="fb">
      <div className="fb-crumbs">
        <button type="button" className="fb-crumb" onClick={() => onSub([])}>{rootName}</button>
        {sub.map((seg, i) => (
          <span key={i} className="fb-crumb-wrap">
            <ChevronRight size={13} strokeWidth={2} className="fb-crumb-sep" />
            <button type="button" className="fb-crumb" onClick={() => onSub(sub.slice(0, i + 1))}>{seg}</button>
          </span>
        ))}
      </div>
      <div className="fb-list">
        {sub.length > 0 && (
          <button type="button" className="fb-row fb-up" onClick={() => onSub(sub.slice(0, -1))}>
            <CornerLeftUp size={16} strokeWidth={2} className="fb-icon" />
            <span className="fb-name">..</span>
          </button>
        )}
        {dirs.map((d) => (
          <button type="button" key={"d:" + d.name} className="fb-row fb-dir" onClick={() => onSub([...sub, d.name])}>
            <Folder size={16} strokeWidth={2} className="fb-icon fb-icon-dir" />
            <span className="fb-name">{d.name}</span>
            <span className="fb-count">{d.count}</span>
            <ChevronRight size={15} strokeWidth={2} className="fb-chev" />
          </button>
        ))}
        {leaves.map((f) => {
          const base = f.rel.slice(prefix.length);
          const Icon = isImg(base) ? ImageIcon : isChat(base) ? MessageSquare : FileText;
          if (editing === f.path) {
            return (
              <div key={"f:" + f.path} className="fb-row fb-file is-editing">
                <Icon size={16} strokeWidth={2} className="fb-icon" />
                <input className="fb-rename-input" value={draft} autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") commitEdit(f.path); else if (e.key === "Escape") setEditing(null); }}
                  onBlur={() => commitEdit(f.path)} />
                <button type="button" className="fb-act" title="Save" onMouseDown={(e) => e.preventDefault()} onClick={() => commitEdit(f.path)}><Check size={15} strokeWidth={2.2} /></button>
                <button type="button" className="fb-act" title="Cancel" onMouseDown={(e) => e.preventDefault()} onClick={() => setEditing(null)}><XIcon size={15} strokeWidth={2.2} /></button>
              </div>
            );
          }
          return (
            <div key={"f:" + f.path} className="fb-row fb-file">
              <button type="button" className="fb-open" onClick={() => onOpenNote(f.path)}>
                <Icon size={16} strokeWidth={2} className="fb-icon" />
                <span className="fb-name">{prettyName(base)}</span>
              </button>
              {onRenameFile && (
                <button type="button" className="fb-act fb-rename-btn" title="Rename" onClick={(e) => { e.stopPropagation(); startEdit(f.path, prettyName(base)); }}><Pencil size={14} strokeWidth={2} /></button>
              )}
            </div>
          );
        })}
        {dirs.length === 0 && leaves.length === 0 && <div className="fb-empty">Empty folder.</div>}
      </div>
    </div>
  );
}
