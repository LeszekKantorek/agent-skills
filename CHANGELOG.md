# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.0.2] - 2026-12-02

First release of the 2.0 line. Versions 2.0.0 and 2.0.1 were never released.

### Changed

- **procedural-skill-creator:** one `SKILL.md` instead of separate `steps/` and `references/` files. The file is both the procedure and the model for the skills it produces.
- **procedural-skill-creator:** steps 1–3 run directly; only verification (one reviewer) and testing (fresh-context runners, when warranted) are delegated.
- **procedural-skill-creator:** writing rules: one action per sentence, under 15 words when in doubt, no filler words, and each Markdown form chosen by the content.

### Added

- **procedural-skill-creator:** guiding questions as the form for open investigation.
- **procedural-skill-creator:** re-review after every change, isolated test runners, and collection conventions, including versions.
- **procedural-skill-creator:** six lessons from revising the context skills: one agent edits each shared file; define every value the agent can choose; hand off to other skills by name with their inputs and modes; checking delegates do not get expected results; shell commands give their intended output; tests avoid irreversible effects.
- Claude Code marketplace file (`.claude-plugin/marketplace.json`) and install instructions in the README.
- Version and release date in the Codex marketplace file.

### Removed

- **procedural-skill-creator:** `steps/` and `references/` directories, and mandatory delegation of every step through working files.

## [1.1.0] and earlier

See the git history.
