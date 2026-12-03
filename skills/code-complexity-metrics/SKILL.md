---
name: code-complexity-metrics
description: Measure and explain control flow and implementation size for Rust and JavaScript functions with the bundled local analyzer.
metadata:
  version: "2.1.0"
---

# Code Complexity Metrics

## Scoring rules

The [generic metric rules](scripts/rules/generic-metric-rules.md) define Cognitive Complexity and Halstead Volume. Read them with the [Rust mappings](scripts/rules/rust-metric-rules.md) or [JavaScript mappings](scripts/rules/javascript-metric-rules.md) when interpreting results.

Rules version: **3.7**. Recognized Rust macro arguments contribute recursively. Unsupported syntax produces diagnostics.

Reports record the application version and the rules version (JSON `version` and `rules_version`, and a `Version:` and a `Rules version:` header line in Markdown, CSV and `--explain`). The rules version changes with every change of the scoring rules or of the report format.
Derive new combinations from shared rules. Request a new rule for a genuine classification gap or conflict.

## Usage

* Replace `<skill-dir>` with the absolute path to this skill's directory.
* Run commands from the project directory. Relative input and output paths use that working directory.

```text
Usage:
  node "<skill-dir>/scripts/measure.mjs" [options]

Requirements:
  Node 24 LTS.
  Verified platform: Windows.
  The complete skill directory, including scripts/ and vendor/.
  No npm install, compilation, or internet connection is required.

Options:
  --path "<file-or-glob>"  Rust .rs or JavaScript .js or .mjs files to report.
                           Repeat for multiple files or patterns. Quote globs.
                           The value must not be empty.
  --format <format>        json (default), markdown, or csv.
  --filter "pattern|other" Select outers by qualified name. Names and patterns
                           split into segments at :: and . (not inside <...>,
                           (...) or [...]). A pattern matches when its segments
                           equal a contiguous run of the name's segments,
                           compared whole and case-sensitively: new selects
                           every ...::new but not new_state; SelectedHeading::new
                           selects that method; tests selects everything in
                           module tests. Pattern size also matches accessors
                           get size and set size. Separate alternatives with |.
                           A name copied from any output format selects it.
                           JSON and CSV show the raw name. An alternative is
                           compared as written; only when it selects no
                           function is it read as Markdown, with its escapes
                           and entities decoded (\(anonymous@9:3\),
                           &lt;H as Display&gt;::fmt). \| is a literal |.
                           Whitespace around each alternative is
                           ignored. Every alternative and every segment must
                           be non-blank (a., ::, a::::b are errors). Give
                           --filter at most once.
  --exclude "pattern|other"
                           Remove outers whose qualified name matches. Same
                           syntax and matching as --filter, applied after it.
                           Give --exclude at most once.
  --sort <metric>          cognitive or halstead: present functions by that metric,
                           largest first. Ties keep file order; a function with an
                           error has no metric and comes last. Without --sort the
                           order is the file order (files sorted by path, functions
                           by position). Applies to every format and to --explain.
  --top <n>                Present only the first n functions, a positive integer,
                           counted after --filter, --exclude and --sort. Without
                           --sort these are the first n in file order. Applies to
                           every format and to --explain.
  --explain                Markdown with source, local score columns, and metric totals.
                           Overrides --format and omits the summary table.
                           Each function without an error gets a table. Rows inside
                           multiline literals, and every row of a function with an error,
                           keep their original text; their numbers appear below the block
                           as "Line N: ...". A function with an error shows "—" for its
                           totals and for the rows under the error.
                           Original comments are omitted when parsing succeeds;
                           a parse error preserves the complete source text.
  --output "<file>"        Write the report to a file instead of standard output.
  --help, -h               Print the usage to standard output and exit 0, even when
                           other arguments are present.

Every option except --path and --explain may be given at most once; a repeated
option is an error. An unknown option, an argument without an option, a missing
value or an invalid value is an error that names the problem and the allowed
values (e.g. `--format must be json, markdown or csv (got xml)`); the tool exits
with code 1 and writes nothing to standard output or to --output.

Examples:
  node "<skill-dir>/scripts/measure.mjs" --path "src/lib.rs"
  node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --path "web/**/*.js" --format markdown
  node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --format csv --filter "load|save" --output "complexity.csv"
  node "<skill-dir>/scripts/measure.mjs" --path "scripts/input-files.mjs" --filter "languageFor" --explain
  node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --filter "telemetry::SelectedHeading::new" --explain
  node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --exclude "tests" --format markdown
  node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --sort cognitive --top 10 --format markdown
  node "<skill-dir>/scripts/measure.mjs" --path "src/**/*.rs" --exclude "tests" --sort halstead --top 5 --explain

Notes:
* An outer is a function without an enclosing function.
* Each outer record includes its nested functions and closures.
* Every requested or matched file is analyzed; no file is ever excluded.
  `--filter` and `--exclude` only choose which functions are presented.
* Unmatched globs add no files. With no input files, the report is empty.
* The tool does not recognize test code. To leave tests out of a report:
  * Rust tests in an inline `mod tests`: `--exclude tests`.
  * Separate test files (Rust `tests/*.rs`, JavaScript `*.test.mjs`): do not
    list them in `--path`. Rust integration tests under `tests/` take their
    file stem as module (`tests/heading.rs` gives `heading::...`), so
    `--exclude tests` does not match them.
* `summary.files` (`Files` in the header) counts every input file after expanding `--path`,
  analyzed or failed. `--filter`, `--exclude`, `--sort` and `--top` do not change it.
* The summary counts functions in three steps: `functions_found` counts every
  outer, `functions_selected` those left after `--filter` and `--exclude`, and
  `functions_presented` those left after `--top` (the functions listed in the
  report). Without `--top`, `functions_presented` equals `functions_selected`.
  The summary line is the same in the Markdown table, in `--explain` and in the
  CSV metadata, and is built from the JSON `summary`:
  `Files: 34 · Functions: 10 of 491 (22 selected) · Function discovery: complete · Analysis errors: no`.
  `Functions` is presented of found (just the count when equal) and adds
  `(22 selected)` when a filter and `--top` both left out functions; discovery is
  `complete` or `incomplete`; analysis errors are `yes` when any diagnostic exists,
  else `no`. `Version:` and `Rules version:` follow it as separate lines.
  Diagnostics are reported for every analyzed file regardless of `--filter`,
  `--exclude`, `--sort` and `--top`.
* A `--filter` or `--exclude` pattern that could never match (blank pattern,
  alternative or segment, also after Markdown decoding, e.g. `a.` or `&#32;`)
  or a repeated `--filter` or `--exclude` is an error: exit code 1, no report.
* CSV is plain RFC 4180 and holds raw values, so a name with a line break or a control character (rare: only JavaScript keys with such escapes) appears raw inside a quoted field; use JSON for such names.
* CSV begins with four # metadata lines (title, summary, version, rules version) before its header; the
  summary and version lines are those of the Markdown header.
* Markdown and CSV show the same summary, both metrics, and Error column.
  Use JSON for full precision, Halstead counts, and diagnostics.
  Use `--explain` to inspect score increments line by line.
* All JSON keys are snake_case. The report has `version`, `rules_version`, `summary`, `files`,
  `functions` and `diagnostics`. `files` has one entry per file, `{path, analyzed,
  function_discovery_complete}`. Entries are sorted by `path` (UTF-16 code units, the same on
  every platform) and `functions` follow the same file order, then source position. `path` is
  written like the path in a location (relative to the working directory when possible, forward
  slashes), so the two can be joined;
  `analyzed` is false for a file that could not be read or analyzed, and
  `function_discovery_complete` is false when functions of that file may be missing.
* Function records contain `name`, `location`, `end_line`, `metrics`, `halstead_counts`, and `error`.
  `name` is the qualified name. Every format shows the same name with its own
  encoding (JSON and CSV hold the raw name: JSON escapes it as JSON text and CSV quotes
  it per RFC 4180; Markdown escapes punctuation with backslashes and writes control
  characters as numeric references such as `&#10;`), and a copy from any format works
  in `--filter`:
  Rust `module::Type::method` without `crate::`, with the module path taken from
  the file path (`telemetry::SelectedHeading::new`, `<Heading as Display>::fmt`
  for `impl Display for Heading`, `Trait::method` for default methods);
  JavaScript `Class.method`, `Class.get size`, `Class.#secret`, `obj.method`,
  without a file prefix. A function without a name or binding is
  `(anonymous@line:column)`, prefixed by its class or object, e.g.
  `Worker.(anonymous@9:3)`. See the generic metric rules for details.
  The metrics are `cognitive_complexity` and `halstead_volume`. The Halstead counts are
  `n1` and `n2` for occurrences, and `eta1` and `eta2` for distinct items. Locations use
  `file:line:column`, the start of the function; read the two numeric fields from the right.
  Each function also has `end_line`, its last line (the line of the location for a
  one-line function): a JSON field and the CSV column `End Line`; Markdown does not show
  it. JSON values are raw, with no escaping other than JSON's own.
  The `error` of a function is `null`, or `{code, message}` of its first relevant diagnostic.
  A diagnostic is `{code, message, name, location, end_line}`: `code` is a stable identifier
  such as `javascript-parse-error` and `message` the explanation. Markdown, CSV and standard
  error show them as `code: message` (standard error as `location: code: message (name)`).
  A diagnostic names the function that owns it but is located at the error itself
  (the syntax error, or the macro invocation), not at the start of the function. Its
  `end_line` is the last line of that error. A diagnostic that concerns a whole file, such
  as an unsupported language or a read error, has the path alone as its location and a
  null `end_line`.
  An error inside several functions is reported once for each of them.
  Paths are relative to the working directory when possible. Lines and columns
  start at 1; columns use UTF-16 units. A byte order mark at the start of a file is not
  part of the text: it takes no column, and `--explain` does not show it.
* A JavaScript name written with a `\u{...}` escape above U+10FFFF keeps the escape as
  written. A lone surrogate such as `'\u{D800}'` stays in the name: JSON shows it as
  `\ud800`, CSV and Markdown show U+FFFD.
* Report input errors appear on standard error and set exit code 1. A usable input allows
  the CLI to publish a partial report. A failed write leaves the destination unchanged.
  The CLI protects input files, including input aliases.
* A function with an error has unknown metrics, because the physical lines covered by a
  diagnostic cannot be scored: `cognitive_complexity`, `halstead_volume` and
  `halstead_counts` are `null` in JSON, an empty field in CSV and "—" in Markdown.
  `Error` identifies the first relevant diagnostic as `code: message`. Markdown and CSV show
  `None` when a function has no relevant error. JSON uses `null`. A function without an error keeps its
  numbers even when another function in the same file has one.
  Discovery completeness remains a separate field.

* 0  No error.
* 1  An error occurred. A partial report can be published when a reliable input result is available.
```

## Use the results in code review

Cognitive Complexity describes how control flow and nesting affect reading. Three flat `if` statements score 3, while three nested `if` statements score 6. Use the annotated source to see where those points come from.

Halstead Volume measures the number and variety of operators and operands in the function's parameters and body, including nested functions. It can flag a large implementation with simple control flow. Inspect which operations account for the volume and whether they belong together.

The [JSON report schema](references/report-schema.json) defines the fields for automated comparisons.

### Investigate a result

1. Select functions with increased scores or comparatively large values among functions with similar responsibilities. Interpret each metric separately.

   * This skill defines no quality thresholds. Do not label code defective or recommend refactoring solely because of a score.

2. Run `--explain` for the selected outer using its file and qualified name, e.g. `--filter "SelectedHeading::new"` or `--filter "(anonymous@15:16)"`.

   * Inspect Cognitive points and the Halstead count changes in the annotated source. Consult the original comments when needed.
   * Nested functions and closures contribute to the outer's result.

3. Evaluate those constructs against the function's responsibilities and expected behavior during the separate code review.

   * Record concrete findings with source locations, metric evidence, and consequences for understanding, testing, or maintenance.
   * If the structure is justified, state that no change is warranted by the measurement alone.

### Compare revisions

* Measure both revisions with the same analyzer, rules, input scope, and filter.
* Match corresponding functions using their qualified names and source context. Locations, and therefore anonymous names, can change; names need not be unique.
* Explain each metric's change using the changed constructs and required behavior. Use the Halstead counts to distinguish changes in occurrences from changes in the number of distinct items.
* When code moves into another outer, inspect both functions. A lower score in the original function can reflect redistribution.
* After an authorized refactoring, rerun measurements and relevant behavior tests. A lower score alone does not prove improvement.
* Identify incomplete runs and functions with `Error` before comparing results. Functions with an error have no metrics to compare.

### Historical refactoring cases

These cases record metrics from earlier development of the analyzer.

* [Rust statement scorer](references/rust-statement-scorer-refactoring.md) uses two refactoring passes and changes which metric guides the second pass.
* [Rust AST preparation](references/rust-ast-preparation-refactoring.md) splits traversal work into named stages.
* [Named AST conditions](references/named-ast-conditions.md) uses named conditions and `find()` predicates to describe what the code checks.
* [Aggregation](references/aggregation-refactoring.md) removes repeated work before extracting stages.
