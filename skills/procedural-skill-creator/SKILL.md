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

As the lead agent, take responsibility for the execution of the procedure and the quality of its final result. Delegate each step to a separate subagent.

Before starting a step, examine its instructions, intended result, and dependencies. Consider what information the subagent needs and prepare a prompt that connects its responsibility with the relevant context of the task.

Exchange information between delegated steps through working files rather than conversation context.

Keep temporary working files outside the skill package.

When delegating a step, identify the relevant working files and ensure its findings are available to subsequent agents.

Coordinate the following steps:

| Step | Relevant context | Responsibility and expected result |
| --- | --- | --- |
| [1. Establish the capability](steps/1-establish-capability.md) | User request, relevant sources, and existing skill when applicable. | Establish the outcome, selection boundaries, requirements, constraints, and unresolved choices. |
| [2. Design the procedure](steps/2-design-procedure.md) | Established capability and relevant source findings. | Establish the actions, decisions, dependencies, responsibilities, execution approach, and its rationale. |
| [3. Create or update the skill](steps/3-create-skill.md) | Established capability, designed procedure, and relevant source material. | Produce the skill and its necessary resources. Identify the resulting structure, additions, adaptations, and consequential omissions. |
| [4. Verify the skill](steps/4-verify-skill.md) | Established capability, procedure design, and created or updated skill. | Independently review the instructions, dependencies, and resources. Identify defects, affected steps, proposed corrections, and unresolved problems. |
| [5. Test the skill](steps/5-test-skill.md) | Established capability, skill under test, verification findings, and baseline when applicable. | Execute representative tasks and establish observed selection, execution, and results, including failures and test limitations. |

Supervise the delegated work and evaluate each result. Consider whether it satisfies the purpose of the step and provides the information needed by subsequent agents.

Carry forward relevant findings, decisions, their rationale, and unresolved conditions.

If a result is insufficient, resolve the problem with the responsible subagent before continuing dependent work.

For scoped revisions, preserve established behavior and execute the affected steps, including verification and testing.

Resolve blockers with the user when necessary. Return to the affected steps when verification or testing identifies problems and repeat the affected checks and tests.

If subagents are unavailable, report the limitation rather than claim independent execution.

## Final report

Provide a concise summary that helps the user understand, review, and use the completed skill.

Consider information relevant to:

- What was created, preserved, changed, or omitted.
- The package structure and purpose of its files.
- The execution approach, including stages, responsibilities, and dependencies.
- Significant design decisions and their rationale.

Use directory trees or workflow diagrams when helpful.

Summarize verification findings, test results, unresolved problems, and limitations.
