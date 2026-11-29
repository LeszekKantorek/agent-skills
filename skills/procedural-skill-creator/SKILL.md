---
name: procedural-skill-creator
description: Create or revise agent skills as executable procedures with clear decisions, connected actions, and verifiable results.
metadata:
  version: "2.0.0"
---

# Create executable skills

## Goal

Create the smallest skill that reliably guides an agent from available information to the intended result.

## Orchestration

As the lead agent, coordinate the steps below. Delegate each step to a separate subagent with its instructions, relevant user requirements, and the results it needs from preceding steps.

| Step | Relevant context | Responsibility and expected result |
| --- | --- | --- |
| [1. Establish the capability](steps/1-establish-capability.md) | User request, relevant sources, and existing skill when applicable. | Establish the outcome, selection boundaries, requirements, constraints, and unresolved choices. |
| [2. Design the procedure](steps/2-design-procedure.md) | Established capability and relevant source findings. | Establish the actions, decisions, dependencies, responsibilities, execution approach, and its rationale. |
| [3. Create or update the skill](steps/3-create-skill.md) | Established capability, designed procedure, and relevant source material. | Produce the skill and its necessary resources. Identify the resulting structure, additions, adaptations, and consequential omissions. |
| [4. Verify the skill](steps/4-verify-skill.md) | Established capability, procedure design, and created or updated skill. | Independently review the instructions, dependencies, and resources. Identify defects, affected steps, proposed corrections, and unresolved problems. |
| [5. Test the skill](steps/5-test-skill.md) | Established capability, skill under test, verification findings, and baseline when applicable. | Execute representative tasks and establish observed selection, execution, and results, including failures and test limitations. |

Review each result before starting dependent work. Carry established decisions, their rationale, and unresolved conditions into the steps that need them. For scoped revisions, retain established behavior and execute the affected steps, including verification and testing.

Resolve blockers with the user when necessary. Return to the affected steps when verification or testing identifies problems and repeat the affected checks and tests.

If subagents are unavailable, report the limitation rather than claim independent execution.

## Final report

Provide a concise summary for the person reviewing the completed skill. Base it on the actual package, design decisions, verification findings, and test results.

- **Scope:** explain what was created, carried over from sources, changed, or omitted. Give the reasons for consequential changes and omissions.
- **Package structure:** identify the completed `SKILL.md` as the entry point for review. If the package contains additional files, show a short directory tree describing their roles.
- **Execution approach:** explain whether the created skill uses direct execution or orchestration and why. For orchestration, identify the stages, who executes them, and what information and results pass between them.
- **Verification and testing:** summarize completed checks, observed test results, unresolved problems, and limitations. Distinguish static review from actual execution and disclose deviations from the intended process.
