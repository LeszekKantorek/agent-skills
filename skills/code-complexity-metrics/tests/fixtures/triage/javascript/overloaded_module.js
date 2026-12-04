// triage fixture: overloaded-module (one file holding many complex functions)
function parseHeader(line) {
  const parts = line.split(':');
  const name = (parts[0] || '').trim().toLowerCase();
  if (name === '') {
    throw new Error('missing header name');
  }
  const values = [];
  if (parts.length > 1) {
    for (const raw of parts[1].split(',')) {
      const item = raw.trim();
      if (item === '') {
        continue;
      }
      if (item.startsWith('"')) {
        if (item.endsWith('"') && item.length > 1) {
          values.push(item.slice(1, -1));
        } else {
          throw new Error('unterminated quote in ' + name);
        }
      } else {
        values.push(item);
      }
    }
  }
  return { name, values };
}

function validateRecord(fields, strict) {
  const problems = [];
  const seen = new Set();
  for (const [key, value] of fields) {
    if (seen.has(key)) {
      problems.push('duplicate ' + key);
      continue;
    }
    seen.add(key);
    if (value === '') {
      if (strict || key === 'id') {
        problems.push('empty ' + key);
      }
    } else if (key === 'id') {
      if (!/^\d+$/.test(value)) {
        problems.push('id is not numeric');
      } else if (value.length > 9) {
        problems.push('id is too long');
      }
    } else if (key === 'email' && (!value.includes('@') || value.startsWith('@'))) {
      problems.push('email is malformed');
    }
  }
  return problems;
}

function mergeRecords(base, extra, overwrite) {
  let changed = 0;
  for (const [key, value] of extra) {
    let found = false;
    for (const entry of base) {
      if (entry[0] === key) {
        found = true;
        if (overwrite && entry[1] !== value) {
          entry[1] = value;
          changed += 1;
        } else if (entry[1] === '' && value !== '') {
          entry[1] = value;
          changed += 1;
        }
        break;
      }
    }
    if (!found) {
      base.push([key, value]);
      changed += 1;
    }
  }
  return changed;
}

function summarize(values) {
  if (values.length === 0) {
    return 'empty';
  }
  let lo = values[0];
  let hi = values[0];
  let total = 0;
  let negatives = 0;
  for (const v of values) {
    if (v < lo) {
      lo = v;
    } else if (v > hi) {
      hi = v;
    }
    if (v < 0) {
      negatives += 1;
    }
    total += v;
  }
  let label;
  if (negatives === 0) {
    label = 'positive';
  } else if (negatives === values.length) {
    label = 'negative';
  } else {
    label = 'mixed';
  }
  return values.length + ' values ' + lo + '..' + hi + ' sum ' + total + ' (' + label + ')';
}

function route(method, path, authed) {
  const segments = path.split('/').filter((s) => s !== '');
  if (segments.length === 0) {
    return 200;
  }
  switch (segments[0]) {
    case 'admin':
      if (!authed) {
        return 401;
      } else if (method === 'GET' || method === 'HEAD') {
        return 200;
      } else if (segments.length > 1 && method === 'DELETE') {
        return 204;
      }
      return 405;
    case 'api':
      if (segments.length < 2) {
        return 404;
      } else if (method === 'POST' && !authed) {
        return 401;
      }
      return 200;
    default:
      return 404;
  }
}

function normalizePath(path) {
  const stack = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') {
      continue;
    }
    if (part === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') {
        stack.pop();
      } else if (!path.startsWith('/')) {
        stack.push('..');
      }
    } else {
      stack.push(part);
    }
  }
  const joined = stack.join('/');
  if (path.startsWith('/')) {
    return '/' + joined;
  }
  return joined === '' ? '.' : joined;
}

module.exports = { parseHeader, validateRecord, mergeRecords, summarize, route, normalizePath };
