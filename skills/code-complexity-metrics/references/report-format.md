# Report format

The details of what `scripts/measure.mjs` reports. `node scripts/measure.mjs --help` gives the options. The [JSON report schema](report-schema.json) defines every JSON field.

## Inputs

* `--path` takes a file or a glob. Repeat it for several. Quote globs.
* Supported files are Rust `.rs` and JavaScript `.js` and `.mjs`. Any other file gets an `unsupported-language` diagnostic.
* Relative input and output paths use the working directory.
* Every requested or matched file is analyzed. `--filter` and `--exclude` only choose which functions are presented.
* An unmatched glob adds no files. With no input files, the report is empty.
* A `**` does not descend into `node_modules` or `.git`, nor into `target` next to a `Cargo.toml`, nor into `dist` or `build` next to a `package.json`. They hold dependencies and build output. A literal or star segment and a plain path still reach them: `node_modules/a/**/*.js` and `node_modules/a/b.js` work. A `target`, `dist` or `build` without its manifest next to it is an ordinary directory.
* A directory is not a file: `--path src` reports `src: read-error: Input is not a regular file`. Use a glob such as `src/**/*.rs`.
* The tool never overwrites an input file with `--output`, also through an alias of it.

## Functions and names

* An outer is a function without an enclosing function. The report has one record per outer.
* An outer's metrics include its nested functions and closures.
* `name` is the qualified name:
  * Rust: `module::Type::method` without `crate::`. The module path comes from the file path below the `src/` of the nearest `Cargo.toml` (`telemetry::SelectedHeading::new`). `lib.rs`, `main.rs` and `mod.rs` add no segment. A trait implementation is `<Heading as Display>::fmt`; a default trait method is `Trait::method`. A file outside `src/` (`tests/heading.rs`, `examples/`, `src/bin/`) uses the path below its first directory as module (`heading::...`).
  * JavaScript: `Class.method`, `Class.get size`, `Class.#secret`, `obj.method`, without a file prefix. A string or computed key is bracketed: `o.['a.b']`.
  * A function without a name or binding is `(anonymous@line:column)`, prefixed by its class or object, e.g. `Worker.(anonymous@9:3)`.
* Names need not be unique. Anonymous names change when code moves.
* A JavaScript name written with a `\u{...}` escape above U+10FFFF keeps the escape as written. A lone surrogate such as `'\u{D800}'` stays in the name: JSON shows `\ud800`; CSV and Markdown show U+FFFD.

## Selecting functions

`--filter` presents only matching functions. `--exclude` then removes matching functions. Each option takes one pattern and may be given once.

* Names and patterns split into segments at `::` and `.`, but not inside `<...>`, `(...)` or `[...]`.
* A pattern matches when its segments equal a contiguous run of the name's segments, compared whole and case-sensitively:
  * `new` selects every `...::new`, not `new_state`.
  * `SelectedHeading::new` selects that method.
  * `tests` selects everything in module `tests`.
  * `size` also selects the accessors `get size` and `set size`.
* `|` separates alternatives; `\|` is a literal `|`. Whitespace around an alternative is ignored.
* A name copied from any format selects its function. An alternative is first compared as written. Only when it selects nothing is it read as Markdown, with escapes and entities decoded (`\(anonymous@9:3\)`, `&lt;H as Display&gt;::fmt`).
* A blank pattern, alternative or segment is an error, also after Markdown decoding (`a.`, `::`, `a::::b`, `&#32;`).
* A pattern that selects nothing gives an empty report and exit code 0. Check `functions_selected` when a report is unexpectedly empty.

## Test code

The tool does not recognize test code. To leave tests out:

* Rust tests in an inline `mod tests`: `--exclude tests`.
* Separate test files (Rust `tests/*.rs`, JavaScript `*.test.mjs`): leave them out of `--path`. `--exclude tests` does not match Rust integration tests, whose module is their file stem.

## Order and count

* Without `--sort`, functions are in file order: files sorted by path (UTF-16 code units, the same on every platform), then functions by position.
* `--sort cognitive|halstead` orders by that metric, largest first. Ties keep file order. A function with an error has no metric and comes last.
* `--sort triage` is valid only with `--triage`; without it the tool exits with 1. It orders by verdict (`Act`, then `Inspect`, then `OK`, then a function with an error, which has no verdict), then by Cognitive, largest first, then by file order.
* `--top n` presents the first n functions after `--filter`, `--exclude` and `--sort`.
* `--sort` and `--top` apply to every format and to `--explain`.
* Diagnostics are reported for every analyzed file, regardless of `--filter`, `--exclude`, `--sort` and `--top`.

## Summary

* `summary.files` counts every input file after expanding `--path`, analyzed or failed.
* `functions_found` counts every outer, `functions_selected` those left after `--filter` and `--exclude`, and `functions_presented` those left after `--top`.
* Markdown, CSV and `--explain` begin with the same summary line, followed by a `Version:` line:

  ```text
  Files: 34 · Functions: 10 of 491 (22 selected) · Function discovery: complete · Analysis errors: no
  ```

  `Functions` is presented of found, or one count when they are equal. `(22 selected)` appears when a filter and `--top` both left out functions. `Analysis errors` is `yes` when any diagnostic exists.

## Triage

`--triage` judges each function and each file against the known situations of the [situation catalogue](situations.md). Without it, no triage field exists and the report is as before.

* The **population** is the set of functions that the percentiles and the verdicts are measured against: the functions left after `--path` and `--exclude`, without the functions that have an error. `--filter` and `--top` only choose what is presented; they do not change the population. Each language (Rust, JavaScript) is its own population.
* A **percentile** is the share of the population with a strictly lower value, in percent, rounded to one decimal. The distribution points `cognitive_p50`, `cognitive_p90` and `cognitive_p95` use the nearest rank.
* A population with fewer than `min_population` functions (40) has **percentiles off**: its percentiles and distribution points are null and only absolute thresholds decide. The numbers behind the rules are in `scripts/triage-thresholds.json` and in the `## Thresholds` table of the catalogue.
* A function gets a `triage` object: the signals that the rules read (`lines`, the three percentiles, `deep_constructs`, `own_nesting_share`, `nested_function_points`, `function_depth`, `scored_rows`, `repetition`, `repetition_excess`, `expression_points`, `expression_density`, `condition_operators`, `operators_distinct`, `row_tokens` and its percentile), `situations` and `verdict`. The catalogue defines every signal.
  * `situations` lists situation identifiers in a fixed order. A function can list a situation and still be `OK`.
  * `verdict` is `Act`, `Inspect` or `OK`: the strongest verdict of its situations, `OK` without one.
  * A function with an error has a `verdict` of null, no situations and null signals.
* A **module** is one file. `modules` has one entry per file with a presented function, in the order of `files`: `path` (as in `files[].path`), `functions`, `cognitive_sum`, `halstead_sum`, `hard_functions`, `hard_share`, `top_function_share`, `thin_functions`, `thin_share`, `situations` and `verdict`. The numbers are those of all functions of the file in the population, whatever `--filter` and `--top` present. Modules use absolute thresholds only.
* `population` has `complete` (false when function discovery is incomplete, so that functions may be missing), `min_population`, and `languages`: per language `functions`, `percentiles_on`, `cognitive_p50`, `cognitive_p90`, `cognitive_p95` and `segments`. A segment is the first part of the displayed path of a file, with its number of functions: `.` for a file in the working directory, `..` for a path outside it.
* Markdown, CSV and `--explain` show the population as a line after the version:

  ```text
  Population: rust 186 functions (src 186), Cognitive p50 0, p90 5, p95 6 · javascript 23 functions (web 23), percentiles: off (23 < 40)
  ```

  `Population: none` means that the population has no functions.
* Markdown and CSV add the columns `Cognitive Percentile`, `Halstead Percentile`, `Situations` and `Verdict` before `Error`. `Situations` is `None` for a function without a situation. Situations are separated by a comma and a space in Markdown and by a space in CSV. A function with an error has `—` (Markdown) or an empty field (CSV) in these columns.
* Markdown adds a `## Modules` table after the table of functions, with the columns `Module`, `Functions`, `Cognitive Sum`, `Halstead Sum`, `Hard Functions`, `Thin Functions`, `Situations` and `Verdict`. It lists the same modules as `modules`. CSV has no modules.
* `--explain` adds `Situations:` and `Verdict:` lines to each function.

## Locations

* A location is `file:line:column`. Read the two numbers from the right.
* Paths are relative to the working directory when possible, with forward slashes. The working directory itself is `.`.
* Lines and columns start at 1. Columns count UTF-16 units. A byte order mark takes no column.
* A function's location is its start. `end_line` is its last line.

## Errors

* A diagnostic is `{code, message, name, location, end_line}`. `code` is a stable identifier such as `javascript-parse-error`.
* A diagnostic names the function that owns it and is located at the error itself (the syntax error, or the macro invocation). An error inside several functions is reported once for each.
* A file-level diagnostic, such as `unsupported-language` or `read-error`, has the path alone as location and a null `end_line`.
* A function with an error has unknown metrics: `null` in JSON, an empty field in CSV, `—` in Markdown. Its `error` is `{code, message}` of its first relevant diagnostic. Other functions in the same file keep their numbers.
* `function_discovery_complete` is false when functions of a file may be missing.
* Standard error shows a diagnostic as `location: code: message (name)`. Markdown and CSV show `code: message`, or `None`.

## Formats

| Format | Contents |
| --- | --- |
| JSON (default) | `version`, `summary`, `files`, `functions`, `diagnostics`; with `--triage` also `population` and `modules`. Snake_case keys, raw values. |
| Markdown | Summary line, version, and a table of name, location, both metrics and error. |
| CSV | Three `#` lines (title, summary, version), then an RFC 4180 table with an `End Line` column. |
| `--explain` | Markdown with each function's source and score columns, and its totals. Overrides `--format`. |

With `--triage`, Markdown and `--explain` also show a `Population:` line, CSV has it as a fourth `#` line, and every format has the triage additions described under Triage.

* `files` entries are `{path, analyzed, function_discovery_complete}`, sorted by path. `path` joins with a location.
* A function record has `name`, `location`, `end_line`, `metrics` (`cognitive_complexity`, `halstead_volume`), `halstead_counts` (`n1`, `n2` occurrences; `eta1`, `eta2` distinct items) and `error`; with `--triage` also `triage`.
* Markdown escapes punctuation with backslashes and writes control characters as numeric references such as `&#10;`. CSV keeps raw values, so a name with a line break stays inside a quoted field. Use JSON for such names.
* Use JSON for full precision, Halstead counts and diagnostics.
* `--explain`:
  * omits comments when parsing succeeds; a parse error keeps the complete source text;
  * gives numbers of rows inside multiline literals, and of every row of a function with an error, below the block as `Line N: ...`;
  * shows `—` for the totals and the rows under an error.

## Exit codes

* `0`: success, or `--help`.
* `1`: invalid arguments, or an error occurred. Invalid arguments write nothing; the message names the problem and the allowed values. After an analysis or input error, a partial report is still written when a reliable input result is available. A failed write leaves the destination unchanged.
