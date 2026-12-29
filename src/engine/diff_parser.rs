//! Unified Git diff parser.
//!
//! Produces a map of `file path -> set of added/modified line numbers` in the
//! new version of each file. Deleted lines and lines outside hunks are ignored.

use std::collections::{HashMap, HashSet};

use super::normalize_path;

/// Parses a unified diff and returns the modified lines per file.
///
/// Files that only have deletions (or no hunks) are omitted from the result.
pub fn parse_unified_diff(diff: &str) -> HashMap<String, HashSet<u32>> {
    let mut result: HashMap<String, HashSet<u32>> = HashMap::new();
    let mut current_file: Option<String> = None;
    let mut current_new_line: u32 = 0;
    let mut old_remaining: u32 = 0;
    let mut new_remaining: u32 = 0;

    for raw_line in diff.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);

        if old_remaining > 0 || new_remaining > 0 {
            match line.as_bytes().first().copied() {
                // "\ No newline at end of file" marker.
                Some(b'\\') => continue,
                Some(b'+') => {
                    if let Some(path) = current_file.as_ref() {
                        result
                            .entry(path.clone())
                            .or_default()
                            .insert(current_new_line);
                    }
                    current_new_line = current_new_line.saturating_add(1);
                    new_remaining = new_remaining.saturating_sub(1);
                    continue;
                }
                Some(b'-') => {
                    old_remaining = old_remaining.saturating_sub(1);
                    continue;
                }
                // Context line, including a stripped empty line.
                Some(b' ') | None => {
                    current_new_line = current_new_line.saturating_add(1);
                    old_remaining = old_remaining.saturating_sub(1);
                    new_remaining = new_remaining.saturating_sub(1);
                    continue;
                }
                // Malformed hunk body: recover by closing the hunk and parsing
                // this line as a potential header below.
                Some(_) => {
                    old_remaining = 0;
                    new_remaining = 0;
                }
            }
        }

        if line.starts_with("diff --git ") {
            current_file = None;
        } else if let Some(rest) = line.strip_prefix("+++ ") {
            current_file = parse_target_path(rest);
        } else if let Some(header) = parse_hunk_header(line) {
            current_new_line = header.new_start;
            old_remaining = header.old_count;
            new_remaining = header.new_count;
        }
    }

    result
}

struct HunkHeader {
    old_count: u32,
    new_start: u32,
    new_count: u32,
}

fn parse_hunk_header(line: &str) -> Option<HunkHeader> {
    let rest = line.strip_prefix("@@ ")?;
    let end = rest.find(" @@")?;
    let mut ranges = rest[..end].split_whitespace();
    let old = ranges.next()?.strip_prefix('-')?;
    let new = ranges.next()?.strip_prefix('+')?;
    if ranges.next().is_some() {
        return None;
    }

    let (_, old_count) = parse_range(old)?;
    let (new_start, new_count) = parse_range(new)?;
    Some(HunkHeader {
        old_count,
        new_start,
        new_count,
    })
}

fn parse_range(raw: &str) -> Option<(u32, u32)> {
    match raw.split_once(',') {
        Some((start, count)) => Some((start.parse().ok()?, count.parse().ok()?)),
        None => Some((raw.parse().ok()?, 1)),
    }
}

fn parse_target_path(raw: &str) -> Option<String> {
    let without_timestamp = raw.split('\t').next().unwrap_or(raw).trim();
    if without_timestamp == "/dev/null" {
        return None;
    }

    let unquoted = unquote_git_path(without_timestamp);
    let path = unquoted.strip_prefix("b/").unwrap_or(&unquoted);
    let normalized = normalize_path(path);
    if normalized.is_empty() || normalized == "/dev/null" {
        None
    } else {
        Some(normalized)
    }
}

/// Decodes Git's C-style quoted paths (escapes and octal UTF-8 bytes).
fn unquote_git_path(raw: &str) -> String {
    if raw.len() < 2 || !raw.starts_with('"') || !raw.ends_with('"') {
        return raw.to_string();
    }

    let bytes = &raw.as_bytes()[1..raw.len() - 1];
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] != b'\\' || index + 1 >= bytes.len() {
            out.push(bytes[index]);
            index += 1;
            continue;
        }

        let next = bytes[index + 1];
        match next {
            b'n' => {
                out.push(b'\n');
                index += 2;
            }
            b'r' => {
                out.push(b'\r');
                index += 2;
            }
            b't' => {
                out.push(b'\t');
                index += 2;
            }
            b'"' => {
                out.push(b'"');
                index += 2;
            }
            b'\\' => {
                out.push(b'\\');
                index += 2;
            }
            b'0'..=b'7' if index + 3 < bytes.len() => {
                let octal = |byte: u8| (b'0'..=b'7').contains(&byte).then_some(byte - b'0');
                match (
                    octal(bytes[index + 1]),
                    octal(bytes[index + 2]),
                    octal(bytes[index + 3]),
                ) {
                    (Some(a), Some(b), Some(c)) => {
                        out.push((a << 6) | (b << 3) | c);
                        index += 4;
                    }
                    _ => {
                        out.push(next);
                        index += 2;
                    }
                }
            }
            other => {
                out.push(other);
                index += 2;
            }
        }
    }

    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(values: &[u32]) -> HashSet<u32> {
        values.iter().copied().collect()
    }

    #[test]
    fn empty_diff_produces_empty_map() {
        assert!(parse_unified_diff("").is_empty());
        assert!(parse_unified_diff("\n\n").is_empty());
    }

    #[test]
    fn parses_single_hunk_with_additions_deletions_and_context() {
        let diff = "\
diff --git a/src/lib.rs b/src/lib.rs
index 1111111..2222222 100644
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1,4 +1,5 @@
 fn main() {
-    old();
+    new();
     context();
+    added();
 }
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed.get("src/lib.rs"), Some(&lines(&[2, 4])));
    }

    #[test]
    fn parses_multiple_hunks_with_independent_line_cursors() {
        let diff = "\
--- a/app.rs
+++ b/app.rs
@@ -1,3 +1,4 @@
 line1
+added2
 line2
 line3
@@ -10,2 +11,3 @@ fn section() {
 line10
+added12
 line11
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("app.rs"), Some(&lines(&[2, 12])));
    }

    #[test]
    fn parses_new_file_from_dev_null() {
        let diff = "\
diff --git a/new.rs b/new.rs
new file mode 100644
--- /dev/null
+++ b/new.rs
@@ -0,0 +1,3 @@
+fn a() {}
+
+fn b() {}
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("new.rs"), Some(&lines(&[1, 2, 3])));
    }

    #[test]
    fn ignores_deleted_files_and_keeps_following_files() {
        let diff = "\
diff --git a/old.rs b/old.rs
deleted file mode 100644
--- a/old.rs
+++ /dev/null
@@ -1,2 +0,0 @@
-line1
-line2
diff --git a/keep.rs b/keep.rs
--- a/keep.rs
+++ b/keep.rs
@@ -1 +1,2 @@
 keep
+added
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.len(), 1);
        assert!(!parsed.contains_key("old.rs"));
        assert_eq!(parsed.get("keep.rs"), Some(&lines(&[2])));
    }

    #[test]
    fn deletion_only_hunk_does_not_create_entry() {
        let diff = "\
--- a/keep.rs
+++ b/keep.rs
@@ -1,2 +1,1 @@
 keep
-removed
";
        assert!(parse_unified_diff(diff).is_empty());
    }

    #[test]
    fn parses_multiple_files() {
        let diff = "\
diff --git a/a.rs b/a.rs
--- a/a.rs
+++ b/a.rs
@@ -1,1 +1,2 @@
 a
+b
diff --git a/dir/b.rs b/dir/b.rs
--- a/dir/b.rs
+++ b/dir/b.rs
@@ -5,0 +6,2 @@
+x
+y
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("a.rs"), Some(&lines(&[2])));
        assert_eq!(parsed.get("dir/b.rs"), Some(&lines(&[6, 7])));
    }

    #[test]
    fn handles_hunk_header_without_counts() {
        let diff = "\
--- a/file.rs
+++ b/file.rs
@@ -3 +3,2 @@
 context
+added
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("file.rs"), Some(&lines(&[4])));
    }

    #[test]
    fn ignores_no_newline_markers() {
        let diff = "\
--- a/file.rs
+++ b/file.rs
@@ -1,2 +1,2 @@
 a
-b
\\ No newline at end of file
+c
\\ No newline at end of file
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("file.rs"), Some(&lines(&[2])));
    }

    #[test]
    fn added_line_that_looks_like_a_file_header_is_still_an_addition() {
        let diff = "\
--- a/file.rs
+++ b/file.rs
@@ -1,1 +1,2 @@
 context
+++ b/not-a-header.rs
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed.get("file.rs"), Some(&lines(&[2])));
        assert!(!parsed.contains_key("not-a-header.rs"));
    }

    #[test]
    fn binary_diffs_are_ignored() {
        let diff = "\
diff --git a/img.png b/img.png
index 1111111..2222222 100644
Binary files a/img.png and b/img.png differ
";
        assert!(parse_unified_diff(diff).is_empty());
    }

    #[test]
    fn handles_crlf_line_endings() {
        let diff = "--- a/file.rs\r\n+++ b/file.rs\r\n@@ -1 +1,2 @@\r\n context\r\n+added\r\n";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("file.rs"), Some(&lines(&[2])));
    }

    #[test]
    fn unquotes_git_paths_with_spaces_and_escapes() {
        let diff = r#"--- "a/dir/old name.rs"
+++ "b/dir/new name.rs"
@@ -1 +1,2 @@
 x
+y
"#;
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("dir/new name.rs"), Some(&lines(&[2])));
    }

    #[test]
    fn decodes_octal_escaped_utf8_paths() {
        // "caf\303\251.rs" is UTF-8 for "café.rs".
        let diff = "--- a/caf\\303\\251.rs\n+++ \"b/caf\\303\\251.rs\"\n@@ -1 +1,2 @@\n x\n+y\n";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("café.rs"), Some(&lines(&[2])));
    }

    #[test]
    fn strips_dot_slash_and_normalizes_backslashes() {
        let diff = "--- a/file.rs\n+++ b/.\\src\\file.rs\n@@ -1 +1,2 @@\n x\n+y\n";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("src/file.rs"), Some(&lines(&[2])));
    }

    #[test]
    fn treats_stripped_empty_lines_as_context() {
        let diff = "\
--- a/file.rs
+++ b/file.rs
@@ -1,3 +1,4 @@
 line1

+added
 line3
";
        let parsed = parse_unified_diff(diff);
        assert_eq!(parsed.get("file.rs"), Some(&lines(&[3])));
    }

    #[test]
    fn malformed_hunk_header_is_ignored() {
        let diff = "\
--- a/file.rs
+++ b/file.rs
@@ -oops +1,2 @@
+added
";
        assert!(parse_unified_diff(diff).is_empty());
    }
}
