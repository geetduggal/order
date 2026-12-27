// Vault-relative filesystem bridge. One resolver holds the vault root
// (an absolute path on desktop; the bookmark-resolved path the iOS Swift
// plugin sets after opening scoped access). All commands take paths
// RELATIVE to that root, so the frontend never deals in absolute paths —
// which is what lets the same code run inside the iOS sandbox.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

#[derive(Default)]
pub struct VaultState {
    pub root: Mutex<Option<PathBuf>>,
}

fn resolve(state: &VaultState, rel: &str) -> Result<PathBuf, String> {
    let guard = state.root.lock().map_err(|e| e.to_string())?;
    let root = guard.as_ref().ok_or("vault root not set")?;
    // Reject traversal so a relative path can never escape the vault.
    if rel.split('/').any(|s| s == "..") {
        return Err(format!("path escapes vault: {rel}"));
    }
    Ok(root.join(rel))
}

#[tauri::command]
pub fn vault_set_root(state: tauri::State<VaultState>, path: String) -> Result<(), String> {
    *state.root.lock().map_err(|e| e.to_string())? = Some(PathBuf::from(path));
    Ok(())
}

/// True on iOS — lets the frontend choose the bookmark-based vault flow
/// (vault plugin) vs the desktop home-dir path.
#[tauri::command]
pub fn vault_is_ios() -> bool {
    cfg!(target_os = "ios")
}

#[derive(serde::Serialize)]
pub struct WalkEntry {
    pub path: String,
    pub name: String,
}

/// Recursively list every `.md` file under the vault root (absolute
/// paths), skipping the Attachments dir and dotfiles. Runs through
/// std::fs so it works on desktop and under iOS scoped access alike —
/// the JS plugin-fs walk can't reach a bookmarked iOS folder.
#[tauri::command]
pub fn vault_walk(state: tauri::State<VaultState>) -> Result<Vec<WalkEntry>, String> {
    let root = {
        let guard = state.root.lock().map_err(|e| e.to_string())?;
        guard.as_ref().ok_or("vault root not set")?.clone()
    };
    let mut out = Vec::new();
    walk_dir(&root, &mut out);
    Ok(out)
}

/// Per-note metadata returned by `vault_walk_metadata`. `frontmatter` is
/// the raw YAML between the `---` fences (or empty when none), parsed
/// once in JS via the existing js-yaml splitter. `body_len` is the byte
/// length of the body — enough to estimate masonry row spans for the
/// virtualized Stream without ever reading the body across the bridge.
/// `mtime_ms` is the last-modified time in Unix-epoch milliseconds so
/// callers can build an on-disk metadata cache keyed on freshness.
#[derive(serde::Serialize)]
pub struct MetaEntry {
    pub path: String,
    pub name: String,
    pub frontmatter: String,
    pub body_len: usize,
    pub mtime_ms: i64,
}

/// Frontmatter-only walker. Reads every `.md` file under the vault root
/// (same traversal as `vault_walk`) but **strips the body before crossing
/// the JS bridge** — at 10⁴ notes this is roughly the difference between
/// "few MB of payload" and "hundreds of MB." Bodies are loaded on-demand
/// per Card via `vault_read_text` once needed.
#[tauri::command]
pub fn vault_walk_metadata(state: tauri::State<VaultState>) -> Result<Vec<MetaEntry>, String> {
    let root = {
        let guard = state.root.lock().map_err(|e| e.to_string())?;
        guard.as_ref().ok_or("vault root not set")?.clone()
    };
    let mut entries = Vec::new();
    walk_dir(&root, &mut entries);
    let mut out = Vec::with_capacity(entries.len());
    for entry in entries {
        let p = std::path::PathBuf::from(&entry.path);
        // HTML report notes and images have no frontmatter and can be large /
        // binary — don't slurp them across the bridge; the card renders them
        // straight from disk.
        let is_html = entry.name.ends_with(".html") || entry.name.ends_with(".htm");
        let is_binary_asset = is_html || is_image(&entry.name);
        let (frontmatter, body_len) = if is_binary_asset {
            ("{}".to_string(), 0)
        } else {
            match fs::read_to_string(&p) {
                Ok(s) => split_frontmatter_lite(&s),
                Err(_) => continue, // permission / vanished file — skip silently
            }
        };
        let mtime_ms = fs::metadata(&p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(MetaEntry {
            path: entry.path,
            name: entry.name,
            frontmatter,
            body_len,
            mtime_ms,
        });
    }
    Ok(out)
}

/// Stat-only entry for the freshness poller: path + mtime, nothing else.
#[derive(serde::Serialize)]
pub struct MtimeEntry {
    pub path: String,
    pub mtime_ms: i64,
}

/// Stat-only walker. Same traversal as `vault_walk_metadata` but performs
/// ZERO file reads — the poller that runs every few seconds only needs
/// mtimes to detect change, and `read_to_string`-ing the entire vault on
/// every tick made the idle cost scale linearly with vault size (the
/// "app gets sluggish as the vault grows" tax). Frontmatter is read
/// lazily by the reload path only for files that actually changed.
#[tauri::command]
pub fn vault_walk_mtimes(state: tauri::State<VaultState>) -> Result<Vec<MtimeEntry>, String> {
    let root = {
        let guard = state.root.lock().map_err(|e| e.to_string())?;
        guard.as_ref().ok_or("vault root not set")?.clone()
    };
    let mut entries = Vec::new();
    walk_dir(&root, &mut entries);
    let mut out = Vec::with_capacity(entries.len());
    for entry in entries {
        let mtime_ms = fs::metadata(std::path::Path::new(&entry.path))
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(MtimeEntry { path: entry.path, mtime_ms });
    }
    Ok(out)
}

/// Lightweight `---` frontmatter splitter — returns (yaml_text, body_byte_len)
/// without allocating the body itself. Mirrors js-yaml-based splitFrontmatter
/// in src/lib/frontmatter.ts. A file without an opening `---\n` is treated
/// as all body.
fn split_frontmatter_lite(raw: &str) -> (String, usize) {
    let prefix = "---\n";
    if let Some(rest) = raw.strip_prefix(prefix) {
        if let Some(end) = rest.find("\n---") {
            let yaml = &rest[..end];
            // Body starts after "\n---" and the next newline (if any).
            let after = &rest[end + 4..];
            let body_start = if after.starts_with('\n') { 1 } else { 0 };
            let body_len = after.len().saturating_sub(body_start);
            return (yaml.to_string(), body_len);
        }
    }
    (String::new(), raw.len())
}

/// An image file the folder view can surface as its own card.
fn is_image(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".heif", ".bmp", ".svg"]
        .iter().any(|ext| n.ends_with(ext))
}

fn valid_ymd(y: &str, m: &str, d: &str) -> bool {
    match (y.parse::<u32>(), m.parse::<u32>(), d.parse::<u32>()) {
        (Ok(y), Ok(m), Ok(d)) => (1900..=2999).contains(&y) && (1..=12).contains(&m) && (1..=31).contains(&d),
        _ => false,
    }
}

/// True if the name contains an ISO-8601-ish date ANYWHERE (not just a prefix),
/// with or without hyphens — `2026-05-30`, `20260530`, `photo 2026-05-30.jpg`,
/// `IMG_20260530_sunset.png`. Compact 8-digit dates must be bounded by non-digits
/// and pass a month/day sanity check so ordinary numbers don't match.
fn contains_iso_date(name: &str) -> bool {
    let b = name.as_bytes();
    let is_d = |i: usize| b.get(i).map(u8::is_ascii_digit).unwrap_or(false);
    let n = b.len();
    // Hyphenated YYYY-MM-DD anywhere.
    for i in 0..n {
        if i + 10 <= n
            && (0..4).all(|k| is_d(i + k)) && b[i + 4] == b'-' && is_d(i + 5) && is_d(i + 6)
            && b[i + 7] == b'-' && is_d(i + 8) && is_d(i + 9)
            && (i == 0 || !b[i - 1].is_ascii_digit())
            && valid_ymd(&name[i..i + 4], &name[i + 5..i + 7], &name[i + 8..i + 10])
        {
            return true;
        }
    }
    // Compact YYYYMMDD anywhere, bounded by non-digits.
    for i in 0..n {
        if i + 8 <= n && (0..8).all(|k| is_d(i + k))
            && (i == 0 || !b[i - 1].is_ascii_digit())
            && (i + 8 >= n || !b[i + 8].is_ascii_digit())
            && valid_ymd(&name[i..i + 4], &name[i + 4..i + 6], &name[i + 6..i + 8])
        {
            return true;
        }
    }
    false
}

fn walk_dir(dir: &std::path::Path, out: &mut Vec<WalkEntry>) {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "Attachments" {
            continue;
        }
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_dir {
            walk_dir(&entry.path(), out);
        } else if name.ends_with(".md") || name.ends_with(".txt")
            || name.ends_with(".yml") || name.ends_with(".yaml")
            || name.ends_with(".mw")
            // .sheet.html is a spreadsheet SIDECAR of a `view: sheet` note, not a
            // standalone page — it must not surface as its own HTML card (its
            // parent .md renders the sheet).
            || ((name.ends_with(".html") || name.ends_with(".htm")) && !name.ends_with(".sheet.html"))
            // Images with an ISO date anywhere in the name surface as folder cards.
            || (is_image(&name) && contains_iso_date(&name)) {
            // .txt / .yml / .mw are here so todo.txt, spacetime.yml, and
            // spacetime.mw flow through the same load / reload pipeline as
            // markdown notes. Crepe is replaced with a RawTextSurface for
            // those cards (see Card.tsx). .html/.htm are dated report notes
            // rendered in an <iframe> (see Card.tsx / order-html-frame).
            out.push(WalkEntry {
                path: entry.path().to_string_lossy().to_string(),
                name,
            });
        }
    }
}

#[tauri::command]
pub fn vault_read_text(state: tauri::State<VaultState>, rel: String) -> Result<String, String> {
    fs::read_to_string(resolve(&state, &rel)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn vault_write_text(
    state: tauri::State<VaultState>,
    rel: String,
    content: String,
) -> Result<(), String> {
    let p = resolve(&state, &rel)?;
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(p, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn vault_write_binary(
    state: tauri::State<VaultState>,
    rel: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let p = resolve(&state, &rel)?;
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(p, bytes).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
pub struct DirEntry {
    pub name: String,
    pub is_dir: bool,
}

#[tauri::command]
pub fn vault_read_dir(
    state: tauri::State<VaultState>,
    rel: String,
) -> Result<Vec<DirEntry>, String> {
    let p = resolve(&state, &rel)?;
    let mut out = Vec::new();
    for e in fs::read_dir(&p).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        out.push(DirEntry {
            name: e.file_name().to_string_lossy().to_string(),
            is_dir: e.file_type().map(|t| t.is_dir()).unwrap_or(false),
        });
    }
    Ok(out)
}

/// Richer dir listing for the folder-flip card: every entry's mtime +
/// size so the JS side can sort by name or recency without round-
/// tripping per-file. Hidden dotfiles are skipped; the Main Doc of the
/// folder (`<Folder>.md` — same name as the directory) is also dropped
/// since it's already rendered as the card's front.
#[derive(serde::Serialize)]
pub struct DirEntryStat {
    pub name: String,
    pub is_dir: bool,
    pub mtime: u64,
    pub size: u64,
}
#[tauri::command]
pub fn vault_list_dir(
    state: tauri::State<VaultState>,
    rel: String,
) -> Result<Vec<DirEntryStat>, String> {
    let p = resolve(&state, &rel)?;
    let folder_basename = p
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    // The folder's cover — its Main Document — is dropped from the listing since
    // it's already the card's front. It may be named `<Folder>.md` (legacy) or
    // carry the `! ` sort prefix (`! <Folder>.md`); skip either form.
    let main_doc = format!("{folder_basename}.md");
    let main_doc_bang = format!("! {folder_basename}.md");
    let mut out = Vec::new();
    for e in fs::read_dir(&p).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == main_doc || name == main_doc_bang {
            continue;
        }
        let ft = e.file_type().map_err(|e| e.to_string())?;
        let m = e.metadata().map_err(|e| e.to_string())?;
        let mtime = m
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(DirEntryStat {
            name,
            is_dir: ft.is_dir(),
            mtime,
            size: m.len(),
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn vault_exists(state: tauri::State<VaultState>, rel: String) -> Result<bool, String> {
    Ok(resolve(&state, &rel)?.exists())
}

/// Copy one or more absolute source paths into a vault-relative
/// directory. Used by the NF flip-card's drop-target: Tauri's webview
/// hands the JS side an array of absolute OS paths (HTML5 dataTransfer
/// is empty under the webview), and Rust does the copy so we never
/// shuttle multi-megabyte blobs through the IPC bridge.
/// Filenames collide → suffix `-1`, `-2`, … until we find a free name.
#[tauri::command]
pub fn vault_import_files(
    state: tauri::State<VaultState>,
    sources: Vec<String>,
    dest_rel: String,
) -> Result<Vec<String>, String> {
    let dest_dir = resolve(&state, &dest_rel)?;
    if !dest_dir.is_dir() {
        return Err(format!("not a directory: {dest_rel}"));
    }
    let mut written = Vec::new();
    for src in sources {
        let src_path = PathBuf::from(&src);
        let stem = src_path
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "file".into());
        let ext = src_path
            .extension()
            .map(|s| format!(".{}", s.to_string_lossy()))
            .unwrap_or_default();
        let mut candidate = format!("{stem}{ext}");
        let mut n = 1;
        while dest_dir.join(&candidate).exists() {
            candidate = format!("{stem}-{n}{ext}");
            n += 1;
        }
        let dst = dest_dir.join(&candidate);
        fs::copy(&src_path, &dst).map_err(|e| format!("copy {src}: {e}"))?;
        written.push(candidate);
    }
    Ok(written)
}

/// An external file read for the chat composer's drag-and-drop. Returns the
/// base64 bytes so the frontend can rebuild a `File` and run it through the same
/// normalisation path as a picked/pasted file. Capped to keep a stray huge drop
/// from exhausting memory.
#[derive(serde::Serialize)]
pub struct DroppedFile {
    pub name: String,
    pub data_b64: String,
}

const MAX_DROPPED_BYTES: u64 = 64 * 1024 * 1024; // 64 MiB

#[tauri::command]
pub fn read_path_b64(path: String) -> Result<DroppedFile, String> {
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(|e| format!("stat {path}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("not a file: {path}"));
    }
    if meta.len() > MAX_DROPPED_BYTES {
        return Err(format!("file too large ({} MiB max)", MAX_DROPPED_BYTES / 1024 / 1024));
    }
    let bytes = fs::read(&p).map_err(|e| format!("read {path}: {e}"))?;
    use base64::Engine;
    let data_b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let name = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
    Ok(DroppedFile { name, data_b64 })
}

#[derive(serde::Serialize)]
pub struct Stat {
    pub mtime: u64,
    pub size: u64,
}

#[tauri::command]
pub fn vault_stat(state: tauri::State<VaultState>, rel: String) -> Result<Stat, String> {
    let m = fs::metadata(resolve(&state, &rel)?).map_err(|e| e.to_string())?;
    let mtime = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(Stat {
        mtime,
        size: m.len(),
    })
}

#[tauri::command]
pub fn vault_rename(
    state: tauri::State<VaultState>,
    from: String,
    to: String,
) -> Result<(), String> {
    let from_p = resolve(&state, &from)?;
    let to_p = resolve(&state, &to)?;
    if let Some(parent) = to_p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::rename(from_p, to_p).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn vault_remove(state: tauri::State<VaultState>, rel: String) -> Result<(), String> {
    let p = resolve(&state, &rel)?;
    if p.is_dir() {
        fs::remove_dir_all(p)
    } else {
        fs::remove_file(p)
    }
    .map_err(|e| e.to_string())
}

/// Create a directory (and any missing parents) at a vault-relative path.
/// In the decoupled model the directory tree IS the Area/Category/Notable-Folder
/// hierarchy, so adding an empty Area or Category is just creating a directory.
#[tauri::command]
pub fn vault_create_dir(state: tauri::State<VaultState>, rel: String) -> Result<(), String> {
    let p = resolve(&state, &rel)?;
    fs::create_dir_all(p).map_err(|e| e.to_string())
}

/// Recursively list every directory under the vault root as a vault-RELATIVE
/// POSIX path, skipping dotdirs and the Attachments dir. Lets the taxonomy
/// surface Area/Category/Notable-Folder directories that are still EMPTY (no
/// note inside yet) — placement on disk is the source of truth, so a freshly
/// created empty Area must appear immediately, before any note lives under it.
#[tauri::command]
pub fn vault_list_dirs(state: tauri::State<VaultState>) -> Result<Vec<String>, String> {
    let root = {
        let guard = state.root.lock().map_err(|e| e.to_string())?;
        guard.as_ref().ok_or("vault root not set")?.clone()
    };
    let mut out = Vec::new();
    collect_dirs(&root, &root, &mut out);
    Ok(out)
}

fn collect_dirs(root: &std::path::Path, dir: &std::path::Path, out: &mut Vec<String>) {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "Attachments" {
            continue;
        }
        if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            let p = entry.path();
            if let Ok(rel) = p.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
            collect_dirs(root, &p, out);
        }
    }
}

/// Timestamped full-vault snapshot into `<vault>/.order-legacy/backup-<ts>/`.
/// Skips if a backup was made less than 60 seconds ago. Returns the backup path.
#[tauri::command]
pub fn vault_backup(state: tauri::State<VaultState>) -> Result<String, String> {
    let root = state.root.lock().unwrap().clone().ok_or("no vault root")?;
    let legacy = root.join(".order-legacy");
    // Skip if a backup already exists from within the last 60 s.
    if legacy.is_dir() {
        let entries = fs::read_dir(&legacy).map_err(|e| e.to_string())?;
        for e in entries.flatten() {
            if !e.file_name().to_string_lossy().starts_with("backup-") { continue; }
            if let Ok(meta) = e.metadata() {
                if let Ok(modified) = meta.modified() {
                    if modified.elapsed().unwrap_or_default().as_secs() < 60 {
                        return Ok(e.path().to_string_lossy().to_string());
                    }
                }
            }
        }
    }
    let ts = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs();
    let dt = chrono::DateTime::from_timestamp(ts as i64, 0)
        .ok_or("bad timestamp")?
        .format("%Y%m%dT%H%M%S")
        .to_string();
    let dest = legacy.join(format!("backup-{dt}"));
    copy_dir_all(&root, &dest)?;
    Ok(dest.to_string_lossy().to_string())
}

fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        // Don't recurse into the backup directory itself
        if name == ".order-legacy" { continue; }
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst.join(name))?;
        } else {
            fs::copy(entry.path(), dst.join(name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Read raw bytes for a vault-relative path. Used by the `vaultasset`
/// URI-scheme handler to serve attachment images to the webview (the
/// stock asset:// protocol can't reach a bookmarked iOS folder).
pub fn read_asset(state: &VaultState, rel: &str) -> Result<Vec<u8>, String> {
    fs::read(resolve(state, rel)?).map_err(|e| e.to_string())
}

/// Read an attachment's raw bytes over IPC (returned as an ArrayBuffer). On
/// iOS the `vaultasset://` URI scheme doesn't reach `<img>`, so the frontend
/// loads images through this proven-working command instead and swaps in a
/// blob: URL (see src/lib/ios-images.ts).
#[tauri::command]
pub fn vault_read_asset_bytes(
    state: tauri::State<VaultState>,
    rel: String,
) -> Result<tauri::ipc::Response, String> {
    read_asset(&state, &rel).map(tauri::ipc::Response::new)
}

/// Read a byte range (start..=end inclusive) of a vault-relative file.
/// Used by the vaultasset handler to serve HTTP-Range requests for
/// video files — without this, WebKit can't stream a multi-MB .mov
/// efficiently and every seek triggers a full re-download that locks
/// the IPC bridge and stalls the UI.
pub fn read_asset_range(
    state: &VaultState,
    rel: &str,
    start: u64,
    end: u64,
) -> Result<(Vec<u8>, u64), String> {
    use std::io::{Read, Seek, SeekFrom};
    let path = resolve(state, rel)?;
    let mut f = fs::File::open(&path).map_err(|e| e.to_string())?;
    let total = f.metadata().map_err(|e| e.to_string())?.len();
    let actual_end = end.min(total.saturating_sub(1));
    if start > actual_end {
        return Err(format!("range start {start} out of bounds (file size {total})"));
    }
    let len = (actual_end - start + 1) as usize;
    f.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; len];
    f.read_exact(&mut buf).map_err(|e| e.to_string())?;
    Ok((buf, total))
}

/// File size in bytes for a vault-relative path, without reading any
/// content. Used by the vaultasset handler when answering Range
/// requests so it can populate Content-Range / Content-Length.
pub fn asset_size(state: &VaultState, rel: &str) -> Result<u64, String> {
    fs::metadata(resolve(state, rel)?).map(|m| m.len()).map_err(|e| e.to_string())
}

/// Best-effort MIME from a file extension, for the asset handler.
pub fn mime_for(rel: &str) -> &'static str {
    match rel.rsplit('.').next().map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("pdf") => "application/pdf",
        // QuickTime .mov and H.264/H.265 .mp4 both ride the mp4 container
        // in practice — Safari / WebKit play either as `video/mp4`.
        Some("mov") | Some("mp4") | Some("m4v") => "video/mp4",
        Some("webm") => "video/webm",
        // Cached read-aloud recordings (see src/lib/tts.ts).
        Some("mp3") => "audio/mpeg",
        Some("m4a") | Some("aac") => "audio/mp4",
        Some("wav") => "audio/wav",
        // Dated HTML notes render in an <iframe> via the vaultasset:// scheme,
        // so the file itself and any sibling assets it references must be
        // served with correct types.
        Some("html") | Some("htm") => "text/html",
        Some("css") => "text/css",
        Some("js") | Some("mjs") => "text/javascript",
        Some("json") => "application/json",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;

    /// Build a VaultState rooted at `dir` so resolve() targets it. Uses
    /// the same shape as the iOS / desktop runtime path.
    fn state_at(dir: PathBuf) -> VaultState {
        let s = VaultState::default();
        *s.root.lock().unwrap() = Some(dir);
        s
    }

    fn tmp_vault_with_file(name: &str, bytes: &[u8]) -> (tempfile::TempDir, VaultState) {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join(name);
        let mut f = fs::File::create(&path).expect("create file");
        f.write_all(bytes).expect("write file");
        let state = state_at(dir.path().to_path_buf());
        (dir, state)
    }

    #[test]
    fn range_slice_returns_exact_bytes_for_middle_window() {
        // 256 sequential bytes — easy to assert on by value.
        let payload: Vec<u8> = (0u8..=255).collect();
        let (_dir, state) = tmp_vault_with_file("video.mov", &payload);
        let (slice, total) = read_asset_range(&state, "video.mov", 100, 199).expect("range read");
        assert_eq!(total, 256, "reports correct total size");
        assert_eq!(slice.len(), 100, "returns exactly (end - start + 1) bytes");
        assert_eq!(slice[0], 100, "starts at the requested offset");
        assert_eq!(slice[99], 199, "ends at the inclusive end");
    }

    #[test]
    fn range_slice_clamps_end_past_eof() {
        let payload: Vec<u8> = (0u8..=99).collect();
        let (_dir, state) = tmp_vault_with_file("video.mp4", &payload);
        // Request goes past EOF — the slice should clamp to file end,
        // matching HTTP Range semantics ("read what's available").
        let (slice, total) = read_asset_range(&state, "video.mp4", 50, 9999).expect("range read");
        assert_eq!(total, 100);
        assert_eq!(slice.len(), 50, "clamped to file length");
        assert_eq!(slice[0], 50);
        assert_eq!(slice[49], 99);
    }

    #[test]
    fn range_slice_rejects_start_past_eof() {
        let payload: Vec<u8> = vec![0xAB; 64];
        let (_dir, state) = tmp_vault_with_file("video.webm", &payload);
        let err = read_asset_range(&state, "video.webm", 200, 300).expect_err("should fail");
        assert!(err.contains("out of bounds"), "error mentions out of bounds: {err}");
    }

    #[test]
    fn asset_size_returns_file_length_without_reading() {
        let payload: Vec<u8> = vec![0; 12345];
        let (_dir, state) = tmp_vault_with_file("big.mov", &payload);
        let size = asset_size(&state, "big.mov").expect("size");
        assert_eq!(size, 12345);
    }
}
