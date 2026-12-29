//! Coverage report parsers for LCOV and JaCoCo XML.

use std::collections::{BTreeMap, BTreeSet};

use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use thiserror::Error;

use super::normalize_path;

/// Executable lines reported for a single source file.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FileCoverage {
    pub file_path: String,
    pub covered_lines: BTreeSet<u32>,
    pub uncovered_lines: BTreeSet<u32>,
}

impl FileCoverage {
    pub fn lines_found(&self) -> u32 {
        (self.covered_lines.len() + self.uncovered_lines.len()) as u32
    }

    pub fn lines_hit(&self) -> u32 {
        self.covered_lines.len() as u32
    }

    fn record(&mut self, line: u32, covered: bool) {
        if line == 0 {
            return;
        }
        if covered {
            self.uncovered_lines.remove(&line);
            self.covered_lines.insert(line);
        } else if !self.covered_lines.contains(&line) {
            self.uncovered_lines.insert(line);
        }
    }
}

#[derive(Debug, Error)]
pub enum CoverageError {
    #[error("invalid JaCoCo XML: {0}")]
    Xml(String),
}

/// Auto-detects the coverage format (XML => JaCoCo, otherwise LCOV).
pub fn parse_coverage(input: &str) -> Result<Vec<FileCoverage>, CoverageError> {
    let trimmed = input.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with('<') {
        parse_jacoco_xml(input)
    } else {
        Ok(parse_lcov(input))
    }
}

/// Parses an LCOV trace file. Only `SF` and `DA` records matter for line coverage.
pub fn parse_lcov(input: &str) -> Vec<FileCoverage> {
    let mut records: BTreeMap<String, FileCoverage> = BTreeMap::new();
    let mut current_file: Option<String> = None;

    for raw_line in input.lines() {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);

        if let Some(rest) = line.strip_prefix("SF:") {
            let path = normalize_path(rest);
            current_file = if path.is_empty() { None } else { Some(path) };
        } else if line.trim() == "end_of_record" {
            current_file = None;
        } else if let Some(rest) = line.strip_prefix("DA:") {
            let Some(path) = current_file.as_ref() else {
                continue;
            };
            let mut fields = rest.split(',');
            let Some(line_number) = fields
                .next()
                .and_then(|value| value.trim().parse::<u32>().ok())
            else {
                continue;
            };
            let Some(hits) = fields
                .next()
                .and_then(|value| value.trim().parse::<f64>().ok())
            else {
                continue;
            };

            let entry = records.entry(path.clone()).or_insert_with(|| FileCoverage {
                file_path: path.clone(),
                ..FileCoverage::default()
            });
            entry.record(line_number, hits > 0.0);
        }
    }

    records.into_values().collect()
}

/// Parses a JaCoCo XML report using streaming XML events.
///
/// Only `<sourcefile>` line records are considered; aggregate counters are
/// ignored so the result always reflects per-line data.
pub fn parse_jacoco_xml(xml: &str) -> Result<Vec<FileCoverage>, CoverageError> {
    let mut reader = Reader::from_str(xml.trim_start_matches('\u{feff}'));
    reader.config_mut().trim_text(true);

    let mut package: Option<String> = None;
    let mut source_file: Option<String> = None;
    let mut records: BTreeMap<String, FileCoverage> = BTreeMap::new();
    let mut saw_report = false;

    loop {
        match reader.read_event() {
            Err(error) => return Err(CoverageError::Xml(error.to_string())),
            Ok(Event::Eof) => break,
            Ok(Event::Start(element)) => {
                if element.name().as_ref() == "report" {
                    saw_report = true;
                }
                match element.name().as_ref() {
                    "package" => package = attr(&element, "name")?,
                    "sourcefile" => {
                        source_file = build_source_file_path(
                            package.as_deref(),
                            attr(&element, "name")?.as_deref(),
                        );
                    }
                    "line" => handle_jacoco_line(&mut records, source_file.as_deref(), &element)?,
                    _ => {}
                }
            }
            Ok(Event::Empty(element)) => {
                if element.name().as_ref() == "report" {
                    saw_report = true;
                }
                if element.name().as_ref() == "line" {
                    handle_jacoco_line(&mut records, source_file.as_deref(), &element)?;
                }
            }
            Ok(Event::End(element)) => match element.name().as_ref() {
                "sourcefile" => source_file = None,
                "package" => {
                    package = None;
                    source_file = None;
                }
                _ => {}
            },
            _ => {}
        }
    }

    if !saw_report {
        return Err(CoverageError::Xml(
            "missing <report> root element".to_string(),
        ));
    }

    Ok(records.into_values().collect())
}

fn handle_jacoco_line(
    records: &mut BTreeMap<String, FileCoverage>,
    source_file: Option<&str>,
    element: &BytesStart<'_>,
) -> Result<(), CoverageError> {
    let Some(path) = source_file else {
        return Ok(());
    };
    let Some(line_number) = attr(element, "nr")?.and_then(|value| value.parse::<u32>().ok()) else {
        return Ok(());
    };
    let covered_instructions = attr(element, "ci")?
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(0);
    let missed_instructions = attr(element, "mi")?
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(0);

    if covered_instructions == 0 && missed_instructions == 0 {
        return Ok(());
    }

    let entry = records
        .entry(path.to_string())
        .or_insert_with(|| FileCoverage {
            file_path: path.to_string(),
            ..FileCoverage::default()
        });
    entry.record(line_number, covered_instructions > 0);
    Ok(())
}

fn attr(element: &BytesStart<'_>, name: &str) -> Result<Option<String>, CoverageError> {
    let Some(attribute) = element
        .try_get_attribute(name)
        .map_err(|error| CoverageError::Xml(error.to_string()))?
    else {
        return Ok(None);
    };
    let value = attribute
        .normalized_value(XmlVersion::Implicit1_0)
        .map_err(|error| CoverageError::Xml(error.to_string()))?;
    Ok(Some(value.into_owned()))
}

fn build_source_file_path(package: Option<&str>, name: Option<&str>) -> Option<String> {
    let name = name?.trim();
    if name.is_empty() {
        return None;
    }

    let full = match package.map(str::trim).filter(|package| !package.is_empty()) {
        Some(package) => {
            let package = if package.contains('/') || !package.contains('.') {
                package.to_string()
            } else {
                package.replace('.', "/")
            };
            format!("{package}/{name}")
        }
        None => name.to_string(),
    };
    let normalized = normalize_path(&full);
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(lines: &[u32]) -> BTreeSet<u32> {
        lines.iter().copied().collect()
    }

    fn find<'a>(coverages: &'a [FileCoverage], path: &str) -> &'a FileCoverage {
        coverages
            .iter()
            .find(|coverage| coverage.file_path == path)
            .unwrap_or_else(|| panic!("missing coverage for {path}"))
    }

    #[test]
    fn parses_lcov_with_covered_uncovered_and_checksums() {
        let lcov = "\
TN:unit
SF:./src/lib.rs
FN:1,main
FNDA:1,main
DA:1,3
DA:2,0
DA:3,1,abcdef
BRDA:4,0,0,1
LF:3
LH:2
end_of_record
SF:src/util.rs
DA:10,0
DA:11,2
end_of_record
";
        let coverages = parse_lcov(lcov);
        assert_eq!(coverages.len(), 2);

        let lib = find(&coverages, "src/lib.rs");
        assert_eq!(lib.covered_lines, set(&[1, 3]));
        assert_eq!(lib.uncovered_lines, set(&[2]));
        assert_eq!(lib.lines_found(), 3);
        assert_eq!(lib.lines_hit(), 2);

        let util = find(&coverages, "src/util.rs");
        assert_eq!(util.covered_lines, set(&[11]));
        assert_eq!(util.uncovered_lines, set(&[10]));
    }

    #[test]
    fn lcov_merges_records_and_covered_wins_over_uncovered() {
        let lcov = "\
TN:first
SF:src/a.rs
DA:1,0
DA:2,1
end_of_record
TN:second
SF:src/a.rs
DA:1,5
DA:2,0
DA:3,0
end_of_record
";
        let coverages = parse_lcov(lcov);
        assert_eq!(coverages.len(), 1);
        assert_eq!(coverages[0].covered_lines, set(&[1, 2]));
        assert_eq!(coverages[0].uncovered_lines, set(&[3]));
    }

    #[test]
    fn lcov_ignores_malformed_or_orphan_records() {
        let lcov = "\
DA:1,1
SF:
DA:2,1
end_of_record
SF:src/a.rs
DA:not-a-line,1
DA:4,not-a-hit
DA:5
end_of_record
";
        let coverages = parse_lcov(lcov);
        // The file only gets an entry once a valid DA record is recorded.
        assert!(coverages.is_empty());
    }

    #[test]
    fn lcov_handles_crlf_empty_input_and_zero_lines() {
        let lcov = "SF:src\\win\\file.rs\r\nDA:0,1\r\nDA:4,0\r\nDA:5,1e0\r\nend_of_record\r\n";
        let coverages = parse_lcov(lcov);
        assert_eq!(coverages.len(), 1);
        assert_eq!(coverages[0].file_path, "src/win/file.rs");
        assert_eq!(coverages[0].covered_lines, set(&[5]));
        assert_eq!(coverages[0].uncovered_lines, set(&[4]));
        assert!(parse_lcov("").is_empty());
    }

    const JACOCO: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd">
<report name="demo">
  <sessioninfo id="x" start="1" dump="2"/>
  <package name="com/example">
    <class name="com/example/Foo" sourcefilename="Foo.java">
      <method name="bar" desc="()V" line="1">
        <counter type="LINE" missed="0" covered="1"/>
      </method>
      <counter type="LINE" missed="1" covered="2"/>
    </class>
    <sourcefile name="Foo.java">
      <line nr="1" mi="0" ci="3" mb="0" cb="0"/>
      <line nr="2" mi="2" ci="0" mb="0" cb="0"/>
      <line nr="3" mi="0" ci="0" mb="0" cb="0"/>
      <line nr="4" mi="0" ci="1" mb="0" cb="0"/>
      <counter type="LINE" missed="1" covered="2"/>
    </sourcefile>
  </package>
  <package name="com.example.util">
    <sourcefile name="Helper.java">
      <line nr="7" mi="1" ci="0"/>
    </sourcefile>
  </package>
  <group name="more">
    <package name="io/demo">
      <sourcefile name="Main.java">
        <line nr="5" mi="0" ci="2"/>
      </sourcefile>
    </package>
  </group>
</report>
"#;

    #[test]
    fn parses_jacoco_xml_sourcefiles_and_line_states() {
        let coverages = parse_jacoco_xml(JACOCO).expect("valid JaCoCo XML");
        assert_eq!(coverages.len(), 3);

        let foo = find(&coverages, "com/example/Foo.java");
        assert_eq!(foo.covered_lines, set(&[1, 4]));
        assert_eq!(foo.uncovered_lines, set(&[2]));
        assert_eq!(foo.lines_found(), 3);
        assert_eq!(foo.lines_hit(), 2);

        let helper = find(&coverages, "com/example/util/Helper.java");
        assert_eq!(helper.covered_lines, set(&[]));
        assert_eq!(helper.uncovered_lines, set(&[7]));

        let main = find(&coverages, "io/demo/Main.java");
        assert_eq!(main.covered_lines, set(&[5]));
        assert!(main.uncovered_lines.is_empty());
    }

    #[test]
    fn jacoco_handles_empty_package_and_xml_entities() {
        let xml = r#"<report name="x">
          <package name="">
            <sourcefile name="Root.java"><line nr="1" mi="0" ci="1"/></sourcefile>
          </package>
          <package name="p">
            <sourcefile name="A&amp;B.java"><line nr="2" mi="1" ci="0"/></sourcefile>
          </package>
        </report>"#;
        let coverages = parse_jacoco_xml(xml).expect("valid JaCoCo XML");
        assert_eq!(find(&coverages, "Root.java").covered_lines, set(&[1]));
        assert_eq!(find(&coverages, "p/A&B.java").uncovered_lines, set(&[2]));
    }

    #[test]
    fn jacoco_rejects_malformed_or_non_report_documents() {
        assert!(matches!(
            parse_jacoco_xml("<report><package></report>").unwrap_err(),
            CoverageError::Xml(_)
        ));
        assert!(matches!(
            parse_jacoco_xml("<not-a-report/>").unwrap_err(),
            CoverageError::Xml(_)
        ));
        assert!(matches!(
            parse_jacoco_xml("").unwrap_err(),
            CoverageError::Xml(_)
        ));
    }

    #[test]
    fn parse_coverage_auto_detects_xml_and_lcov() {
        let xml = format!("\u{feff}  \n{JACOCO}");
        let from_xml = parse_coverage(&xml).expect("valid JaCoCo XML");
        assert_eq!(from_xml.len(), 3);

        let from_lcov =
            parse_coverage("SF:src/a.rs\nDA:1,1\nDA:2,0\nend_of_record\n").expect("LCOV");
        assert_eq!(from_lcov.len(), 1);
        assert_eq!(from_lcov[0].covered_lines, set(&[1]));
        assert!(parse_coverage("").expect("empty LCOV").is_empty());
    }
}
