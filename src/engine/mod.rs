//! Pure, unit-testable analysis logic.
//!
//! Nothing in this module performs I/O, database access or HTTP calls.

pub mod coverage_parser;
pub mod diff_parser;
pub mod gate_evaluator;
pub mod glob_matcher;
pub mod sarif_parser;

/// Normalizes a source file path to a POSIX, repo-relative-looking path.
///
/// - trims whitespace and optional surrounding double quotes,
/// - converts backslashes to forward slashes,
/// - collapses repeated slashes,
/// - removes leading `./` segments.
///
/// Leading slashes are preserved so absolute coverage paths stay absolute.
pub fn normalize_path(input: &str) -> String {
    let trimmed = input.trim();
    let unquoted = if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        &trimmed[1..trimmed.len() - 1]
    } else {
        trimmed
    };

    let replaced = unquoted.replace('\\', "/");
    let mut without_dot = replaced.as_str();
    while let Some(rest) = without_dot.strip_prefix("./") {
        without_dot = rest;
    }

    let mut collapsed = String::with_capacity(without_dot.len());
    for ch in without_dot.chars() {
        if ch == '/' && collapsed.ends_with('/') {
            continue;
        }
        collapsed.push(ch);
    }
    collapsed
}

/// Converts a SARIF `artifactLocation.uri` into a normalized file path.
///
/// Supports plain relative URIs, `file://` URIs and percent-encoded characters.
pub fn uri_to_path(uri: &str) -> String {
    let trimmed = uri.trim();
    let without_scheme = trimmed.strip_prefix("file://").unwrap_or(trimmed);
    normalize_path(&percent_decode(without_scheme))
}

fn percent_decode(input: &str) -> String {
    if !input.contains('%') {
        return input.to_string();
    }

    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
            {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Returns true when one path is a path-component suffix of the other.
///
/// `src/main.rs` and `/build/project/src/main.rs` match, while `ain.rs` does not.
pub(crate) fn is_path_suffix(candidate: &str, reported: &str) -> bool {
    has_component_suffix(candidate, reported) || has_component_suffix(reported, candidate)
}

fn has_component_suffix(full: &str, suffix: &str) -> bool {
    if suffix.is_empty() || full.len() <= suffix.len() || !full.ends_with(suffix) {
        return false;
    }
    full.as_bytes()[full.len() - suffix.len() - 1] == b'/'
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_windows_and_dot_segments() {
        assert_eq!(
            normalize_path(".\\src\\engine\\mod.rs"),
            "src/engine/mod.rs"
        );
        assert_eq!(normalize_path("././src//main.rs"), "src/main.rs");
        assert_eq!(normalize_path("  src/main.rs  "), "src/main.rs");
        assert_eq!(normalize_path("\"src/my file.rs\""), "src/my file.rs");
        assert_eq!(normalize_path(""), "");
    }

    #[test]
    fn preserves_absolute_paths() {
        assert_eq!(
            normalize_path("/home/ci/project/src/lib.rs"),
            "/home/ci/project/src/lib.rs"
        );
    }

    #[test]
    fn converts_file_uris_and_percent_encoding() {
        assert_eq!(uri_to_path("src/my%20file.rs"), "src/my file.rs");
        assert_eq!(
            uri_to_path("file:///home/ci/src/main.rs"),
            "/home/ci/src/main.rs"
        );
        assert_eq!(uri_to_path("./src/lib.rs"), "src/lib.rs");
        assert_eq!(uri_to_path("src/100%25.rs"), "src/100%.rs");
        assert_eq!(uri_to_path("src/not%ZZencoded.rs"), "src/not%ZZencoded.rs");
    }

    #[test]
    fn suffix_matching_respects_component_boundaries() {
        assert!(is_path_suffix("src/main.rs", "/build/project/src/main.rs"));
        assert!(is_path_suffix("/build/project/src/main.rs", "src/main.rs"));
        assert!(is_path_suffix("main.rs", "src/main.rs"));
        assert!(!is_path_suffix("in.rs", "src/main.rs"));
        assert!(!is_path_suffix("src/main.rs", "src/main.rs.bak"));
    }
}
