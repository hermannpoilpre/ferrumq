//! POSIX glob exclusion matcher built on `globset`.

use globset::{GlobBuilder, GlobSet, GlobSetBuilder};

use super::normalize_path;

/// Compiled set of exclusion patterns.
///
/// Patterns use POSIX-style separators, `*` does not cross `/`, and `**`
/// matches across directories.
#[derive(Debug, Clone, Default)]
pub struct GlobMatcher {
    set: GlobSet,
    pattern_count: usize,
}

impl GlobMatcher {
    /// Compiles exclusion patterns. Empty or whitespace-only patterns are ignored.
    ///
    /// A trailing `/` is expanded to `/**` so `tests/` excludes the directory tree.
    pub fn new<P: AsRef<str>>(patterns: &[P]) -> Result<Self, globset::Error> {
        let mut builder = GlobSetBuilder::new();
        let mut pattern_count = 0;

        for pattern in patterns {
            let Some(normalized) = normalize_pattern(pattern.as_ref()) else {
                continue;
            };
            let glob = GlobBuilder::new(&normalized)
                .literal_separator(true)
                .build()?;
            builder.add(glob);
            pattern_count += 1;
        }

        Ok(Self {
            set: builder.build()?,
            pattern_count,
        })
    }

    /// Returns true when `path` matches at least one exclusion pattern.
    ///
    /// Absolute paths (for example LCOV `SF:/home/ci/project/src/a.rs`) are
    /// also tested at each path-component suffix so repo-relative patterns
    /// such as `tests/**` still apply. Relative paths are matched strictly.
    pub fn is_excluded(&self, path: &str) -> bool {
        let normalized = normalize_path(path);
        if normalized.is_empty() {
            return false;
        }
        if self.set.is_match(&normalized) {
            return true;
        }
        if normalized.starts_with('/') {
            for (index, _) in normalized.match_indices('/') {
                let suffix = &normalized[index + 1..];
                if !suffix.is_empty() && self.set.is_match(suffix) {
                    return true;
                }
            }
        }
        false
    }

    pub fn pattern_count(&self) -> usize {
        self.pattern_count
    }

    pub fn is_empty(&self) -> bool {
        self.pattern_count == 0
    }
}

fn normalize_pattern(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut pattern = trimmed.replace('\\', "/");
    while let Some(rest) = pattern.strip_prefix("./") {
        pattern = rest.to_string();
    }
    if pattern.ends_with('/') {
        pattern.push_str("**");
    }
    Some(pattern)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matcher(patterns: &[&str]) -> GlobMatcher {
        GlobMatcher::new(patterns).expect("patterns should compile")
    }

    #[test]
    fn empty_matcher_excludes_nothing() {
        let matcher = GlobMatcher::new::<&str>(&[]).expect("empty set compiles");
        assert!(matcher.is_empty());
        assert_eq!(matcher.pattern_count(), 0);
        assert!(!matcher.is_excluded("src/lib.rs"));
        assert!(!matcher.is_excluded(""));
    }

    #[test]
    fn double_star_sql_matches_root_and_nested_files() {
        let matcher = matcher(&["**/*.sql"]);
        assert!(matcher.is_excluded("schema.sql"));
        assert!(matcher.is_excluded("db/schema.sql"));
        assert!(matcher.is_excluded("a/b/c/schema.sql"));
        assert!(!matcher.is_excluded("db/schema.sqlx"));
        assert!(!matcher.is_excluded("src/main.rs"));
    }

    #[test]
    fn directory_patterns_exclude_nested_tree_only() {
        let matcher = matcher(&["tests/**", "src/generated/**"]);
        assert!(matcher.is_excluded("tests/a.rs"));
        assert!(matcher.is_excluded("tests/unit/deep/a.rs"));
        assert!(matcher.is_excluded("src/generated/proto.rs"));
        assert!(!matcher.is_excluded("src/tests/a.rs"));
        assert!(!matcher.is_excluded("testsuite/a.rs"));
        assert!(!matcher.is_excluded("src/generated.rs"));
    }

    #[test]
    fn literal_separator_prevents_single_star_crossing_directories() {
        let matcher = matcher(&["*.sql"]);
        assert!(matcher.is_excluded("schema.sql"));
        assert!(!matcher.is_excluded("db/schema.sql"));
    }

    #[test]
    fn double_star_config_pattern_matches_root_and_nested() {
        let matcher = matcher(&["**/*.config.*"]);
        assert!(matcher.is_excluded("vite.config.ts"));
        assert!(matcher.is_excluded("packages/web/vite.config.ts"));
        assert!(!matcher.is_excluded("src/config.ts"));
    }

    #[test]
    fn trailing_slash_is_treated_as_directory_glob() {
        let matcher = matcher(&["tests/"]);
        assert!(matcher.is_excluded("tests/a.rs"));
        assert!(matcher.is_excluded("tests/nested/a.rs"));
        assert!(!matcher.is_excluded("src/tests/a.rs"));
    }

    #[test]
    fn ignores_blank_patterns_and_counts_real_ones() {
        let matcher = matcher(&["", "   ", "**/*.sql"]);
        assert_eq!(matcher.pattern_count(), 1);
        assert!(!matcher.is_empty());
    }

    #[test]
    fn normalizes_paths_and_patterns() {
        let matcher = matcher(&["./src\\generated/**"]);
        assert!(matcher.is_excluded("src/generated/a.rs"));
        assert!(matcher.is_excluded(".\\src\\generated\\a.rs"));
        assert!(!matcher.is_excluded("src/other/a.rs"));
    }

    #[test]
    fn multiple_patterns_are_combined_as_or() {
        let matcher = matcher(&["**/*.sql", "migrations/**", "**/*.config.*"]);
        assert!(matcher.is_excluded("db/schema.sql"));
        assert!(matcher.is_excluded("migrations/V1__init.sql"));
        assert!(matcher.is_excluded("src/vite.config.ts"));
        assert!(!matcher.is_excluded("src/app.ts"));
    }

    #[test]
    fn absolute_paths_can_match_directory_patterns() {
        let matcher = matcher(&["**/*.sql", "**/migrations/**"]);
        assert!(matcher.is_excluded("/home/ci/project/db/schema.sql"));
        assert!(matcher.is_excluded("/home/ci/project/migrations/V1.sql"));
    }

    #[test]
    fn absolute_paths_are_matched_against_component_suffixes() {
        let matcher = matcher(&["tests/**", "src/config.ts", "**/*.generated.rs"]);
        assert!(matcher.is_excluded("/home/ci/project/tests/a.rs"));
        assert!(matcher.is_excluded("/home/ci/project/src/config.ts"));
        assert!(matcher.is_excluded("/home/ci/project/src/deep/code.generated.rs"));
        assert!(!matcher.is_excluded("/home/ci/project/src/app.ts"));
        // Relative paths stay anchored: a nested tests/ folder is not excluded.
        assert!(!matcher.is_excluded("vendor/src/tests/a.rs"));
    }

    #[test]
    fn invalid_patterns_return_an_error() {
        assert!(GlobMatcher::new(&["["]).is_err());
    }
}
