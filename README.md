# agent-skills

Version: 2.2.0

Skills for AI agents to create concise, reusable procedures with clear decisions and verifiable results, and to measure, review and reduce the complexity of Rust and JavaScript functions.

## Skills

- [procedural-skill-creator](skills/procedural-skill-creator/SKILL.md) — Create or revise executable agent skills with only the guidance needed for correct execution.
- [code-complexity-metrics](skills/code-complexity-metrics/SKILL.md) — Measure and explain Cognitive Complexity and Halstead Volume of Rust and JavaScript functions with a bundled offline analyzer, and triage each function and file into Act, Inspect or OK. Requires Node 24.
- [complexity-review](skills/complexity-review/SKILL.md) — Review a Rust or JavaScript module or change for complexity, with an Act, Inspect or OK verdict based on measurements. Uses code-complexity-metrics.
- [complexity-refactoring](skills/complexity-refactoring/SKILL.md) — Simplify Rust or JavaScript functions and files flagged by the triage, and confirm the result with measurements and tests. Uses code-complexity-metrics.

## Install in Claude Code

```text
/plugin install agent-skills --marketplace LeszekKantorek/agent-skills
```

On older Claude Code versions:

```text
/plugin marketplace add LeszekKantorek/agent-skills
/plugin install agent-skills@leszekkantorek-agent-skills
```

## Install in Codex

```sh
codex plugin marketplace add LeszekKantorek/agent-skills --ref main
codex plugin add agent-skills@agent-skills
```

## Install with the skills CLI

```sh
npx skills add LeszekKantorek/agent-skills
```
