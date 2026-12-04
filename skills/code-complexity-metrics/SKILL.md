---
name: code-complexity-metrics
description: Measure and explain Cognitive Complexity and Halstead Volume of Rust and JavaScript functions with a bundled offline analyzer. Use when the user asks for code complexity, complexity hotspots, an explanation of a function's score, or a complexity comparison between revisions of Rust or JavaScript code. Not for TypeScript, other languages, or runtime performance.
metadata:
  version: "2.2.0"
---

# Code Complexity Metrics

## Goal

Find the functions whose control flow or size makes them hard to read, and explain where their scores come from.

## Requirements

* Node 24 LTS. Verified platform: Windows.
* The complete skill directory, including `scripts/` and `vendor/`. No npm install, compilation or internet connection.

## Metrics

* **Cognitive Complexity** measures how control flow and nesting affect reading. Three flat `if` statements score 3; three nested `if` statements score 6.
* **Halstead Volume** measures the number and variety of operators and operands in the parameters and body. It flags a large implementation with simple control flow.

The [generic metric rules](references/generic-metric-rules.md) define both metrics. The [Rust](references/rust-metric-rules.md) and [JavaScript](references/javascript-metric-rules.md) rules map them to syntax. Read them when a score is unclear.

## Measure

Run from the project directory. Replace `<skill-dir>` with the absolute path to this skill's directory.

1. Choose the files. Leave out separate test files, such as Rust `tests/*.rs` or JavaScript `*.test.mjs`.

2. List the highest scores:

   ```sh
   node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --exclude "tests" --sort cognitive --top 10 --format markdown
   ```

   * `--exclude "tests"` removes inline Rust `mod tests`.
   * Repeat `--path` for more files or globs. Quote globs.
   * Use `--sort halstead` for the largest implementations.
   * Use `--format json` for automated comparisons.
   * Use `--triage` to add a verdict (`Act`, `Inspect`, `OK`) and the situations behind it to each function and file. [Situations](references/situations.md) explains them. `--sort triage` lists `Act` first.

3. Check the summary line. `Function discovery: incomplete` or `Analysis errors: yes` means some results are missing. A function with an error has no metrics.

4. Explain a selected function by its qualified name:

   ```sh
   node "<skill-dir>/scripts/measure.mjs" --path "src/telemetry.rs" --filter "SelectedHeading::new" --explain
   ```

   * Copy the name from the report. An anonymous function is named `(anonymous@line:column)`.
   * The annotated source shows the Cognitive points and Halstead count changes per line.
   * Nested functions and closures count toward the outer function.

`node "<skill-dir>/scripts/measure.mjs" --help` lists every option. [Report format](references/report-format.md) gives names, filter patterns, fields, errors and exit codes.

## Review the results

* This skill defines no quality thresholds. Do not call code defective or recommend refactoring because of a score alone.
* Compare functions with similar responsibilities. Interpret each metric separately.
* Judge the constructs behind a score against the function's responsibilities.
* Record each finding with its location, the metric evidence, and the consequence for understanding, testing or maintenance.
* If the structure is justified, state that the measurement alone warrants no change.

## Compare revisions

* Measure both revisions with the same analyzer, rules, inputs and filter.
* Match functions by qualified name and source context. Locations, and with them anonymous names, can change.
* Explain each change by the changed constructs. Use the Halstead counts to tell more occurrences from more distinct items.
* When code moves into another function, inspect both. A lower score can mean the work moved.
* Exclude incomplete runs and functions with an error from the comparison.
* After a refactoring, rerun the measurement and the behavior tests. A lower score alone does not prove an improvement.
