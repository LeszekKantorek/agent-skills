# agent-skills

Version: 2.2.0

Skills for AI agents to create concise, reusable procedures with clear decisions and verifiable results, and to measure the complexity of Rust and JavaScript functions.

## Skills

- [procedural-skill-creator](skills/procedural-skill-creator/SKILL.md) — Create or revise executable agent skills with only the guidance needed for correct execution.
- [code-complexity-metrics](skills/code-complexity-metrics/SKILL.md) — Measure and explain Cognitive Complexity and Halstead Volume of Rust and JavaScript functions with a bundled offline analyzer. Requires Node 24.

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
