# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.2.0] - 2026-12-05

### Added

- **code-complexity-metrics:** `--triage` gives every function and every file (module) a verdict, `Act`, `Inspect` or `OK`, and the situations behind it. The function situations are `deep-nesting`, `flat-sequence`, `do-everything`, `hotspot`, `nested-functions` and `repetition`; the file situations are `overloaded-module` and `shallow-module`. A function with an error has no verdict. Percentiles are taken over the functions left by `--path` and `--exclude`, per language, whatever `--filter` and `--top` present. Below 40 functions of a language the verdicts use absolute thresholds only. JSON adds `population`, `modules` and a `triage` object per function; Markdown and CSV add the triage columns, Markdown a table of modules, and every text format a population line. The thresholds are in `scripts/triage-thresholds.json` and the situations in `references/situations.md`.
- **code-complexity-metrics:** `--sort triage` orders functions `Act`, `Inspect`, `OK`, then by larger Cognitive first. It needs `--triage`.
- **code-complexity-metrics:** the skill is rewritten around three modes that other skills call by name: measure a scope, explain a function and look up a situation.
- **complexity-review** skill. It reviews a module or a change (a diff, a branch or a pull request) and gives a verdict based on measurements from the base skill.
- **complexity-refactoring** skill. It simplifies the functions and files that the situation catalogue flags and confirms the result with measurements and behavior tests.
- A GitHub Actions workflow that runs the code-complexity-metrics tests.

### Changed

- A `**` in a `--path` glob no longer descends into `node_modules` and `.git`, into `target` next to a `Cargo.toml`, or into `dist` and `build` next to a `package.json`. A literal or star segment and a plain path still reach them.
- Versioning: one version per release. `package.json`, the plugin files, the report schema and the `metadata.version` of every skill state it, and a test checks that they agree. A change of a rule, a threshold or a signature raises the minor version; the patch version is raised only when no number and no verdict changes.
- The rule documents moved from `scripts/rules/` to `references/`.

### Fixed

- **code-complexity-metrics:** locations stay relative to the working directory when it or the file is reached through a link, such as `/var` on macOS.
- **code-complexity-metrics:** on Windows, `--output` no longer writes the report in place of a missing input file reached through a junction or link when the working directory is spelled with 8.3 short names or reached through a `subst` drive. Inputs are now compared by the real spelling of their nearest existing directory, as the output is.

### Removed

- `rules_version` from the reports (JSON, Markdown, CSV and `--explain`) and from the report schema. The release version is the only version.

## [2.1.0] - 2026-12-04

### Added

- **code-complexity-metrics** skill. It measures Cognitive Complexity and Halstead Volume of Rust and JavaScript functions with a bundled tree-sitter analyzer that needs only Node 24. It reports in JSON, Markdown or CSV, explains each score line by line with `--explain`, names functions by their qualified path, and selects them with `--filter`, `--exclude`, `--sort` and `--top`.

## [2.0.2] - 2026-12-02

### Changed

- **procedural-skill-creator:** rewritten as one short `SKILL.md`. It is both the procedure and the model for the skills it produces. Only review and testing are delegated.

### Added

- Claude Code marketplace and install instructions.

### Removed

- **technical-writing-rules** skill.

## [1.1.0] and earlier

See the git history.
