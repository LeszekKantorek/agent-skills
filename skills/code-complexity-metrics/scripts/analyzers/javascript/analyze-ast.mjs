import {createAnalyzeNode, outerId} from '../contracts.mjs';

// These are the visible named node types in the pinned JavaScript grammar which
// the scoring profile can classify. Wrappers retain all children and fields.
const supported = new Set([
  'identifier', 'hash_bang_line', 'html_character_reference', 'string_fragment', 'optional_chain',
  'escape_sequence', 'comment', 'regex_pattern', 'regex_flags', 'number',
  'private_property_identifier', 'this', 'super', 'true', 'false', 'null', 'undefined',
  'html_comment', 'program', 'export_statement', 'namespace_export', 'export_clause',
  'export_specifier', 'import', 'import_statement', 'import_clause', 'namespace_import',
  'named_imports', 'import_specifier', 'import_attribute', 'expression_statement',
  'variable_declaration', 'lexical_declaration', 'using_declaration', 'variable_declarator',
  'statement_block', 'else_clause', 'if_statement', 'switch_statement', 'for_statement',
  'for_in_statement', 'while_statement', 'do_statement', 'try_statement', 'break_statement',
  'continue_statement', 'return_statement', 'throw_statement', 'empty_statement',
  'labeled_statement', 'switch_body', 'switch_case', 'switch_default', 'catch_clause',
  'finally_clause', 'parenthesized_expression', 'object', 'object_pattern', 'assignment_pattern',
  'object_assignment_pattern', 'array', 'array_pattern', 'string', 'class', 'class_declaration',
  'class_heritage', 'function_expression', 'function_declaration', 'generator_function',
  'generator_function_declaration', 'arrow_function', 'call_expression', 'new_expression',
  'await_expression', 'yield_expression', 'with_statement', 'debugger_statement',
  'member_expression', 'subscript_expression', 'assignment_expression',
  'augmented_assignment_expression', 'spread_element', 'ternary_expression', 'binary_expression',
  'unary_expression', 'update_expression', 'sequence_expression', 'template_string',
  'template_substitution', 'regex', 'meta_property', 'arguments', 'class_body', 'field_definition',
  'formal_parameters', 'class_static_block', 'rest_pattern', 'method_definition', 'pair',
  'pair_pattern', 'computed_property_name', 'property_identifier', 'shorthand_property_identifier',
  'shorthand_property_identifier_pattern', 'statement_identifier',
]);
const functions = new Set(['function_expression','function_declaration','generator_function','generator_function_declaration','arrow_function','method_definition']);
const annotationSensitiveTypes = new Set([
  'string', 'template_string', 'regex', 'comment', 'html_comment',
  'jsx_text', 'jsx_element', 'jsx_self_closing_element',
]);

export function prepare(parsedTree, source, fileId) {
  if (!parsedTree?.rootNode) throw new TypeError('Expected a parsed JavaScript tree');
  const root = parsedTree.rootNode;
  const {starts, ends, range} = sourceLocations(source);
  const {tree, issues, comments, unsafe} = copySyntax(root, range);
  const {functions, ownerByNode} = findOuters(tree, source, fileId);
  const diagnostics = buildDiagnostics(issues, ownerByNode, fileId, range);
  const presentation = buildPresentation(starts, ends, comments, unsafe, root.hasError);
  return {tree, functions, ownerByNode, diagnostics, presentation, halsteadOccurrences: [], cognitiveIncrements: [], treeFacts: new Map()};
}

function sourceLocations(source) {
  // ECMAScript recognizes CR, LF, LS and PS; CRLF is one terminator.
  const starts = [0], ends = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const isLineTerminator = ch === '\r' || ch === '\n' || ch === '\u2028' || ch === '\u2029';
    if (isLineTerminator) {
      ends.push(i);
      if (ch === '\r' && source[i + 1] === '\n') i++;
      starts.push(i + 1);
    }
  }
  ends.push(source.length);
  const position = index => {
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) { const mid = (lo + hi) >>> 1; if (starts[mid] <= index) lo = mid; else hi = mid; }
    return {row: lo, column: index - starts[lo]};
  };
  const range = (startIndex, endIndex) => ({startIndex, endIndex, startPosition: position(startIndex), endPosition: position(endIndex)});
  return {starts, ends, range};
}

function copySyntax(root, range) {
  const comments = [], unsafe = [], issues = [];
  function copy(n, field = null, parent = null) {
    const loc = range(n.startIndex, n.endIndex);
    const node = createAnalyzeNode({type:n.type, field, isNamed:n.isNamed, ...loc});
    const isCommentNode = n.type === 'comment' || n.type === 'html_comment';
    if (isCommentNode) comments.push(loc);
    const protectFromAnnotation = annotationSensitiveTypes.has(n.type);
    if (protectFromAnnotation) unsafe.push(loc);
    const isParseError = n.type === 'ERROR' || n.isMissing;
    if (isParseError) {
      // A delimiter can alter the recovered nesting despite a later semicolon.
      // Only leaf tokens incapable of opening or closing a structural boundary
      // are evidence that this error remained inside the declaration.
      const isLocalDeclarationError = n.type === 'ERROR' && parent?.type === 'variable_declarator' &&
        n.childCount > 0 &&
        n.children.every(c => !c.isNamed && c.childCount === 0 && !c.isMissing && !/[()[\]{}]/u.test(c.type)) &&
        parent.parent?.children.some(c => c.type === ';' && !c.isMissing);
      issues.push({node, category:'parse', code:'javascript-parse-error', message:'JavaScript syntax could not be parsed completely.', local:isLocalDeclarationError});
    }
    else if (n.isNamed && !supported.has(n.type)) {
      issues.push({node, category:'unsupported', code:'javascript-unsupported-syntax', message:`JavaScript syntax ${n.type} is not classified by the scoring profile.`, complete:!n.hasError});
    }
    for (let i = 0; i < n.childCount; i++) node.children.push(copy(n.child(i), n.fieldNameForChild(i), n));
    return node;
  }
  const tree = copy(root);
  return {tree, issues, comments, unsafe};
}

const anonymous = node => `(anonymous@${node.startPosition.row + 1}:${node.startPosition.column + 1})`;
const memberPathTypes = new Set(['identifier', 'property_identifier', 'private_property_identifier', 'this']);
const logicalAssignments = new Set(['||=', '&&=', '??=']);
const plainKey = /^(?:[\p{L}_$][\p{L}\p{N}_$]*|\d+)$/u;
const singleEscapes = {b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', 0: '\0'};

// The text of a code point written in an escape. A value above U+10FFFF is not a
// character, so the escape stays as written and the name remains defined. A lone
// surrogate is kept: JSON shows it as �, but CSV and Markdown are UTF-8 and
// show it as U+FFFD.
const codePointText = (code, written) => code <= 0x10FFFF ? String.fromCodePoint(code) : written;

// The character value of one string literal escape sequence.
function unescape(sequence) {
  const body = sequence.slice(1);
  if (/^[xu]/.test(body)) return codePointText(parseInt(body.slice(1).replace(/[{}]/g, ''), 16), sequence);
  if (/^(?:\r\n|[\r\n\u2028\u2029])$/.test(body)) return '';
  // Legacy octal escapes such as \101; \8 and \9 are the digits themselves.
  if (/^[0-7]{1,3}$/.test(body)) return String.fromCharCode(parseInt(body, 8));
  return singleEscapes[body] ?? body;
}

// Identifier names may contain \uXXXX or \u{\u2026} escapes; equal names compare equal.
const decodeIdentifier = name => name.replace(/\\u(?:\{([0-9a-fA-F]+)\}|([0-9a-fA-F]{4}))/g,
  (written, braced, plain) => codePointText(parseInt(braced ?? plain, 16), written));

function nameReader(source) {
  const text = node => source.slice(node.startIndex, node.endIndex);
  const identifier = node => decodeIdentifier(text(node));
  const field = (node, name) => node.children.find(c => c.field === name);
  // A written property key; computed keys have no static name. Keys other than
  // identifier names and integers are bracketed and quoted, e.g. ['a.b'] or
  // [1.5], so that they remain one name segment.
  // One part of a string literal: a fragment, an escape or a delimiter.
  function stringPart(part) {
    if (part.type === 'string_fragment') return text(part);
    return part.type === 'escape_sequence' ? unescape(text(part)) : '';
  }
  // The written value of a key: string contents with escapes decoded.
  function keyValue(key) {
    if (key.type === 'string') return key.children.map(stringPart).join('');
    return key.type === 'number' ? text(key) : identifier(key);
  }
  function keyName(key) {
    if (!key || key.type === 'computed_property_name') return null;
    if (key.type === 'private_property_identifier') return identifier(key);
    const value = keyValue(key);
    if (plainKey.test(value)) return value;
    if (key.type === 'number') return `[${value}]`;
    // Equal key values give equal names, however the literal was written.
    return /['\\]/.test(value) ? `[${JSON.stringify(value)}]` : `['${value}']`;
  }
  // `a.b.c = …` names its value; computed or call targets do not. A leading
  // `this` is dropped: `this.x = …` names `x` within the enclosing scope.
  function memberPath(node) {
    if (memberPathTypes.has(node.type)) return [identifier(node)];
    if (node.type !== 'member_expression') return null;
    const object = memberPath(field(node, 'object')), property = field(node, 'property');
    return object === null || !property ? null : [...object, identifier(property)];
  }
  function assignmentTarget(left) {
    const path = memberPath(left);
    if (path?.[0] === 'this') path.shift();
    return path?.length ? path.join('.') : null;
  }
  // The name a value receives from its declaration, property, field or
  // assignment. `site` is the value itself or its outermost parentheses.
  function bindingName({node, parent}) {
    if (node.field === 'value' && parent?.type === 'variable_declarator') {
      const name = field(parent, 'name');
      return name?.type === 'identifier' ? identifier(name) : null;
    }
    if (node.field === 'value' && parent?.type === 'pair') return keyName(field(parent, 'key'));
    if (node.field === 'value' && parent?.type === 'field_definition') return keyName(field(parent, 'property'));
    const isAssignment = parent?.type === 'assignment_expression' ||
      (parent?.type === 'augmented_assignment_expression' && logicalAssignments.has(field(parent, 'operator')?.type));
    if (node.field === 'right' && isAssignment) return assignmentTarget(field(parent, 'left'));
    return null;
  }
  function functionName(node, site) {
    if (node.type === 'method_definition') {
      const name = keyName(field(node, 'name'));
      if (name === null) return anonymous(node);
      const accessor = node.children.find(c => !c.isNamed && (c.type === 'get' || c.type === 'set'));
      return accessor ? `${accessor.type} ${name}` : name;
    }
    const own = field(node, 'name');
    if (own) return identifier(own);
    return bindingName(site) ?? anonymous(node);
  }
  // Classes and object literals outside functions qualify their members. An
  // unnamed object or class adds no segment.
  function scopeName(node, site) {
    if (node.type === 'class_declaration' || node.type === 'class') {
      const own = field(node, 'name');
      return own ? identifier(own) : bindingName(site);
    }
    return node.type === 'object' ? bindingName(site) : null;
  }
  return {functionName, scopeName};
}

function findOuters(tree, source, fileId) {
  const records = [], ownerByNode = new Map();
  const {functionName, scopeName} = nameReader(source);
  function assign(node, owner = null, site = {node, parent: null}, scope = []) {
    const enclosing = owner;
    const isOuterFunction = functions.has(node.type) && owner === null;
    if (isOuterFunction) {
      owner = outerId(fileId, records.length);
      records.push({id:owner, name:[...scope, functionName(node, site)].join('.'), root:node});
    }
    const segment = owner === null ? scopeName(node, site) : null;
    const childScope = segment === null ? scope : [...scope, segment];
    ownerByNode.set(node, owner);
    for (const child of node.children) {
      // Computed names execute in the definition's surrounding context. This
      // also applies to functions appearing within the name itself.
      const usesEnclosingOwner = node.type === 'method_definition' &&
        ((child.field === 'name' && child.type === 'computed_property_name') || child.field === 'decorator');
      const childOwner = usesEnclosingOwner ? enclosing : owner;
      // Parentheses keep the binding of the value they enclose.
      const childSite = node.type === 'parenthesized_expression' && child.isNamed ? site : {node: child, parent: node};
      assign(child, childOwner, childSite, childScope);
    }
  }
  assign(tree);
  return {functions:records, ownerByNode};
}

function buildDiagnostics(issues, ownerByNode, fileId, range) {
  const diagnostics = [];
  for (const {node, category, code, message, local, complete} of issues) {
    const owners = new Set([ownerByNode.get(node)]);
    // An unclassified or recovered region can affect every discovered outer in
    // that region. A sibling outside it does not inherit the diagnostic.
    function collectOwners(n) { owners.add(ownerByNode.get(n)); for (const c of n.children) collectOwners(c); }
    collectOwners(node);
    for (const owner of owners) diagnostics.push({code,category,message,fileId,range:range(node.startIndex,node.endIndex),owner,affectedMetrics:['cognitive','halstead'],affectsFunctionDiscovery:owner === null || (category === 'unsupported' ? !complete : !local)});
  }
  return diagnostics;
}

function buildPresentation(starts, ends, comments, unsafe, hasError) {
  const sorted = values => values.sort((a,b) => a.startIndex-b.startIndex || a.endIndex-b.endIndex);
  sorted(comments); sorted(unsafe);
  const lineAnnotations = [];
  let cursor = 0, furthest = -1;
  for (let row=0; row<starts.length; row++) {
    const end=ends[row];
    while(cursor<unsafe.length && unsafe[cursor].startIndex<end) furthest=Math.max(furthest,unsafe[cursor++].endIndex);
    lineAnnotations.push({row,contentEndIndex:end,endIndex:furthest>end || hasError ? null : end});
  }
  return {comments:hasError ? [] : comments,unsafeCommentRanges:unsafe,lineAnnotations};
}




