//! The `.chat.md` on-disk format + incremental transcript writing. A chat is an
//! ordinary markdown note: YAML front matter marking it a chat, date-prefixed
//! filename, clearly delineated turns, and a compact one-line record per tool
//! call so the prose stays readable. Written turn-by-turn so a crash never loses
//! the session. Everything routes through the vault (fs_tools resolver), so it's
//! identical on macOS + iOS.

use super::fs_tools::resolve_in_vault;
use chrono::Local;
use std::path::Path;

pub fn sanitize(title: &str) -> String {
    let t = title.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "-");
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = t.trim();
    if t.is_empty() { "Chat".into() } else { t.chars().take(60).collect() }
}

/// Extract just the human/agent prose from a `.chat.md` transcript — drop the
/// YAML front matter and the compact tool-call lines (`> 🔧 …`) / blockquote
/// notes, keeping the `## You` / `## Agent` turns. Used to summarise a chat into
/// a meaningful filename title.
pub fn conversation_text(raw: &str) -> String {
    // Skip the leading `---\n … \n---\n` front matter block if present.
    let body = match raw.strip_prefix("---\n") {
        Some(rest) => match rest.find("\n---\n") {
            Some(end) => &rest[end + 5..],
            None => rest.find("\n---").map(|e| &rest[e + 4..]).unwrap_or(rest),
        },
        None => raw,
    };
    let mut out = String::new();
    for line in body.lines() {
        // Tool-call one-liners and note blockquotes carry no topic signal.
        let t = line.trim_start();
        if t.starts_with('>') { continue; }
        out.push_str(line);
        out.push('\n');
    }
    out.trim().to_string()
}

/// Create a new chat file in `dir_rel` (vault-relative), returning its vault-
/// relative path. Filename: `YYYY-MM-DD HHMM <title>.chat.md`, disambiguated if
/// it already exists. Writes the front matter only; turns are appended later.
pub fn create_chat(root: &Path, dir_rel: &str, title: &str) -> Result<String, String> {
    let now = Local::now();
    let clean = sanitize(title);
    let stamp = now.format("%Y-%m-%d %H%M").to_string();
    // The `.chat.md` extension already marks it a chat, so a default "Chat" title
    // would just read as "… Chat.chat.md". Drop it — timestamp only — unless the
    // caller gave a real title.
    let base = if clean.is_empty() || clean == "Chat" { stamp } else { format!("{stamp} {clean}") };
    let dir = dir_rel.trim().trim_matches('/');
    let mk = |name: &str| if dir.is_empty() { format!("{name}.chat.md") } else { format!("{dir}/{name}.chat.md") };
    // Ensure the directory exists.
    if !dir.is_empty() {
        let abs = resolve_in_vault(root, dir)?;
        std::fs::create_dir_all(&abs).map_err(|e| format!("create chat dir: {e}"))?;
    }
    let mut rel = mk(&base);
    let mut n = 2;
    while resolve_in_vault(root, &rel)?.exists() {
        rel = mk(&format!("{base} {n}"));
        n += 1;
    }
    // Chats are first-class spacetime events: a date + start time puts them on
    // the calendar/timeline like any dated note. The title carries the time so
    // several chats in one day stay distinct in the (date, title) natural key.
    let hhmm = now.format("%H:%M").to_string();
    let ev_title = if clean == "Chat" { format!("Chat {hhmm}") } else { clean.clone() };
    let fm = format!(
        "---\ntype: chat\ndate: \"{}\"\nstartTime: \"{}\"\nallDay: false\ncreated: {}\ntitle: \"{}\"\n---\n\n",
        now.format("%Y-%m-%d"),
        hhmm,
        now.to_rfc3339(),
        ev_title.replace('"', "'"),
    );
    let abs = resolve_in_vault(root, &rel)?;
    std::fs::write(&abs, fm).map_err(|e| format!("write chat: {e}"))?;
    Ok(rel)
}

fn append(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    use std::io::Write;
    let abs = resolve_in_vault(root, rel)?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&abs)
        .map_err(|e| format!("open chat for append: {e}"))?;
    f.write_all(text.as_bytes()).map_err(|e| format!("append chat: {e}"))?;
    Ok(())
}

/// Append the user's turn.
pub fn append_user(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    append(root, rel, &format!("## You\n\n{}\n\n", text.trim()))
}

/// Append a user turn carrying image attachments: the text (if any) followed by
/// one Obsidian-style `![[filename]]` embed per image. The embeds make the images
/// render in the transcript AND let `reconstruct_history` re-attach them as vision
/// blocks on later turns (so the model keeps "seeing" them across the conversation).
pub fn append_user_with_images(root: &Path, rel: &str, text: &str, image_files: &[String]) -> Result<(), String> {
    let mut body = String::from("## You\n\n");
    let t = text.trim();
    if !t.is_empty() {
        body.push_str(t);
        body.push_str("\n\n");
    }
    for f in image_files {
        body.push_str(&format!("![[{f}]]\n"));
    }
    body.push('\n');
    append(root, rel, &body)
}

/// Append the agent's turn: its prose, plus a compact record of any tool calls.
/// `tool_lines` are pre-formatted one-liners like `read_file(notes/todo.md) → ok`.
pub fn append_agent(root: &Path, rel: &str, text: &str, tool_lines: &[String]) -> Result<(), String> {
    let mut body = String::from("## Agent\n\n");
    if !tool_lines.is_empty() {
        for l in tool_lines {
            body.push_str(&format!("> 🔧 {l}\n"));
        }
        body.push('\n');
    }
    let t = text.trim();
    if !t.is_empty() {
        body.push_str(t);
        body.push_str("\n\n");
    }
    append(root, rel, &body)
}

/// A note when a turn hit the tool-iteration ceiling.
pub fn append_note(root: &Path, rel: &str, note: &str) -> Result<(), String> {
    append(root, rel, &format!("> _{}_\n\n", note))
}
