// Thin TS wrapper over the Rust vault-relative FS bridge (vault_fs.rs).
// Every file read/write/list/rename/remove the frontend does goes
// through here with paths RELATIVE to the vault root. The Rust side
// resolves them against the root set via setRoot (an absolute path on
// desktop; the bookmark-resolved path on iOS), so the frontend never
// handles absolute paths — which is what lets it run in the iOS sandbox.

import { invoke } from "@tauri-apps/api/core";

export interface VaultDirEntry { name: string; isDir: boolean }
export interface VaultDirEntryStat { name: string; isDir: boolean; mtime: number; size: number }
export interface VaultStat { mtime: number; size: number }
export interface VaultFolder { path: string | null; name: string | null }

/** Frontmatter-only walk entry (see vault_walk_metadata in vault_fs.rs).
 *  Bodies are deliberately stripped on the Rust side — the per-note
 *  payload is just enough to drive filtering, sort, sidebar, taxonomy,
 *  and masonry size estimation. Bodies are fetched lazily per Card via
 *  readText once they're actually rendered. */
export interface VaultMetaEntry {
  path: string;
  filename: string;
  /** Raw YAML between the `---` fences, or "" when none. Parsed once on
   *  arrival by splitFrontmatter. */
  frontmatterYaml: string;
  /** Byte length of the body section — masonry row-span estimate. */
  bodyLen: number;
  /** Last-modified time in Unix-epoch ms; cache freshness key. */
  mtimeMs: number;
}

// Self-write tracking. When we write to a path, the Rust-side filesystem
// watcher (and our mtime poller) will shortly see the change — but that's
// our own write, not an external edit, and treating it like an external
// change would yank the editor out from under the user mid-keystroke.
// Every write through this bridge stamps the path with an expiration; the
// watcher and poller treat paths inside the window as self-changes and
// skip them. The TTL is intentionally long enough to cover the Rust 500ms
// debounce, slow-sync filesystems (Dropbox / iCloud), AND the next poller
// cycle — otherwise the watcher could consume the stamp before the poller
// gets to it, and the poller would re-classify the same mtime change as
// external. Re-stamping the same path resets the window.
const SELF_WRITE_TTL_MS = 6000;
const selfWrites = new Map<string, number>();
export function markSelfWrite(rel: string): void {
  selfWrites.set(rel, Date.now() + SELF_WRITE_TTL_MS);
}
/** Peek-only check: returns true if `absOrRel` matches a path we wrote
 *  within the TTL. Does NOT consume the stamp — both the watcher and
 *  the poller can see it through the window. Absolute paths are matched
 *  by suffix against any vault-relative entry, so the watcher (which
 *  reports absolute paths) can call this without knowing the vault root. */
export function consumeSelfWrite(absOrRel: string): boolean {
  const now = Date.now();
  for (const [p, exp] of selfWrites) if (exp <= now) selfWrites.delete(p);
  if (selfWrites.has(absOrRel)) return true;
  for (const p of selfWrites.keys()) {
    if (absOrRel.endsWith(p) || absOrRel.endsWith(`/${p}`)) return true;
  }
  return false;
}

// ----- Per-path last-known body cache -----
// CardGrid loads leaf bodies lazily (notes[].body === "" for unloaded
// leaves), so the content-aware change detector can't compare disk
// content against the right baseline by reading notesRef alone. The
// Card pushes its current body into this cache on mount and after
// save; the watcher then reads from it to tell a real external edit
// from a Dropbox / iCloud touch.
const knownBodies = new Map<string, string>();
export function markKnownBody(path: string, body: string): void {
  knownBodies.set(path, body);
}
export function readKnownBody(path: string): string | undefined {
  return knownBodies.get(path);
}
export function forgetKnownBody(path: string): void {
  knownBodies.delete(path);
}

export const vaultFs = {
  setRoot: (path: string) => invoke<void>("vault_set_root", { path }),
  isIos: () => invoke<boolean>("vault_is_ios"),
  /** Recursive .md walk under the root (absolute paths). Works on
   *  desktop and under iOS scoped access — the JS plugin-fs walk can't
   *  reach a bookmarked iOS folder. */
  walk: (): Promise<{ path: string; filename: string }[]> =>
    invoke<{ path: string; name: string }[]>("vault_walk").then((es) =>
      es.map((e) => ({ path: e.path, filename: e.name })),
    ),
  /** Frontmatter-only walk. Returns one MetaEntry per .md without
   *  shipping any body bytes across the bridge — the scaling-tier
   *  fast path for index loading. Use readText for bodies on demand. */
  walkMetadata: (): Promise<VaultMetaEntry[]> =>
    invoke<{ path: string; name: string; frontmatter: string; body_len: number; mtime_ms: number }[]>(
      "vault_walk_metadata",
    ).then((es) =>
      es.map((e): VaultMetaEntry => ({
        path: e.path,
        filename: e.name,
        frontmatterYaml: e.frontmatter,
        bodyLen: e.body_len,
        mtimeMs: e.mtime_ms,
      })),
    ),
  /** Stat-only walk: path + mtime per note, ZERO file reads — the
   *  freshness poller's fast path. The metadata walk above reads every
   *  note's full content; polling with it made idle cost scale with
   *  vault size. */
  walkMtimes: (): Promise<{ path: string; mtimeMs: number }[]> =>
    invoke<{ path: string; mtime_ms: number }[]>("vault_walk_mtimes").then((es) =>
      es.map((e) => ({ path: e.path, mtimeMs: e.mtime_ms })),
    ),
  /** iOS: present the folder picker, mint + persist a bookmark, return
   *  the resolved path + name (path null if cancelled). */
  pickFolder: () => invoke<VaultFolder>("plugin:vault|pick_folder"),
  /** iOS: resolve the saved bookmark, open scoped access for the
   *  session, return its path (null if none/stale → re-pick). */
  restore: () => invoke<VaultFolder>("plugin:vault|restore"),
  readText: (rel: string) => invoke<string>("vault_read_text", { rel }),
  writeText: (rel: string, content: string) => {
    markSelfWrite(rel);
    return invoke<void>("vault_write_text", { rel, content });
  },
  writeBinary: (rel: string, bytes: number[]) => {
    markSelfWrite(rel);
    return invoke<void>("vault_write_binary", { rel, bytes });
  },
  readDir: (rel: string) =>
    invoke<{ name: string; is_dir: boolean }[]>("vault_read_dir", { rel }).then((es) =>
      es.map((e): VaultDirEntry => ({ name: e.name, isDir: e.is_dir })),
    ),
  /** Create a directory (and missing parents) at a vault-relative path.
   *  Adding an empty Area/Category is just making a directory now. */
  createDir: (rel: string) => invoke<void>("vault_create_dir", { rel }),
  /** Every directory under the vault root, vault-relative (POSIX). Used so
   *  the taxonomy can surface Area/Category/NF directories that are still
   *  empty (no note inside yet). */
  listDirs: (): Promise<string[]> => invoke<string[]>("vault_list_dirs"),
  /** Rich dir listing — name, is_dir, mtime, size — for the
   *  folder-flip card. Hidden dotfiles + the folder's own Main Doc
   *  are filtered server-side. */
  listDir: (rel: string) =>
    invoke<{ name: string; is_dir: boolean; mtime: number; size: number }[]>(
      "vault_list_dir",
      { rel },
    ).then((es) =>
      es.map(
        (e): VaultDirEntryStat => ({
          name: e.name,
          isDir: e.is_dir,
          mtime: e.mtime,
          size: e.size,
        }),
      ),
    ),
  /** Copy a list of absolute OS paths into a vault-relative dir. The
   *  Tauri webview eats HTML5 dataTransfer, so the JS drop handler
   *  can only receive paths (via getCurrentWebview().onDragDropEvent);
   *  Rust does the byte copy. Returns the actual filenames written
   *  (with `-N` suffix if there was a name collision). */
  importFiles: (sources: string[], destRel: string) =>
    invoke<string[]>("vault_import_files", { sources, destRel }),
  // Read an external (non-vault) file's bytes as base64 — for chat drag-and-drop,
  // where Tauri hands us an absolute OS path rather than a browser File.
  readPathB64: (path: string) =>
    invoke<{ name: string; data_b64: string }>("read_path_b64", { path }),
  // ---------- Full-text search ----------
  ftsBuild: () => invoke<number>("fts_build_index"),
  ftsLoad: () => invoke<number>("fts_load_index"),
  ftsSearch: (query: string, limit = 50) =>
    invoke<{ path: string; snippet: string; match_offset: number; match_length: number }[]>(
      "fts_search",
      { query, limit },
    ).then((hits) =>
      hits.map((h) => ({
        path: h.path,
        snippet: h.snippet,
        matchOffset: h.match_offset,
        matchLength: h.match_length,
      })),
    ),
  exists: (rel: string) => invoke<boolean>("vault_exists", { rel }),
  stat: (rel: string) => invoke<VaultStat>("vault_stat", { rel }),
  rename: (from: string, to: string) => {
    markSelfWrite(from); markSelfWrite(to);
    return invoke<void>("vault_rename", { from, to });
  },
  remove: (rel: string) => {
    markSelfWrite(rel);
    return invoke<void>("vault_remove", { rel });
  },
  /** Create a timestamped full-vault snapshot in `<vault>/.order-legacy/backup-<ts>/`.
   *  Returns the absolute path of the backup directory. Skips if a backup
   *  was made within the last 60 seconds (returns that path instead). */
  backup: () => invoke<string>("vault_backup"),
};

/** When a `.md` note is renamed, its sidecar editors — the Excalidraw drawing
 *  (`.excalidraw`) and the spreadsheet (`.sheet.html`) — must move with it,
 *  since they're keyed by the note's base name. Without this, a rename orphans
 *  the drawing/sheet and it "disappears" (the note then seeds a fresh empty
 *  sidecar at the new name). Best-effort per sidecar; missing ones are skipped.
 *  `oldRel`/`newRel` are vault-relative and must both end in `.md`. */
export async function moveNoteSidecars(oldRel: string, newRel: string): Promise<void> {
  if (!/\.md$/i.test(oldRel) || !/\.md$/i.test(newRel) || oldRel === newRel) return;
  for (const swap of [".excalidraw", ".sheet.html"]) {
    const from = oldRel.replace(/\.md$/i, swap);
    const to = newRel.replace(/\.md$/i, swap);
    try { if (await vaultFs.exists(from)) await vaultFs.rename(from, to); }
    catch (e) { console.error("sidecar move failed", swap, e); }
  }
}
