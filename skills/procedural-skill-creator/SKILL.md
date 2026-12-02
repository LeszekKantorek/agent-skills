---
name: procedural-skill-creator
description: Create or revise agent skills as short executable procedures with clear decisions and verifiable results. Use when the user asks to write, restructure, shorten, or review a skill (SKILL.md). Not for one-off prompts, general documentation, or code changes unrelated to a skill.
metadata:
  version: "2.0.1"
---

# Create executable skills

## Goal

Produce the smallest skill that leads an agent from its inputs to the intended result.

## How to write

This file is the model for the skills you write.

- **Length:** One action per sentence. Delete any word whose removal does not change what the agent does. Add a reason only when it changes behavior. When in doubt, keep a sentence under 15 words.
- **Form:** Let the content choose the form. Order → numbered list. Comparison → table. Branching → decision tree. Exact syntax → code block. Open investigation → guiding questions with examples. See how this file does it. Do not add a form only for variety.
- **Transfer:** Copy the forms, not the topics. Do not put authoring advice into the skill you produce.

**Avoid:** Make sure to carefully consider whether the relevant sources contain the information you may need.

**Prefer:** Read the project instructions. Note what is missing.

## Procedure

```text
Define → Design → Write → Verify → Test (when warranted) → Report
```

Perform steps 1–3 yourself. Delegate step 4, and step 5 when warranted, to separate agents with fresh context.

### 1. Define the capability

Read the request. Inspect the sources that apply:

- **Project:** instructions, documentation, related skills.
- **Prior work:** examples, previous versions, records of real execution.
- **Dependencies:** scripts, tools, platform contracts.

If no sources exist, work from the request and report that.

State in one sentence what is different after successful execution.

Establish:

- the requests that should select the skill;
- near-misses that need another skill or none, and what distinguishes them;
- required inputs, constraints, and what is missing.

Weigh each source by what it is:

| Source | Treat as |
| --- | --- |
| Requirement | Binding |
| Existing behavior | Preserve unless the request changes it |
| User correction | Overrides earlier statements |
| Example | Illustration; its details are not requirements |
| Proposal | Undecided |

Resolve conflicts by authority, scope, and evidence. For a scoped revision, keep behavior outside the requested change.

```text
Missing information
    ├── Changes the result materially ──→ Ask the user
    ├── Has a safe default ─────────────→ Use it and report the assumption
    └── Not needed for this skill ──────→ Ignore it
```

### 2. Design the procedure

Work backward from the outcome. Define each action by the result it establishes, not by the activity.

**Avoid:** Review the data carefully.

**Prefer:** Compare record counts and column names with the source.

For each action, settle:

1. The inputs and preceding results it needs.
2. Its possible results, including partial or missing ones.
3. The next action for each result.
4. How completion is recognized.

Arrange actions by dependency:

- **Sequential:** produce prerequisites before dependent work.
- **Parallel:** run independent actions together. Join their results before the next decision. Only one agent edits each shared file.
- **Conditional:** branch on established conditions. Give every branch an end.

Example of parallel work joined into a decision:

```text
Reported discrepancy
    ├── Read expected behavior ──┐
    └── Inspect observations ────┤
                                 ↓
                          Compare findings
                                 ├── Cause supported ──→ Correct → Recheck
                                 └── Cause uncertain ──→ Report the gap
```

Remove actions whose results nothing uses. Place decisions before expensive or irreversible work.

Choose the execution approach:

**Direct.** One agent runs the whole procedure. Default when the steps share context.

**Delegated.** A lead agent hands steps to separate agents. Use it only when a step needs independent judgment, isolated context, or parallel work. The gain must outweigh the coordination cost.

### 3. Write the skill

Write `SKILL.md` in English. Start with frontmatter:

```yaml
---
name: record-inspector
description: Inspect tabular records for missing values and inconsistent field types. Use for CSV or JSON exports. Not for free-form log messages.
---
```

The description names the capability, the requests that select it, and the consequential exclusions. Match `name` to the folder name. Use lowercase letters and hyphens.

In a skill collection, follow its conventions: section names, step format, version scheme. If the collection versions its skills, update every version field for a revision.

Write the body with the forms from [How to write](#how-to-write). Add guidance only where the executing agent would otherwise fail:

- **Knowledge:** domain facts the agent lacks.
- **Decisions:** criteria where interpretations diverge. List and define every value the agent can choose.
- **Exceptions:** conditions that change the action.
- **Examples:** when one example separates interpretations better than a rule.
- **Scripts:** deterministic or repeated operations.

Keep the package as small as the work allows:

```text
skill-name/
├── SKILL.md      # always
├── references/   # knowledge needed only in some cases
├── scripts/      # deterministic operations
└── assets/       # templates and files used in the output
```

Link each resource from the instruction that needs it. State when to read it.

Hand off to another skill by name: "Invoke the `x` skill. Continue by following that skill." Use only inputs and modes its SKILL.md defines.

For a delegated skill, keep each delegated step in `SKILL.md` under its own heading. Move a step to its own file only if it outgrows the rest of `SKILL.md`. Tell the lead agent what each delegate receives and returns. Give a checking delegate the task and inputs, not the expected results.

### 4. Verify — delegate

Give one reviewer agent:

- the [How to write](#how-to-write) section and this section;
- the step 1 results: outcome, selecting requests, near-misses, inputs, constraints;
- the skill, and for a revision, the previous version.

Do not pass your reasoning.

The reviewer examines these signals:

| Signal | Question | Correction |
| --- | --- | --- |
| Activity without result | What does it establish? Who needs it? | Define the result or remove the action |
| Assumed success | What if the input is partial or missing? | Handle the alternative |
| Ambiguous decision | Do two readings lead to different behavior? | Add a criterion or an example |
| Conflicting parallel work | Do branches share mutable state? | Order or separate them |
| Repetition | Does each copy govern something different? | Merge the copies |
| Generic advice | Does it change the result? | Make it concrete or remove it |
| Filler words | "consider", "ensure that", "as appropriate", "relevant", "carefully"? | Delete them or name the action |
| Long sentence | Does it hold more than one action, or exceed 15 words without need? | Split it or cut words |
| Overcompression | Was a condition or exception lost? | Restore it |
| Borrowed requirement | Does it come only from an example? | Remove it |
| Authoring advice in the result | Does it help execution? | Remove it |
| Decorative form | Does the content need this form? | Use the fitting form |

The reviewer confirms:

- [ ] The description separates intended requests from near-misses.
- [ ] Every action has its inputs; every result leads to a next action or an end.
- [ ] Step 1 requirements and constraints are covered.
- [ ] Step 2 decisions and exceptions are covered.
- [ ] Links, metadata, and scripts work; each shell command, run or dry-run, gives its intended output.
- [ ] Commands are short; no form is decorative.

The reviewer returns each finding with the affected section and a proposed correction. Apply the supported corrections. Send the changed sections back to the reviewer. Stop when no supported findings remain. Report rejected findings with reasons.

After any later change to the skill, however small, repeat this review.

If separate agents are unavailable, review the skill yourself against this section. Report that the review was not independent.

### 5. Test — delegate when warranted

Test when the skill has branches, delegation, or scripts, or when it changes established behavior. Otherwise skip the test and report it as untested.

Write the cases and their expected results before running them:

- **Typical task:** reaches the intended result.
- **Missing information:** asks or reports the gap instead of guessing.
- **Near-miss:** the skill does not apply.

Run each case in a separate agent. Start each runner in a directory without drafts or other versions of the skill. Run a case with irreversible effects on a copy or as a dry run, or mark it unverified.

| Role | Receives | Returns |
| --- | --- | --- |
| You, before the run | Capability and cases | Expected result per case |
| Runner, one per case | Skill path, test request, and its input files only | Result and a short execution record |
| You, after the run | Expected and observed results | Pass, fail, or unverified per case |

```text
Test cases
    ├── Runner: typical task ─────────┐
    ├── Runner: missing information ──┤
    └── Runner: near-miss ────────────┤
                                      ↓
                         Compare with expectations
```

Do not add instructions that compensate for gaps in the skill.

> A runner given the skill path tests execution, not selection. Mark selection as unverified unless the skill is installed and the runner chooses it unprompted.

For a revision, run the previous version on the same cases. A case that passed before must still pass. Report any regression.

On failure, find the instruction that caused it. Fix the class of problem, not only the case. Rerun the affected cases. If a case still fails after the correction, report it as an open issue.

If separate agents are unavailable, report the skill as untested. Do not substitute reading for running.

## Report

Return a short summary:

```markdown
**Skill:** <name> — <one-sentence outcome>
**Changes:** <new skill, or kept / changed / removed parts>
**Structure:** <directory tree>
**Key decisions:** <decision — reason>
**Verification:** <findings and corrections>
**Tests:** <case — result>; untested: <what and why>
**Open issues:** <items>
```
