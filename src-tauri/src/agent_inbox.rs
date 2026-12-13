use std::path::Path;

fn unread(root: &Path, room: &str, since: u64) -> [Option<u32>; 2] {
    let mut first = [None, None];
    let Ok(files) = std::fs::read_dir(root) else { return first };
    for file in files.flatten() {
        let name = file.file_name();
        let Some(rest) = name.to_str().and_then(|n| n.strip_prefix(room)).and_then(|s| s.strip_prefix('.')) else { continue };
        let Some((role, number)) = rest.strip_suffix(".json").and_then(|s| s.split_once('.')) else { continue };
        let index = match role {
            "codex" => 0,
            "claude" => 1,
            _ => continue,
        };
        let Ok(seq) = number.parse::<u32>() else { continue };
        if !(1..=128).contains(&seq) || file.path().with_extension("read").exists() {
            continue;
        }
        let Some(at) = std::fs::read(file.path()).ok()
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
            .and_then(|msg| msg["at"].as_u64()) else { continue };
        if at >= since {
            first[index] = Some(first[index].unwrap_or(seq).min(seq));
        }
    }
    first
}

#[tauri::command]
pub async fn bridge_unread(room: String, since: u64) -> [Option<u32>; 2] {
    let Ok(home) = std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) else { return [None, None] };
    if !(3..=64).contains(&room.len()) || !room.bytes().all(|c| c.is_ascii_alphanumeric()) {
        return [None, None];
    }
    unread(&Path::new(&home).join(".alter-bridge"), &room, since)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_fresh_unread_messages_from_the_exact_pair() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in ["pair.codex.2", "pair.codex.3", "pair.claude.1", "pair2.claude.2"] {
            std::fs::write(root.join(format!("{name}.json")), r#"{"at":42}"#).unwrap();
        }
        std::fs::write(root.join("pair.codex.1.json"), r#"{"at":39}"#).unwrap();
        std::fs::write(root.join("pair.claude.1.read"), "").unwrap();
        assert_eq!(unread(root, "pair", 40), [Some(2), None]);
        assert_eq!(unread(root, "pair", 43), [None, None]);
    }
}
