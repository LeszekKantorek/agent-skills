---
name: complexity-refactoring
description: Simplify Rust or JavaScript functions and files that the situation catalogue flags, and confirm the result with measurements and behavior tests. Use when the user asks to reduce complexity, refactor a hotspot or flatten a function, or when a review lists Act or Inspect findings to fix. Not for TypeScript, other languages, runtime performance, new features, bug fixes or writing tests. For measurements alone use code-complexity-metrics. For a review without edits use complexity-review.
metadata:
  version: "2.2.0"
---

# Complexity Refactoring

## Goal

Improve the verdict of chosen code without changing its behavior. Prove it with measurements and tests.

## Measurement

Invoke the `code-complexity-metrics` skill. Continue by following its named modes.

This skill uses three modes of it: Measure scope, Explain function and Look up situation.

* Take every number and verdict from those modes.
* Use the same `paths` and `exclude` in every measurement of one task.
* The one exception is a created file, added in "Measure again".
* Percentiles depend on the scope, so measure the whole module or project, not one file.
* Never pass `names`. The balance needs every function and file of the scope.
* If that skill stops the run, stop and report why.

## Procedure

```text
Set the scope → Measure the baseline → Choose the targets → Choose the fix
    → Check the behavior tests → Change the code → Run the tests
          ├── Fail ──→ Restore → Change the code (smaller)
          └── Pass ──→ Measure again
                ├── Next fix ──────────→ Choose the fix
                └── All targets end ───→ Write the balance → Respond
```

### 1. Set the scope

| Request | `paths` and `exclude` |
| --- | --- |
| A review listed findings | The scope of that review |
| User named a directory | Its source files |
| User named functions or files, or nothing | Pass no `paths`. Measure scope then chooses the source directories. |

* Add a named file outside the chosen directories to `paths`.
* A named directory sets the scope only. Choose targets as when nothing is named.
* If Measure scope cannot choose the directories, ask the user.

### 2. Measure the baseline

Run Measure scope with `format` json. Keep the report. It is the baseline.

Record for the scope:

* Functions per verdict, from `functions[].triage`.
* The population count and the percentiles state of each language, from `population`.
* The sums of `cognitive_sum` and `halstead_sum` over `modules[]`.
* The largest Cognitive and the largest Halstead of one function.

### 3. Choose the targets

```text
Targets
    ├── User named functions or files ──→ Use them
    ├── A review listed findings ───────→ Use its findings
    └── Neither ────────────────────────→ Use the Act functions of the baseline
            └── None is Act ────────────→ Say the measurement warrants no change. Stop.
```

Find each target in the baseline:

* A function is a row of `functions[]`. Tell equal names apart by `location`.
* A file is a row of `modules[]`. Its functions are the rows located in that file.

Then check each target:

* Only Rust and JavaScript files qualify. Report any other target and leave it.
* A target with an analysis error has no verdict. Report it and leave it.
* A function target that is already `OK` needs no change. Report it and leave it.
* A file target is already `OK` when the file and its functions are `OK`. Report it and leave it.
* A file target that is not `OK` keeps its own situations.
* The `Act` and `Inspect` functions of a file target become targets too.
* A function the user named is a target even when it is `Inspect`.
* If no target remains, report each target and its reason. Stop.

Record for each target:

* Cognitive, Halstead Volume, situations and verdict.
* For a `hotspot` target: `triage.row_tokens`.
* For a file target: `functions`, `hard_functions` and `cognitive_sum` of its module.

### 4. Choose the fix

For each target:

1. Run Look up situation for each listed situation.
2. Run Explain function with the name of the function.
3. For a file, use the names of its hard functions. The `overloaded-module` entry defines them.
4. Note the rows that hold the most points.
5. Decide per situation, starting with the one that holds the most points.

```text
Target
    ├── A situation matches "Leave it alone when" ─→ Skip that situation. Report the reason.
    ├── The catalogue entry has no fix to apply ───→ Ask the user. Skip that situation.
    ├── The fix edits callers ─────────────────────→ Ask the user. Skip that situation.
    └── Otherwise ─────────────────────────────────→ Take the typical fix from the catalogue entry
```

* The target ends when no situation is left.
* Report each situation you asked about.
* After the user approves in a later request, take the typical fix for that target.
* Never lower a number by deleting a check, or by moving code outside the scope.
* Keep new code and new files inside the measured `paths`.
* When you move a function to a new file, re-export it from the old path.

State the metric you lower before you edit:

| Situation | Metric to lower | May rise |
| --- | --- | --- |
| `deep-nesting` | Cognitive of the function | Function count |
| `do-everything` | Largest Cognitive and largest Halstead | Function count |
| `hotspot` | Cognitive of the function. Use the tokens of one row when `--explain` shows one dense row. | Function count |
| `nested-functions` | Cognitive sum of the function and its inner functions | Function count |
| `repetition` | Halstead and Cognitive of the function | Function count |
| `overloaded-module` | Hard functions and Cognitive sum of the file | File count |
| `shallow-module` | Function count and Halstead sum. The fix edits callers, so the user must approve it. | Nothing expected |
| `flat-sequence` | None. The fix is a data table the user must approve. | Halstead sum |

Read the expected effect in the catalogue entry's "Typical fix".

### 5. Check the behavior tests

Run this step once, before the first change.

1. Find the tests that call each target, directly or through its callers.
2. Run every test command of the project that includes those tests.
3. Record each command and its result.

| Result | Action |
| --- | --- |
| Tests cover the target and pass | Continue with this target. |
| No test covers the target | Leave this target. Report it. Suggest tests. |
| Tests fail | Stop. Report the failures. Change no code. |
| The tests cannot run | Stop. Report the error. Change no code. |

If no target remains, stop. Report each target and its reason.

### 6. Change the code

Before each change, copy every file it will edit to a temporary directory outside `paths`.

The copies hold the last accepted state. Restore only from them.

* Change one situation of one target at a time.
* Count every change of a target, kept or not. Allow three per target.
* A change counts toward the target it was made for.
* A change for a function of a file target counts toward that function.
* Keep the name and signature of each function the callers use.
* Keep every other behavior as it is.
* Do not delete or rename an existing file.
* Do not edit the tests.
* Do not fix other defects in the same change. Report them.
* Do not commit or push unless the user asks.

To restore:

1. Delete every file this change created.
2. Remove from `paths` any path you added for those files.
3. Copy the saved files back over the changed files.
4. Run the test commands again.
5. If they fail, stop. Report the restored files and the failures.

Never revert the whole repository. It can discard the user's other work.

### 7. Run the tests

Run the same commands as in "Check the behavior tests".

```text
Tests
    ├── Pass ──→ The change is accepted. Measure again.
    └── Fail ──→ Restore.
            ├── Fewer than three changes of the target ─→ Try a smaller change
            └── Three changes of the target ────────────→ Leave the target. Report it.
```

A failing test means the behavior changed. Never adjust a test to pass.

### 8. Measure again

Run Measure scope with the same `paths` and `exclude`, and `format` json.

* Add a file you created to `paths` only when no glob already matches it.
* Percentiles then shift, because the population changed. Say so in the balance.
* Find the target again by file and name. Its line can move.

| Observation | Action |
| --- | --- |
| The target row is missing | Restore. The target ends as not improved. |
| The target verdict improved | Keep the change. The target ends. |
| Same verdict, a stated metric fell, fewer than three changes used | Keep the change. Go back to "Choose the fix". |
| Same verdict, a stated metric fell, three changes used | Keep the change. The target ends as not improved. |
| Same verdict, no stated metric fell | Restore. Below three changes, go back to "Choose the fix". At three, the target ends as not improved. |
| The target verdict is worse | Restore. The target ends as not improved. |
| A new function or file is `Act` or `Inspect` | The work moved. Run Explain function on it once. Report it. |

* The order of verdicts is `Act`, then `Inspect`, then `OK`. Improved means moved toward `OK`.
* A file target improved when its file verdict improved.
* It also improved when each targeted function improved and no function got worse.
* Lower numbers with the same verdict are not an improvement. Report them as such.

### 9. Write the balance

Skip this step when no change is kept.

Run Measure scope once more, with the same `paths` and `exclude`, and `format` json. This is the final measurement. Compare it with the baseline.

| Measure | Before | After |
| --- | ---: | ---: |
| Functions | | |
| `Act`, `Inspect`, `OK` functions | | |
| File verdict, for a file target | | |
| Cognitive sum | | |
| Halstead sum | | |
| Largest Cognitive | | |
| Largest Halstead | | |

State three things:

* **Fell:** every measure that went down, with both values.
* **Rose:** every measure that went up. More functions and a higher sum count.
* **Moved:** whether the work only moved.

The work only moved when a new function is `Act` or `Inspect`. It also moved when a sum rose while the target verdict stayed the same.

If a sum did not fall, say the difficulty was divided, not removed.

See the [Gilded Rose example](references/gilded-rose-example.md) for a finished balance.

## Done

A target is done when two things hold:

* Its verdict in the final measurement is better than in the baseline.
* The tests passed before the first change and after the last one.

Report any other target as not done, with the reason.

## Respond to the user

```markdown
**Scope:** <paths, exclude, Population line, or none when you stopped before measuring>
**Tests:** <commands, none found, or not run>. Before: <result>. After: <result, or not run>.
**Targets:**
- `<name>` (`<location>`): <situation>, <verdict before> to <verdict after>, <done or not improved>. Lowered: <metric before> to <after>. Change: <what you did>.
**Balance:** fell: <...>. Rose: <...>. Moved: <yes or no, with the function>.
**Not changed:** <target and reason: no tests, error, already OK, leave it alone, asked the user, tests failed, verdict worse>
**Next step:** <add tests for the target, approve an asked fix, an Inspect function to read, or none>
```

* List a target under Targets when a change of it is kept. List every other target under Not changed.
* Take verdicts and numbers for Targets from the final measurement.
* When no change is kept, fill only Scope, Tests, Not changed and Next step.
* Quote numbers from the measurements. Never estimate them.
