---
name: code-complexity-metrics
description: Measure Cognitive Complexity and Halstead Volume of Rust and JavaScript functions and files with a bundled offline analyzer, triage each into Act, Inspect or OK, and explain the situations behind a verdict. Use when the user asks for code complexity, complexity hotspots, why a function scores high, or what a situation means, or when another skill needs complexity measurements. Not for TypeScript, other languages, or runtime performance. For a change review use complexity-review; for refactoring use complexity-refactoring.
metadata:
  version: "2.2.0"
---

# Code Complexity Metrics

## Goal

Find the functions and files that are hard to read, and say why.

## Modes

Other skills call these modes by name.

| Mode | Use it to |
| --- | --- |
| [Measure scope](#measure-scope) | Get a verdict for every function and file of a scope |
| [Explain function](#explain-function) | Show where one function's score comes from |
| [Look up situation](#look-up-situation) | Read what a situation means and how to fix it |

When another skill called a mode, return the mode's result. Skip the user template.
Do the same when the user only asks what a situation means.

## Before you run

1. Run `node --version`.
2. If it fails or shows a major version below 24, stop. Report that Node 24 or newer is required.
3. Do not run `npm install`. The skill needs no install, build or network.
4. Run every command from the project directory.
5. Replace `<skill-dir>` with the absolute path of this skill's directory.

## Measure scope

Inputs:

* `paths`: one or more `--path` values, files or globs. Chosen below when the user names none.
* `exclude`: one `--exclude` pattern, or none. Join alternatives with `|`, such as `tests|bench`.
* `names`: qualified function names to present. Optional. `Modules` then lists only the files of those functions.
* `verdicts`: `yes` by default. `no` returns names and line ranges as JSON, one file per run.
* `format`: `markdown` for the user, `json` for another skill. Default `markdown`.

Result:

* A checked report with metrics, situations and a verdict for every function and file.
* The scope used, the population, and what was not measured.

### Choose the scope

```text
Scope
    ├── User named files or globs ─────────→ Use them as --path. Add --exclude for test modules in them.
    └── User named none ───────────────────→ Use the source directories, without tests and tools
            ├── Tests inside source files ─→ Add --exclude with each test module name
            ├── Test files beside the code → Give the production files as separate --path values
            ├── Tests in their own directory → Leave that directory out of --path
            └── No source directory found ─→ Ask the user. Do not measure.
```

* The three test cases can occur together.
* Supported files are `.rs`, `.js` and `.mjs`. Give a separate `--path` for `.mjs` files.
* Repeat `--path` for each source directory.
* Rust: the `src/` of the root package and of each workspace member.
* A workspace member is a source directory, whatever its name.
* JavaScript: `src/`, `lib/`, `app/` or `web/`. Never build output such as `dist/`.
* A `package.json` is not required.
* Leave out tools, scripts and CI directories.
* Examples, demos, vendored and generated code are not source directories.
* If no source directory exists, name the directories you found. Ask which hold the source.
* The tool does not recognize test code. You choose the paths.
* `--exclude` matches whole name segments. Name every test module, such as `tests|ordering_tests`.
* Find test modules by `#[cfg(test)]`.
* Quote globs. A directory alone is an error, so write `src/**/*.rs`.
* A `**` skips `node_modules`, `.git` and build output.
* One run can mix Rust and JavaScript. Each language has its own population.
* Percentiles depend on the scope. A verdict is valid only for the scope that produced it.
* Use the same `--path` values in every run that gives a verdict.
* Use the same `--exclude` in every run of every mode.
* To present some functions, keep the scope and add `--filter`. Join names with `|`.

### Measure

Measure the scope:

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<path>" --exclude "tests" --triage --sort triage --format markdown
```

In every command, replace `--exclude "tests"` with the scope's exclude. Drop it when there is none.

For another skill, use JSON:

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<path>" --exclude "tests" --triage --format json
```

Present chosen functions only. Write `--format json` when `format` is `json`:

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<path>" --exclude "tests" --triage --filter "<name>" --format markdown
```

For names and line ranges without verdicts, measure one file. Never read a verdict from this run:

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<file>" --exclude "tests" --format json
```

* The names-only run gives JSON whatever `format` says. Its names equal those of the scope run.
* `--sort triage` lists `Act`, then `Inspect`, then `OK`.
* `--top <n>` shows fewer rows. `Modules` then lists only files with a presented function. Use it only for display.
* Use `--sort cognitive` or `--sort halstead` when the user asks for the largest scores.
* `node "<skill-dir>/scripts/measure.mjs" --help` lists every option.

### Check the output

| Signal in Markdown, or JSON field | Meaning | Action |
| --- | --- | --- |
| Exit code 0 | The run is complete. | Continue. |
| Exit code 1 with a report | The result is partial. | Read the diagnostics. Name what is missing. |
| Exit code 1 without a report | The arguments are invalid, or an input is unreadable. | Read the message. Fix the command and run again once. Report if it fails again. |
| `Function discovery: incomplete`, `summary.function_discovery_complete` false, `population.complete` false | Some functions may be missing. | Say that the list may be incomplete. |
| `Analysis errors: yes`, `summary.has_errors` true, `diagnostics` | A function with an error has no metrics and no verdict. | List those functions. Do not judge them. |
| `Files: 0`, `summary.files` 0 | No file matched `--path`. | Fix the path. Run again once. Ask the user if it fails again. |
| `Population: none` with files above 0, `population.languages` empty | `--exclude` removed every function, or the files hold none. | Check `--exclude` and the files. |
| `Functions: 0 of N`, `summary.functions_presented` 0 | `--filter` matched nothing. | Copy the name from a report made without `--filter`. |
| A `--filter` alternative matches none of the presented names | The name is wrong, or `--exclude` removed it. | Copy the name from a report made without `--filter`. |
| A directory you meant to leave out appears in the Population segments, `population.languages[].segments` | The scope holds code you did not intend. | Fix `--path` or `--exclude`. Run again once. Ask the user if it fails again. |
| `percentiles: off`, `population.languages[].percentiles_on` false | The population is small, so only absolute thresholds decide. | Say so in the answer. |

* In JSON, a function has `name`, `location`, `end_line`, `metrics.cognitive_complexity`, `metrics.halstead_volume`, `triage.situations` and `triage.verdict`.
* In JSON, `modules[]` has `path`, `functions`, `cognitive_sum`, `halstead_sum`, `hard_functions`, `situations` and `verdict`.
* A function with an error has a null `triage.verdict`.
* One name can match several rows, such as `createTape` in two files. Tell them apart by `location`.

[Report format](references/report-format.md) defines every other field.

### Read the verdicts

| Verdict | Meaning |
| --- | --- |
| `Act` | A situation is present and worth changing. |
| `Inspect` | A situation is present and may be justified. Read the code first. |
| `OK` | Nothing needs to be done. |
| none (`—`) | The function has an error. Its metrics are unknown. |

* A file has its own verdict in the `Modules` table.
* A function can list a situation and still be `OK`.
* Never restate thresholds. Cite the [situation catalogue](references/situations.md).

## Explain function

Inputs:

* `name`: the qualified name, copied from the report. Optional. Without it, use the choice below.
* `scope`: the `paths` and `exclude` used in Measure scope.

Result:

* Markdown only. `--explain` ignores `--format`.
* The annotated source, with Cognitive points and Halstead changes per row.
* The situations and the verdict of the function.

### Choose the functions

* Explain every `Act` function.
* Then explain `Inspect` functions in table order until five are explained in total.
* Explain the functions the user names instead, when there are any.
* For a file verdict, list that file's functions. Then look up its situation.
* A file finding goes on its own template line. It does not count toward the five.

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<file>" --exclude "tests" --sort cognitive --format markdown
```

This run shows Cognitive and Halstead only. Read verdicts from the scope run.

### Explain

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<path>" --exclude "tests" --filter "<name>" --explain --triage
```

* Join several names with `|`.
* An anonymous function is named `(anonymous@line:column)`.
* Nested functions and closures count toward the outer function.
* If several functions match, tell them apart by location.

For the score alone, one file is enough. This run shows no verdict:

```sh
node "<skill-dir>/scripts/measure.mjs" --path "<file>" --exclude "tests" --filter "<name>" --explain
```

### Read the explanation

* Rows with high Cognitive points show where the score comes from.
* The Halstead columns show where the size comes from.
* Compare the rows with the `In --explain` paragraph of each listed situation.
* Read the function's code before you name a cause.

## Look up situation

Inputs:

* `situation`: an identifier from the `Situations` column or the JSON situations field.

Result:

* The meaning, signature, verdict and usual fix of the situation.
* The cases to leave alone, and an example.

1. Open the [situation catalogue](references/situations.md).
2. Read the section whose heading is the identifier.
3. Read `## Thresholds` only when the user asks for the numbers behind a verdict.
4. Compare the function or file with "Leave it alone when" before you recommend a change.

| Identifier | Applies to |
| --- | --- |
| `deep-nesting` | function |
| `flat-sequence` | function |
| `do-everything` | function |
| `hotspot` | function |
| `nested-functions` | function |
| `repetition` | function |
| `overloaded-module` | file |
| `shallow-module` | file |

A situation is a recognizer, not a proof. The reading of the code decides.

## Scoring rules

* **Cognitive Complexity** measures how control flow and nesting affect reading.
* **Halstead Volume** measures the number and variety of operators and operands.

| Construct | Cognitive points |
| --- | --- |
| `if`, loop, `match` or `switch`, `catch`, `?:` | +1 plus the nesting depth |
| `else if`, `else` | +1, with no depth |
| `&&` and `\|\|` sequence | +1 for the first operator, +1 per change of operator |
| Labeled `break` or `continue` | +1 |
| Nested function or closure | 0 itself. Depth rises by 1 inside. Its points go to the outer function. |
| Call, `return`, recursion, `?` in Rust | 0 |

Halstead Volume is the operator and operand occurrences times log2 of the distinct ones.

Read the rules only in these cases:

* Read the [generic rules](references/generic-metric-rules.md) when a `--explain` row does not match the table.
* Read the [Rust rules](references/rust-metric-rules.md) for macros, `match` guards or `let ... else`.
* Read the [JavaScript rules](references/javascript-metric-rules.md) for `try`, optional chaining or `??`.

## Respond to the user

```markdown
**Scope:** <paths and exclude used>
**Population:** <functions per language, percentiles on or off>
**Result:** <number of Act and Inspect functions and of files other than OK>
**Findings:**
- `<name>` (`<location>`): Cognitive <n>, Halstead <n>, <situations>, <verdict>. Cause: <from the --explain rows and the code, or `not explained`>. Fix: <from the catalogue>.
- `<path>` (file): <functions> functions, Cognitive sum <n>, <situations>, <verdict>. Cause: <from the file's function list and code>. Fix: <from the catalogue>.
**Not measured:** <functions with errors, incomplete discovery, excluded paths>
**Next step:** <read an Inspect function, or ask which function to explain>
```

* Look up each listed situation once, so every Fix has a source.
* List `Act` findings first, then `Inspect`.
* Write `Inspect` as "needs reading", not as a defect.
* When no function or file is `Act` or `Inspect`, say the measurement warrants no change.
* List each function the user named, whatever its verdict. Write `Fix: none` for `OK`.
