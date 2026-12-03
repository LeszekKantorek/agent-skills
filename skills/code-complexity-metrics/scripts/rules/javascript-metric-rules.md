# JavaScript metric rules

Rules version: **3.3**.

The [generic metric rules](generic-metric-rules.md) define shared scoring, ownership, and table notation. This document specifies JavaScript syntax mappings and exceptions.

Apply the shared [recursive composition rules](generic-metric-rules.md#recursive-composition) at arbitrary nesting depth. These mappings classify syntax wherever it occurs; examples do not define a whitelist of combinations.

The JavaScript analyzer builds Analyze AST from the parser tree, preserving node types, child roles, relevant tokens, and original source locations. The Cognitive pass records local contributions in `score.cognitive`. [Shared analysis contract](generic-metric-rules.md#analysis-structure-and-responsibilities)

The JavaScript analyzer determines function ownership and records diagnostics. Shared aggregation sums the assigned scores without interpreting JavaScript syntax.

Calls and constructor calls include their receivers, computed targets, and argument expressions. Apply ordinary rules recursively to those children, including nested calls, selections, and function values. A call contributes no Cognitive depth. Nested functions increase depth under the shared rules.

Function declarations, function expressions, methods, and arrow functions are functions under the generic ownership rules.

## Function ownership

The generic ownership rules produce records only for `process`, `calculate`, and `refresh` in this example:

```javascript
function process() {              // outer: separate result
    function validate() {         // nested function: part of process
        function check() {}       // another level: still part of process
    }

    const save = () => {};        // nested closure: part of process
    validate();                   // call; do not count the validate body again
}

function calculate() {}           // separate outer
const refresh = () => {};         // arrow outside another function: separate result
```

## Function names

* Names have no module or file prefix; the file is in the location. Segments are joined with `.`.
* A class declaration or named class expression adds its name. An unnamed class expression or object literal adds the name it is bound to by a variable declarator, property, class field or assignment, for example `obj.method` or `exports.api.call`. An unbound object or class adds no segment: `use({ option() {} })` reports `option`.
* Methods, static methods and private methods use their written key: `Worker.run`, `Worker.create`, `Worker.#secret`. A string key that is an identifier name or an integer loses its quotes (`'ok'() {}` gives `o.ok`). Any other string or numeric key is bracketed and quoted so that it stays one segment: `'a.b'() {}` gives `o.['a.b']`, `1.5() {}` gives `o.[1.5]`, and a key containing `'` or `\` is written as a JSON string (`o.["it's"]`). Keys use the string value, so `'it\'s'` and `"it's"` give the same name. Getters and setters are `Class.get size` and `Class.set size`; a filter segment `size` matches both.
* A function declaration or named function expression uses its own name, also when it is bound: `named: function inner() {}` gives `obj.inner`.
* An unnamed function expression or arrow function uses its binding: a variable (`const save = () => {}` gives `save`), a property (`obj.prop`), a class field (`Worker.handler`) or the target of `=`, `||=`, `&&=` or `??=` made of identifiers (`Worker.prototype.extra`). Other compound assignments such as `+=` do not bind. A leading `this` is dropped from an assignment target: `class Outer { static { this.x = () => 1; } }` gives `Outer.x`, and a top-level `this.t = () => 1` gives `t`. Parentheses around the value keep its binding: `const w = (() => 1)` gives `w`.
* Callbacks, unnamed IIFEs, `export default function () {}` and computed keys such as `['computed' + 1]() {}` are anonymous, for example `(anonymous@15:16)` or `Worker.(anonymous@9:3)`.

## Cognitive Complexity

### Language constructs

Apply the [generic Cognitive rules](generic-metric-rules.md#cognitive-complexity) to these JavaScript constructs.

* `if` and `else if` are conditions. `?:` is a conditional expression.
* `for`, `for-in`, `for-of`, `while`, and `do-while` are loops.
* `switch` is a selection. `case` and `default` are branch labels.
* `catch` is an exception handler.

Labeled jumps use `break label` or `continue label`.

JavaScript-specific exclusions and reference totals are defined below:

| Rule | Description | Example | Point |
| --- | --- | --- | ---: |
| Try and finally | Try and finally add no points and do not increase nesting depth. | `try {} finally {}` | 0 |
| Optional chaining | Optional chaining adds no points. | `value?.field` | 0 |
| Nullish coalescing | Nullish coalescing is outside logical AND/OR sequences. | `a ?? b` | 0 |
| Condition-header total | An if whose condition contains a ternary | `function f(a, b, c) { if (a ? b : c) {} }` | 2 |
| Condition-body total | An if whose body contains a ternary in a call | `function f(a, b, c) { if (a) { use(b ? c : a); } }` | 3 |

Examples:

```javascript
function condition(a, b, c) {
    if (a ? b : c) {}    // +1: if; +1: ternary in the condition at the same depth
}
// Cognitive: 2

function body(a, b, c) {
    if (a) {            // +1: if
        use(b ? c : a); // +2: ternary in the if body; the use call adds 0
    }
}
// Cognitive: 3
```

### Suspension, temporary name environments, and debugging

`yield`, `yield*`, `with`, and `debugger` add no Cognitive points or depth of their own. Visit their children under the ordinary rules.

## Halstead Volume

Use the [shared Halstead rules](generic-metric-rules.md#halstead-volume) and classify the following JavaScript syntax by its AST role.

| Construct | Classification |
| --- | --- |
| Declarations and patterns | Count `let`, `const`, `var`, and `using`. Count `=` once for an initializer or default. Visit binding identifiers and written property keys. Count rest and spread as distinct operators. Pattern delimiters and key separators add no occurrences. |
| Calls and access | Count `call` for ordinary calls and tagged templates, `member_access` for property access, and `index` for bracket access. Use `new` and `import` for constructor expressions and dynamic imports. Each written `?.` adds `optional_chain` in addition to the operation it guards. |
| Operators and control flow | Count written arithmetic, comparison, logical, assignment, update, and other operators recognized by the parser. Separate unary sign operators from binary addition and subtraction. A ternary expression contributes one `conditional` operator. |
| Functions | For a nested function, count the function declaration or arrow operator and visit its header and body. Count a written `async` and a generator's declaration marker. For the outer, visit its parameters and body only. Its `function` keyword, arrow operator, `async`, generator marker, accessor keyword, and name add no occurrences. A computed method name and decorators run in the surrounding scope and belong to no outer. |
| Identifiers and literals | Count identifiers and labels. Count each number, Boolean, `null`, string, and regular expression as an operand with its exact spelling. |
| Templates | A template without substitutions is one operand. An interpolated template contributes one `template_literal` operator, one operand for each nonempty text chunk between substitutions, and the ordinary contributions of each substitution expression. Keep escape spellings in their containing chunk. |

For the body `const total = price + 2; return send(total);`, the five operators are `const`, `=`, `+`, `return`, and `call`. The five operands contain four distinct keys because `total` appears twice. The resulting Volume is `10 × log₂(9)`, about 31.70. In `function calculate(price) { … }` the parameter adds one more `price` operand, so the outer's Volume is `11 × log₂(9)`, about 34.87.

In `function withDefault(a, f = (x) => x + 1) { return f(a); }` the outer counts `a`, `f`, the default's `=`, and the whole arrow (its operator, parameter `x` and body), exactly as a `const f = (x) => x + 1;` in its body would, except for `const`.
