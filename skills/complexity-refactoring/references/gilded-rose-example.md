# Example: Gilded Rose `updateQuality`

A finished refactoring with its balance. The code is the JavaScript Gilded Rose kata by Emily Bache, under the MIT License. See [Third-party notices](THIRD_PARTY.md).

## Setting

* The target is `Shop.updateQuality`. It was `Act` with `deep-nesting`, `do-everything` and `repetition`.
* The scope was the one file, measured before and after as two separate scopes.
* Percentiles were off, so this is a demonstration only. A real scope is larger.
* Behavior was checked against a hand-written model of the original rules. The kata's tests were not run.
* A real task needs the project's own tests, run before and after the change.

## Measurement

Each file was measured as its own scope with the analyzer of the `code-complexity-metrics` skill:

```sh
node measure.mjs --path before/gilded_rose.js --triage --sort triage --format markdown
node measure.mjs --path after/gilded_rose.js --triage --sort triage --format markdown
```

Both runs exited with 0. Percentiles were off in both: 3 and 9 functions, below 40.

## Before

The loop body writes the same `quality` test four times, at different depths. The deepest sit five levels down.

```javascript
if (this.items[i].sellIn < 11) {
  if (this.items[i].quality < 50) {
    this.items[i].quality = this.items[i].quality + 1;
```

| Function | Cognitive | Halstead Volume | Situations | Verdict |
| --- | ---: | ---: | --- | --- |
| `Shop.updateQuality` | 69 | 1649.75 | `deep-nesting`, `do-everything`, `repetition` | `Act` |
| `Item.constructor` | 0 | 46.53 | none | `OK` |
| `Shop.constructor` | 0 | 14.00 | none | `OK` |

The file was `OK`: 3 functions, Cognitive sum 69, Halstead sum 1710.28.

## Choice of fix

The trial fixed three situations in one change. It predates the one-situation rule of the skill.

* The metric to lower was the Cognitive of `updateQuality`, the nesting points above all.
* `deep-nesting` named guard clauses and a lookup on the kind. `do-everything` named one function per kind.
* "Leave it alone when" did not apply. Every item kind had its own rules in one body.
* Constants named the item names and the limit 50. Two helpers held the repeated tests.

## After

One function per kind, and a lookup that picks it. `updateQuality` kept its name and signature.

```javascript
function updateBackstagePasses(item) {
  if (item.quality < MAX_QUALITY) {
    item.quality += 1;
    if (item.sellIn < 11) increaseQuality(item);
    if (item.sellIn < 6) increaseQuality(item);
  }
  item.sellIn -= 1;
  if (item.sellIn < 0) item.quality = 0;
}

const updaters = new Map([
  [AGED_BRIE, updateAgedBrie],
  [BACKSTAGE_PASSES, updateBackstagePasses],
  [SULFURAS, updateSulfuras],
]);
```

| Function | Cognitive | Halstead Volume | Situations | Verdict |
| --- | ---: | ---: | --- | --- |
| `updateBackstagePasses` | 6 | 184.00 | none | `OK` |
| `increaseQuality` | 1 | 36.00 | none | `OK` |
| `decreaseQuality` | 1 | 36.00 | none | `OK` |
| `updateAgedBrie` | 1 | 59.79 | none | `OK` |
| `updateOrdinaryItem` | 1 | 59.79 | none | `OK` |
| `Shop.updateQuality` | 1 | 83.76 | none | `OK` |
| `Item.constructor` | 0 | 46.53 | none | `OK` |
| `updateSulfuras` | 0 | 0.00 | none | `OK` |
| `Shop.constructor` | 0 | 14.00 | none | `OK` |

The file stayed `OK`: Cognitive sum 11, Halstead sum 519.88.

## Balance

| Measure | Before | After |
| --- | ---: | ---: |
| Functions | 3 | 9 |
| `Act`, `Inspect`, `OK` functions | 1, 0, 2 | 0, 0, 9 |
| Cognitive sum | 69 | 11 |
| Halstead sum | 1710.28 | 519.88 |
| Largest Cognitive | 69 | 6 |
| Largest Halstead | 1649.75 | 184.00 |

* **Fell:** the target verdict from `Act` to `OK`. The largest Cognitive from 69 to 6. The Cognitive sum from 69 to 11. The Halstead sum from 1710.28 to 519.88.
* **Rose:** the function count from 3 to 9. No sum rose.
* **Moved:** no. No new function is `Act` or `Inspect`, and both sums fell.

The Cognitive sum fell because the nesting surcharge is gone. The Halstead sum fell because constants and helpers name each repeated test once.
