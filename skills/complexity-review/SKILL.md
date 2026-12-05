---
name: complexity-review
description: Review a Rust or JavaScript module or a code change for complexity, with a verdict based on measurements. Use when the user asks to review the complexity of a module, a diff, a branch or a pull request, or whether a change made code harder to read. Not for TypeScript or other languages, runtime performance, style or correctness review, or making the change. For plain measurements use code-complexity-metrics. For refactoring use complexity-refactoring.
metadata:
  version: "2.2.0"
---

# Complexity Review

## Goal

Say, with measured evidence, whether a module or a change needs action on complexity.

## Measure only through the base skill

Invoke the `code-complexity-metrics` skill. Continue by following its named modes.

| Mode | Use it to |
| --- | --- |
| Measure scope | Get metrics, situations and verdicts for a scope |
| Explain function | See where one function's score comes from |
| Look up situation | Read the meaning and usual fix of a situation |

* Never compute a metric, a percentile or a verdict yourself.
* Every mode applies its own output checks. Follow them and record what was not measured.
* Percentiles depend on the population. Measure the whole review scope, then narrow with `names`.
* Use the same `--path` values in every run that gives a verdict.
* Use the same exclude in every run of every mode.
* A run with `verdicts` set to `no` gives no verdict. Use it only to find names and line ranges.

## Choose the review

```text
Request
    ├── A module, directory, file or project ──────────────→ Module review
    ├── A diff, commit range, branch, pull request or
    │   uncommitted changes ──────────────────────────────→ Change review
    └── Unclear ───────────────────────────────────────────→ Ask the user
```

## Review scope

| User named | Review scope | `names` |
| --- | --- | --- |
| A directory, crate or package | Its source files | none |
| One file or some functions | The source directories of the project | See below |
| Nothing | Chosen by Measure scope | none |

* In a change review, `names` are the changed functions.
* For a file, copy the names from Measure scope with `verdicts` set to `no`.
* For named functions, copy the qualified names from a report. A short name can match other files.
* A named file outside the source directories gives `Functions: 0 of N`. Add its path to the review scope.
* The exclude is the user's, or the one Measure scope chose. Use it in every run.
* A scope that holds one file gives few functions. Say when percentiles are off.

## Module review

1. Run Measure scope on the review scope with `format` `markdown`. Pass `names` when the user named a file or functions.
2. For a named file, keep only the rows of that file. For named functions, keep the rows at their locations.
3. If every kept function and file is `OK`, go to the result.
4. List the candidates: every `Act` and `Inspect` function, and every file other than `OK`.
5. Judge the candidates.
6. Write the result.

## Change review

Inputs: the base revision, the head, and the review scope.

### 1. Fix the revisions

| User named | Base | Head |
| --- | --- | --- |
| Uncommitted changes | `HEAD` | The working tree |
| The current branch | `git merge-base HEAD <target>` | The working tree |
| Another branch or a pull request | `git merge-base <head> <target>` | `<head>` in a worktree |
| One commit | `<commit>^` | `<commit>` in a worktree |
| Two revisions, or `a..b` | The first | The second, in a worktree |

* The target is the default branch. Ask the user when it is unclear.
* Use the remote target branch when there is one, such as `origin/main`.
* For a pull request, use its target branch. On GitHub, fetch its head:

```sh
git fetch origin pull/<number>/head
```

* The fetched head is `FETCH_HEAD`. On other hosts, ask the user for the head.
* Resolve each revision to a commit id:

```sh
git rev-parse <revision>
```

* Use the commit ids in every later command. Inside a worktree, `HEAD` is another commit.
* State the revisions you chose, with their commit ids.
* The directory you start in is the original project directory.
* Make a worktree for the head unless the head is the working tree:

```sh
git worktree add --detach <dir> <commit id>
```

* Put each worktree outside the project.
* Run `git worktree add` and `git worktree remove` from the original project directory.
* The head worktree becomes the project directory.
* If the project is a subdirectory of the repository, use that subdirectory of the worktree.
* Run every other command below from the project directory.
* If git is missing or a command above fails, ask the user for a diff.
* Also ask for a copy of the base revision.
* Take the changed files, their status and the hunk headers from that diff. Skip the git commands of section 2.
* If no base copy exists, the base is not measured. Review the head alone and say so.
* If no head copy exists, report that and stop.

### 2. Find the changed functions

1. List the changed files:

```sh
git diff --relative --name-status -M <base id>
git ls-files --others --exclude-standard
```

2. Read the status of each file:

| Status | Meaning | Base path |
| --- | --- | --- |
| `A`, or listed by `ls-files` | New file | none |
| `M` | Changed file | The same path |
| `R<n>` | Renamed file | The old path |
| `D` | Deleted file | none, and no head |

* An unstaged rename shows as `D` and an untracked file. Say it may be a rename.

3. Keep the `.rs`, `.js` and `.mjs` files inside the review scope. Leave out `D` files.
4. Record the other changed files and the `D` files as not measured, with the reason.
5. If no file is left, go to the result.
6. Read the changed lines of each kept file:

```sh
git diff --relative --unified=0 -M <base id> -- <base path> <path>
```

* Read each header `@@ -a,b +c,d @@`. An omitted `d` means 1.
* Head lines `c` to `c+d-1` changed.
* When `d` is 0, lines were deleted. Use lines `c` and `c+1`.
* For a new or untracked file, skip this command. Every line changed.

7. For each kept file, run Measure scope. Use the file as `paths`, `verdicts` `no` and `format` `json`.
8. Pick the functions whose `location` line through `end_line` meets a changed line. The line is the number after the path in `location`.
9. A changed line outside every function adds no function.
10. A changed line in an excluded test module gives no function. List a file without functions in Not measured.
11. If no function is picked, go to the result. Say that no changed line lies in a function. Write `Population: not measured`.

### 3. Measure the head and the base

1. Run Measure scope on the review scope in the head. Use the picked names as `names` and `format` `json`.
2. The filter check applies here. Each name must match a function.
3. Keep only the rows in the changed files, at the picked locations. A name can match other functions.
4. Do not compare `functions_presented` with the number of names.
5. Take the base `names` from the picked names, with three changes:
   * Leave out the names in new files.
   * Leave out names that start with `(anonymous@`. Their line and column move between revisions.
   * For a renamed Rust file, drop the file-path segments, such as `http::connection::`. Keep inline `mod` segments.
6. If no name is left, skip steps 7 to 10. The base is then not measured.
7. Make a worktree for the base commit, also when the base is `HEAD`. With a copy of the base, use the copy.
8. Run Measure scope in the base worktree or copy, as the project directory. Repeat the review scope, exclude and `format`.
   * A name without a row is a new function. `Functions: 0 of N` is then expected.
   * The filter check of Measure scope does not apply to the base run.
   * `Files: 0` means the scope did not exist in the base. Do not ask the user. The base is not measured.
9. Remove the base worktree, also when the run failed. Never remove a copy the user gave.

```sh
git worktree remove <dir>
```

10. If the base worktree could not be made or the base run failed, say so. The base is not measured. Review the head alone.
11. Pair each head row with the base row of the same file and name. For a renamed file, use its base path and the name from step 5.
12. Read the file rows of the changed files in `modules`. A file without a picked function has no row.

### 4. Classify the changes

Classify each picked function and each file row. Take the first case that fits.

| Case | Class |
| --- | --- |
| The head has no verdict | not judged, listed as not measured |
| The file is new: status `A`, or untracked | new |
| The base is not measured | not compared |
| A function without a base row, and its name was in the base run | new |
| Any other row without a base row | not compared |
| The base row has no verdict | not compared |
| The same numbers as the base row | unchanged |
| The head verdict is stronger | worse |
| The head verdict is weaker | better |
| Same verdict, a situation added | worse |
| Same verdict, no situation added, a number higher | grown |
| Same verdict, no situation added, no number higher | unchanged |

* The numbers of a function are Cognitive and Halstead. For a file, functions and Cognitive sum.
* The same numbers with another verdict or situation mean the population moved. Say so.
* The order of verdicts is `OK`, `Inspect`, `Act`.
* Name a situation added in a better function.
* A change of `percentiles: off` between revisions also moves verdicts. Say so.

Candidates are `Act` and `Inspect` rows of class new, worse, grown or not compared.

An `Act` or `Inspect` row of class unchanged or better is left alone. The reason is "present before the change".

Judge the candidates. Then write the result.

## Judge the candidates

1. Run Explain function for the candidates. Use its choice of functions.
2. Read the code of each explained function. For a file, read its function list.
3. In a change review, read the diff of each function. Say whether the change caused the score.
4. Run Look up situation once for each situation on the candidates you read.
5. Compare the code with "Leave it alone when" of each situation.
6. Decide each candidate:

| Reading shows | Decision |
| --- | --- |
| The situation is present, and no "Leave it alone when" case applies | Finding |
| A "Leave it alone when" case applies | Left alone, with the reason |
| The code was not read | Not read |

An `Inspect` is a finding only after reading.

## Result

```markdown
**Review:** <module, or change with base and head>
**Scope:** <paths and exclude>
**Population:** <functions per language, percentiles on or off; for a change, head and base>
**Result:** <number of findings, or: the measurement warrants no change>
**Findings:**
- `<name>` (`<location>`): Cognitive <n>, Halstead <n>, <situation>, <verdict>. Change: <class>. Consequence: <cost>. Evidence: <rows from Explain function>.
- `<path>` (file): <functions> functions, Cognitive sum <n>, <situation>, <verdict>. Change: <class>. Consequence: <cost>. Evidence: <function list>.
**Changed functions:** `<name>` (`<path>`): <class>, Cognitive <base> to <head>, Halstead <base> to <head>, <verdict base> to <verdict head>
**Changed files:** `<path>`: <class>, <functions base> to <head> functions, Cognitive sum <base> to <head>, <verdict base> to <verdict head>
**Left alone:** <name or path, situation, reason>
**Not read:** <candidates without reading>
**Not measured:** <errors, incomplete discovery, excluded paths, other changed files>
```

* Leave out `Change`, `Changed functions` and `Changed files` in a module review.
* List every picked function in `Changed functions` and every file row in `Changed files`.
* When an `OK` row has class grown, add to Result: "Numbers rose in `<names>`, verdict unchanged."
* Write no base numbers for a row without a base row.
* When the base was not measured, say why on the `Population` line.
* Consequence is what the reader or the next edit pays. Take it from the "Meaning" of the situation.
* List `Act` findings first, then `Inspect`.
* With no findings, write "The measurement warrants no change." Keep the other lines.
* Never add a verdict the tool did not give.
* Do not refactor. Offer the `complexity-refactoring` skill for the findings.
* In a change review, remove the head worktree after writing the result.
* Remove it also when the review ended early or a step failed.
* Run `git worktree remove <dir>` from the original project directory. Remove only worktrees you made.
