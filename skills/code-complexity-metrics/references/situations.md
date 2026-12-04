# Situations

A situation is a recurring reason why a function or a file is hard to read. Each situation has a signature of measured signals, a verdict and a usual fix. The metrics say how much. A situation says why, and what to do first.

The short code quotes from the Gilded Rose and Tennis refactoring katas are used under the MIT License. See [Third-party notices](THIRD_PARTY.md).

## How verdicts are formed

* Every function and every file gets one verdict: `Act`, `Inspect` or `OK`.
  * `Act`: the situation is present and worth changing.
  * `Inspect`: the situation is present, and it may be justified. Read the code before you change it.
  * `OK`: nothing needs to be done. A flat sequence can be listed as a situation and still be `OK`.
* A function or file can show several situations. Its verdict is the strongest of them.
* A function with an analysis error has no verdict. Its metrics are unknown.
* A situation is a recognizer, not a proof. No signal can see whether code is cohesive or justified. The verdict tells you where to look. The reading decides.
* A module is one file. Module situations use the functions of that file.

### Population and percentiles

* The population is the set of functions of one input group and one language, after `--path` and `--exclude`, without the functions that have an error. `--filter` and `--top` do not change it.
* A percentile is the share of the population with a strictly lower value, in percent. Distribution points (p50, p90, p95) use the nearest rank.
* Below `min_population` functions, percentiles are off and only absolute thresholds apply. A few functions say little about what is typical. Module situations always use absolute thresholds.
* When percentiles are on, two gates use them:
  * `do-everything` needs a weight percentile of at least `do_everything_min_weight_percentile`.
  * Any `Act` needs a weight percentile of at least `act_min_percentile`. A weaker function gets `Inspect` instead. A typical function never gets `Act`.
* The weight percentile is the larger of the Cognitive percentile and the Halstead percentile.
* Absolute thresholds decide first. They follow anchors such as 15 for Cognitive, the default of SonarQube. Percentiles only make a verdict stricter. They never add one.

## Signals

All signals can be read from the metrics, from the `--explain` table or from the report counts.

| Signal | Definition |
| --- | --- |
| `cognitive`, `halstead`, `lines` | The reported Cognitive Complexity, the Halstead Volume, and the number of lines from the first to the last line of the function. |
| `deep_constructs` | The number of `if`, loop, `match`, `switch`, `catch` and `?:` constructs outside nested functions that have three or more enclosing constructs. A plain `if` of that kind shows +4 or more in `--explain`. |
| `own_nesting_share` | The nesting points outside nested functions divided by Cognitive. |
| `nested_function_points` | The Cognitive points scored inside functions and closures defined in the function. |
| `function_depth` | How many function definitions enclose the deepest function definition inside the function. The function itself is 0, a closure in it is 1, a closure in that closure is 2. |
| `scored_rows` | The number of source rows with at least one Cognitive point. |
| `repetition` | The total of operators and operands divided by the distinct ones: (N1 + N2) / (Eta1 + Eta2). It is printed in the header of `--explain`. |
| `repetition_excess` | `repetition` minus the usual value for the size: `repetition_baseline_intercept` plus `repetition_baseline_slope` times the base 10 logarithm of Halstead Volume. Large functions repeat more tokens by size alone. This removes that. |
| `expression_points` | The Cognitive points of the largest single expression. An expression is the outermost `?:`, or the outermost `if` or `match` that produces a value (`let x = if ...`), with everything nested in it. It does not depend on how the code is wrapped over rows. |
| `expression_density` | `expression_points` divided by the operators and operands inside that expression. |
| `condition_operators` | The number of `&&` and `||` in the largest single boolean expression. |
| `row_tokens` | The most operators and operands (N1 + N2) on one source row. |
| `operators_distinct` | Eta1, the number of distinct operators. |
| `hard_functions` | In a file, the functions with Cognitive of at least `overloaded_module_hard_cognitive`. |
| `top_function_share` | In a file, the largest Cognitive divided by the sum of Cognitive in the file. |
| `thin_functions` | In a file, the functions with Cognitive 0 and Halstead Volume below `shallow_module_thin_max_halstead`. |

## `deep-nesting`

**Meaning.** Control flow is stacked four or more levels deep. Most of the score is the nesting surcharge, not the number of decisions. Each extra level adds a point to every construct inside it.

**Signature.**

* `Inspect`: `deep_constructs` is at least `deep_nesting_inspect_constructs`. A construct is deep when it has `deep_nesting_level` or more enclosing constructs.
* `Act`: `deep_constructs` is at least `deep_nesting_act_constructs` and `own_nesting_share` is at least `deep_nesting_act_nesting_share`.

**In `--explain`.** A column of rows that score +4, +5, +6 and more, one under the other. A row with only an `if` scores 1 plus its depth.

**Verdict.** `Act` when the depth is the main cost. `Inspect` when there are a few deep rows.

**Typical fix.** Replace arrow-shaped code with guard clauses and early returns. Move the deepest block or one branch per kind into its own function. The moved code starts at depth 0, so every construct in it costs less. A lookup table or a `match` on the kind removes whole condition ladders. Cognitive drops a lot and Halstead stays about the same in total.

**Leave it alone when.**

* The deep part is one arm of a dispatcher: loop, then `match`, then arm. The other arms are flat.
* The depth is reached once, in guard-style code where each branch returns at once. Then only one or two constructs are deep, and the situation is not reported.
* The points come from closures. Those functions belong to `nested-functions`. Deep constructs inside nested functions are not counted here.

**Example.** The JavaScript Gilded Rose kata, `Shop.updateQuality`: Cognitive 69, `deep_constructs` 10, `own_nesting_share` 0.70. Rows like `if (this.items[i].quality < 50)` score +6 because they sit five levels deep. The same test is written four times at different depths.

```javascript
if (this.items[i].sellIn < 11) {          // +5
  if (this.items[i].quality < 50) {       // +6
    this.items[i].quality = this.items[i].quality + 1;
```

## `flat-sequence`

**Meaning.** The function is long because it lists many things one after the other: setup steps, wiring, copied fields, one arm per case, a literal table. It has almost no decisions. It is long to read but not hard.

**Signature.** All of:

* `lines` at least `flat_sequence_min_lines`.
* `halstead` at least `flat_sequence_min_halstead`.
* `cognitive` at most `flat_sequence_max_cognitive`.
* `scored_rows` at most `flat_sequence_max_scored_rows`.

**In `--explain`.** The Cognitive column is 0 almost everywhere. The Halstead columns are large on many rows.

**Verdict.** `OK`. `Inspect` when `operators_distinct` is at most `flat_sequence_table_max_operators`. Such a function only lists values. It is a table in code. Ask if it should be data. Never `Act` by itself. It becomes a problem only together with another situation, such as `repetition` or closures hidden in a factory.

**Typical fix.** Usually none. A pure table can move to a data file or a `const` table. Cognitive stays 0. The Halstead Volume moves with the data. Bare index numbers or offsets can get names. That raises Halstead a little and improves safety.

**Leave it alone when.** A `match` or `switch` with one-line arms over a closed set of kinds, a struct literal with defaults, an ordered setup recipe, a demo `main`. The order or the list is the content.

**Example.** The fixture `mapping_table`: Cognitive 0, Halstead 1173 to 1972, 61 lines, at most one distinct operator. It is `Inspect`: this table could be data. The fixture `event_dispatch`: Cognitive 1, Halstead about 1950, one `match` or `switch` with one-line arms. It is `OK`. In the msfs2024 project, `providers::simconnect::instruments::Instruments::sample` has Cognitive 1, Halstead 2015, 41 lines. It is `OK`.

## `do-everything`

**Meaning.** A long function with real branching in several places. It may mix several jobs: compute, decide, format, perform I/O, handle several kinds, each of which could be a stage with narrow inputs and outputs. The numbers find the long branching function. Only reading can tell whether it has several jobs. Many such functions have one large job. The problem is branches that serve different purposes, such as one loop that prices an item, counts credits and builds text in separate accumulators, or one body that holds the rules of every kind of item together.

**Signature.** All of:

* `lines` at least `do_everything_min_lines`.
* `cognitive` at least `do_everything_min_cognitive`.
* `halstead` at least `do_everything_min_halstead`.
* `nested_function_points` below `do_everything_max_nested_share` of Cognitive. A function that is mostly closures belongs to `nested-functions`.
* When percentiles are on, the weight percentile is at least `do_everything_min_weight_percentile`. Then the function must be in the top 2 percent of its population by weight.

**In `--explain`.** Scored rows in several unrelated places, and big Halstead numbers over the whole function. A few rows hold decisions for different purposes, such as an amount, a credit count and a text line.

**Verdict.** `Inspect`. It is never `Act`. A large function with one job (a decoder, a builder, a supervisor loop) has the same numbers as one with many jobs. In a large codebase most functions this finds have one job. The reading decides.

**Typical fix.** Split into stages that pass values forward: compute, decide, format. Or write one function per kind and keep the old name as the orchestrator. The largest piece drops a lot. The sum changes less. In the trial refactoring of the Gilded Rose `updateQuality`, one function became eight small ones. The largest Cognitive went from 69 to 6 and the largest Halstead from 1650 to 184. The sum of Cognitive went from 69 to 11.

**Leave it alone when.**

* It only orchestrates: every statement is a call to a function that does the work, and the body is almost flat.
* One algorithm does one job, and every branch serves it:
  * a `match` or `switch` over the kinds of one input, where each arm does the same job for its kind (often recursive: a tree walk, a check or a transform of a syntax tree);
  * a loop that scans, matches, reads or prints one buffer or stream, with its skip and stop cases;
  * a parser or decoder of one format or one message family;
  * a chain of checks or filters that decides one thing (keep or skip, match or not), with early returns.
* It is a moderate function that normalises its arguments, looks something up and builds one result, in small steps.
* It follows a protocol order, with a comment per stage, and stays flat.
* It is test setup with one job.

**Example.** The JavaScript Theatrical Players kata, `statement`: Cognitive 11, Halstead 1159, 40 lines. One loop prices a play by type, counts credits, formats money and builds the text. It uses three accumulators (`totalAmount`, `volumeCredits`, `result`). The Cognitive 11 alone would not catch it. Tennis1 `getScore` (Cognitive 20, 49 lines) is also `Inspect` here: it is a long ladder of cases in one function.

## `hotspot`

**Meaning.** One construct carries a big share of the difficulty. It is a nested conditional expression, a long mixed boolean condition, or one very dense row. The rest of the function is plain.

**Signature.** Any of:

* `Act`: `expression_points` at least `hotspot_act_points` and `expression_density` at least `hotspot_act_density`.
* `Inspect`: `expression_points` at least `hotspot_inspect_points` and `expression_density` at least `hotspot_inspect_density`.
* `Inspect`: `condition_operators` at least `hotspot_condition_operators`.
* `Inspect`: `cognitive` at least `hotspot_dense_row_min_cognitive` and `row_tokens` at least `hotspot_dense_row_tokens`. When percentiles are on, the row tokens percentile must also be at least `hotspot_dense_row_percentile`.

**In `--explain`.** One row or a few neighbour rows with very high points, such as +9 and more. Or a single row with a long condition and large N1 and N2. A flat chain of `&&` scores little in Cognitive, but its row has a huge N1 + N2.

**Verdict.** `Act` for a nested conditional expression that holds most of the score. `Inspect` for the others.

**Typical fix.** Name the parts of a long condition (`const isBulky = ...`) or move them to a predicate function. Replace a nested `?:` or inline `if` value by early returns, a small function or a lookup by band. Compute a repeated test once. Cognitive of the function falls to about a third in the nested-expression case. For a long `&&` chain, Cognitive stays the same, but `row_tokens` falls to 10 or 20.

**Leave it alone when.**

* A ternary chain on the else side maps one input to one output (`a ? x : b ? y : c ? z : w`). It scores like nesting but reads like a ladder. An `else if` ladder scores much less.
* A flat validator of independent, same-kind checks, one `&&` chain.
* A short function where one row is most of the score because there is nothing else.
* A short value choice of two levels inside a member function of a factory or class. The enclosing function adds a point to each level, so it scores more than it reads.

**Example.** The fixture `shipping_cost` (Rust) and `shippingCost` (JavaScript): a nested conditional expression that sets `cost`. In the JavaScript version the expression has 47 of the 48 points and a density of 0.62. The Rust version has 40 of 42 points. The result is the same however the code is wrapped, even after `rustfmt`. The Tennis3 `getScore` in JavaScript is `Inspect`: Cognitive 11 and a return row with 25 operators and operands:

```javascript
return ((this.p1 - this.p2) * (this.p1 - this.p2) == 1) ? "Advantage " + s : "Win for " + s;
```

## `nested-functions`

**Meaning.** The difficulty comes from functions or closures defined inside the function. There are two shapes. A tower of closures in closures is hard, because the reader holds several enclosing scopes. A container function, such as a factory or a constructor, holds all logic in its member functions. That is often a justified module pattern. Every `if` in a nested function costs one extra point per enclosing function, so the number is also inflated by the structure.

**Signature.**

* `Act`: `function_depth` is at least `nested_functions_act_depth` and `nested_function_points` is at least `nested_functions_act_points`.
* `Inspect`: `nested_function_points` is at least `nested_functions_inspect_points`.

**In `--explain`.** All the points, and often the nesting points, are on rows inside inner functions. The outer function has hardly any points of its own.

**Verdict.** `Act` for a tower of four or more levels. `Inspect` for a container with a lot of logic inside.

**Typical fix.** Move the inner functions to module level, or make them methods. Pass what they use as parameters or in a small context object. Keep the original name as the entry point. Total Cognitive drops by 30 to 50 percent, because the extra point per `if` goes away. The largest single function drops a lot when there are many members, little when one member holds the whole algorithm. Name callbacks of a tower and pass the state they need.

**Leave it alone when.** A component factory with small named members at depth 1 to 3, sharing a few variables (the `createX` factories of a user interface). A set of event handlers sharing one flag. Inline `map` or `filter` callbacks with one or two branches. Tiny inner functions in flat code.

**Example.** The fixture `reconcile`: closures inside closures four levels deep, all 27 points in nested functions, `Act`. The JavaScript Yatzy kata, `Yatzy` in `yatzy2.js`: Cognitive 88, all of it inside one inner function `this.score` and its callbacks. `function_depth` is 2, so it is `Inspect`. Hoisting `score` alone brings 88 down to 63. The switch inside it is the next job. A frame scheduler in the msfs2024 project (depth 3, 35 points, Cognitive 35) is a factory with small named members that share state, so it stays `Inspect`.

## `repetition`

**Meaning.** The same operation or the same few lines is written out several times. The copies differ only in a name, a constant or an index. A loop, a table or a helper function would say it once.

**Signature.** First, `halstead` is at least `repetition_min_halstead` and `cognitive` is at least `repetition_min_cognitive`. Then:

* `Act`: `repetition_excess` is at least `repetition_act_excess`, `scored_rows` is at least `repetition_act_rows` and `cognitive` is at least `repetition_act_min_cognitive`. Copies in a flat builder with little branching stay `Inspect`.
* `Inspect`: `repetition_excess` is at least `repetition_inspect_excess`.
* `Inspect`: `repetition_excess` is at least `repetition_inspect_excess_with_rows`, `scored_rows` is at least `repetition_inspect_rows` and `halstead` is at least `repetition_inspect_rows_min_halstead`, and `nested_function_points` are below `repetition_inspect_rows_max_nested_share` of Cognitive.

**In `--explain`.** A run of rows with the same points and the same Halstead numbers, one per copy. The copies often have no Cognitive points at all, and only the Halstead columns repeat. The header shows a high N1 + N2 against a small Eta1 + Eta2.

**Verdict.** `Act` when many scored rows are copies. `Inspect` for a smaller or less certain repeat. Repeats across sibling functions (`ones`, `twos`, `threes`) cannot be seen by one function number.

**Typical fix.** A loop over a table of names, a helper with the changing part as a parameter, or one function for both players. Cognitive falls from about 3 per copy to 3 in total plus 1 for the loop. Halstead falls by half or more. `repetition_excess` drops to near 0. The unrolled lines of the Yatzy `ones` become `dice.filter(d => d === 1).length`.

**Leave it alone when.**

* Field-by-field operators and conversions (`add`, `add_assign`, `clone`): the repeat is the requirement.
* A match over variants, with one-line arms.
* Test setup that builds many near-equal cases. It is never `Act`, because the copies carry little Cognitive.
* One or two doubled calls in a short function (the same two steps applied to two sequences). That is symmetry, not pasted code.
* An ordered chain of different tests: the order is the content, and only the argument names look alike.
* An unrolled algorithm with a stated reason, such as base64 or a hot path.

**Example.** The JavaScript Tennis2 `getScore`: Cognitive 54, Halstead 2125, 27 scored rows, `repetition` 11.4, `repetition_excess` 7.5. Ten overlapping `if` blocks assign the same words for each player:

```javascript
if (this.P1point === 1)
    this.P1res = "Fifteen";
if (this.P1point === 2)
    this.P1res = "Thirty";
```

The Gilded Rose `updateQuality` also repeats its tests (`repetition_excess` 7.1). There the nesting is the main reading, and the repeat comes second.

## `overloaded-module`

**Meaning.** A file holds several functions that are each hard to read, and the functions serve more than one job. The difficulty is spread over the file. No single function carries it. A file with one huge function is a function problem.

**Signature.** `hard_functions` is at least `overloaded_module_inspect_functions` and `top_function_share` is at most `overloaded_module_max_top_share`. A hard function has Cognitive of at least `overloaded_module_hard_cognitive`.

**In `--explain`.** There is no row to point at. Look at the list of functions of the file: many of them score 10 or more, and none dominates.

**Verdict.** `Act` when `hard_functions` is at least `overloaded_module_act_functions` and the hard functions are at least `overloaded_module_act_share` of the functions in the file. Otherwise `Inspect`.

**Typical fix.** Split the file along its jobs, found by reading and not by size, for example argument parsing, safe writing and analysis. Moving functions changes no function number. In the files that result, `hard_functions` and the Cognitive sum drop to a fraction.

**Leave it alone when.** The functions are the stages of one pipeline with one entry point. Or the file is the API of one object, with one independent method per feature. Or the file has many near-copies of one loop, which is a `repetition` case. A big file where few functions are hard is a large file, not a mixed one: `crates/ignore/src/walk.rs` of ripgrep has 123 functions and 7 hard ones.

**Example.** The fixture `overloaded_module` has six unrelated functions, each with Cognitive 10 to 18 (`hard_functions` 6 of 6, top share 0.2). It is `Act`. The tool's own `scripts/measure.mjs` in revision 4981119 has 13 functions, 7 of them hard, top share 0.26: argument parsing, safe output writing and analysis in one file. It is `Act`. `scripts/aggregation.mjs` (30 functions, 9 hard, share 0.30 of the functions) is `Inspect`.

## `shallow-module`

**Meaning.** A file made almost only of thin functions, each a one-line forward to another function, method or field. The file adds a name and a signature, but no behavior.

**Signature.** The file has at least `shallow_module_min_functions` functions, the share of thin functions is at least `shallow_module_min_share`, and the Cognitive sum of the file is at most `shallow_module_max_cognitive_sum`.

**In `--explain`.** Every function is a few tokens with Cognitive 0.

**Verdict.** `Inspect`. It is never `Act`. Accessors of a data type, trait impls that forward to an inner value, builder setters and facades have the same numbers and are justified.

**Typical fix.** Ask one question: does each forward exist for a reason (a trait, a stable boundary, a private field), or does it only repeat the name of the callee? For a real pass-through layer, call the target from the callers and delete the forwards. The function count and the Halstead sum fall. Cognitive stays 0. A forward that must stay gets a short comment with the reason.

**Leave it alone when.** A decorator that must implement a trait by forwarding. Accessors and builder setters of the type's own fields. A public facade over a dependency.

**Example.** The fixture `shallow_module`: 14 functions with Cognitive 0 and Halstead 12 to 39. A free function `registry_get(r, key)` calls `r.get(key)`, which calls `self.inner.get(key)`. It is `Inspect`. The ripgrep file `crates/printer/src/counter.rs` has 14 functions, 13 of them thin, Cognitive sum 0. It is `Inspect`, and it is justified: the type must forward the `WriteColor` trait to the writer it wraps.

## Thresholds

The numbers behind the verdicts, one per key.

| Key | Value | Meaning |
| --- | ---: | --- |
| `min_population` | 40 | Fewest functions in a population for percentiles to be used. |
| `act_min_percentile` | 90 | Weight percentile an `Act` needs when percentiles are on. |
| `deep_nesting_level` | 3 | Enclosing constructs a construct needs to count as deep. |
| `deep_nesting_inspect_constructs` | 3 | Deep constructs for `Inspect` of `deep-nesting`. |
| `deep_nesting_act_constructs` | 6 | Deep constructs for `Act` of `deep-nesting`. |
| `deep_nesting_act_nesting_share` | 0.65 | Least `own_nesting_share` for `Act` of `deep-nesting`. |
| `nested_functions_inspect_points` | 30 | Least `nested_function_points` for `Inspect`. |
| `nested_functions_act_points` | 15 | Least `nested_function_points` for `Act`. |
| `nested_functions_act_depth` | 4 | Least `function_depth` for `Act`. |
| `repetition_baseline_intercept` | -2.18 | Intercept of the usual `repetition` for a size. |
| `repetition_baseline_slope` | 1.82 | Slope of the usual `repetition` per power of 10 of Halstead Volume. |
| `repetition_min_halstead` | 150 | Smallest Halstead Volume for `repetition`. |
| `repetition_min_cognitive` | 2 | Smallest Cognitive for `repetition`. A function with less is a table. |
| `repetition_inspect_excess` | 1 | Least `repetition_excess` for `Inspect`. |
| `repetition_inspect_excess_with_rows` | 0.75 | Lower `repetition_excess` for `Inspect` when many rows are scored. |
| `repetition_inspect_rows` | 4 | Scored rows needed for the lower excess. |
| `repetition_inspect_rows_min_halstead` | 300 | Smallest Halstead Volume for the lower excess. |
| `repetition_inspect_rows_max_nested_share` | 0.5 | The lower excess does not apply when nested function points reach this share of Cognitive. |
| `repetition_act_excess` | 2 | Least `repetition_excess` for `Act`. |
| `repetition_act_rows` | 10 | Least `scored_rows` for `Act`. |
| `repetition_act_min_cognitive` | 20 | Least Cognitive for `Act` of `repetition`. |
| `hotspot_inspect_points` | 8 | Least `expression_points` for `Inspect`. |
| `hotspot_inspect_density` | 0.25 | Least `expression_density` for `Inspect`. |
| `hotspot_act_points` | 15 | Least `expression_points` for `Act`. |
| `hotspot_act_density` | 0.3 | Least `expression_density` for `Act`. |
| `hotspot_condition_operators` | 8 | Least `condition_operators` for `Inspect`. |
| `hotspot_dense_row_tokens` | 25 | Least `row_tokens` for the dense row. |
| `hotspot_dense_row_percentile` | 99 | Row tokens percentile of a dense row when percentiles are on. |
| `hotspot_dense_row_min_cognitive` | 10 | Least Cognitive for the dense row. |
| `do_everything_min_lines` | 40 | Least `lines` for `do-everything`. |
| `do_everything_min_cognitive` | 10 | Least `cognitive` for `do-everything`. |
| `do_everything_min_halstead` | 800 | Least `halstead` for `do-everything`. |
| `do_everything_max_nested_share` | 0.5 | Share of Cognitive in nested functions above which it is not `do-everything`. |
| `do_everything_min_weight_percentile` | 98 | Least weight percentile for `do-everything` when percentiles are on. |
| `flat_sequence_min_lines` | 25 | Least `lines` for `flat-sequence`. |
| `flat_sequence_min_halstead` | 350 | Least `halstead` for `flat-sequence`. |
| `flat_sequence_max_cognitive` | 3 | Largest `cognitive` for `flat-sequence`. |
| `flat_sequence_max_scored_rows` | 3 | Largest `scored_rows` for `flat-sequence`. |
| `flat_sequence_table_max_operators` | 1 | Most distinct operators for a table (`Inspect`). |
| `overloaded_module_hard_cognitive` | 10 | Cognitive from which a function is hard. |
| `overloaded_module_inspect_functions` | 5 | Hard functions for `Inspect`. |
| `overloaded_module_act_functions` | 6 | Hard functions for `Act`. |
| `overloaded_module_act_share` | 0.5 | Share of hard functions in the file for `Act`. |
| `overloaded_module_max_top_share` | 0.35 | Largest `top_function_share` of an overloaded file. |
| `shallow_module_min_functions` | 8 | Fewest functions in a shallow file. |
| `shallow_module_min_share` | 0.75 | Least share of thin functions. |
| `shallow_module_max_cognitive_sum` | 3 | Largest Cognitive sum of a shallow file. |
| `shallow_module_thin_max_halstead` | 50 | A thin function has Halstead Volume below this. |
