// triage fixture: overloaded-module (one file holding many complex functions)
pub fn parse_header(line: &str) -> Result<(String, Vec<String>), String> {
    let mut parts = line.split(':');
    let name = match parts.next() {
        Some(n) if !n.trim().is_empty() => n.trim().to_lowercase(),
        _ => return Err("missing header name".to_string()),
    };
    let mut values = Vec::new();
    if let Some(rest) = parts.next() {
        for raw in rest.split(',') {
            let item = raw.trim();
            if item.is_empty() {
                continue;
            }
            if item.starts_with('"') {
                if item.ends_with('"') && item.len() > 1 {
                    values.push(item[1..item.len() - 1].to_string());
                } else {
                    return Err(format!("unterminated quote in {}", name));
                }
            } else {
                values.push(item.to_string());
            }
        }
    }
    Ok((name, values))
}

pub fn validate_record(fields: &[(String, String)], strict: bool) -> Vec<String> {
    let mut problems = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for (key, value) in fields {
        if seen.contains(&key.as_str()) {
            problems.push(format!("duplicate {}", key));
            continue;
        }
        seen.push(key.as_str());
        if value.is_empty() {
            if strict || key == "id" {
                problems.push(format!("empty {}", key));
            }
        } else if key == "id" {
            if !value.chars().all(|c| c.is_ascii_digit()) {
                problems.push("id is not numeric".to_string());
            } else if value.len() > 9 {
                problems.push("id is too long".to_string());
            }
        } else if key == "email" && (!value.contains('@') || value.starts_with('@')) {
            problems.push("email is malformed".to_string());
        }
    }
    problems
}

pub fn merge_records(base: &mut Vec<(String, String)>, extra: &[(String, String)], overwrite: bool) -> usize {
    let mut changed = 0;
    for (key, value) in extra {
        let mut found = false;
        for entry in base.iter_mut() {
            if entry.0 == *key {
                found = true;
                if overwrite && entry.1 != *value {
                    entry.1 = value.clone();
                    changed += 1;
                } else if entry.1.is_empty() && !value.is_empty() {
                    entry.1 = value.clone();
                    changed += 1;
                }
                break;
            }
        }
        if !found {
            base.push((key.clone(), value.clone()));
            changed += 1;
        }
    }
    changed
}

pub fn summarize(values: &[i64]) -> String {
    if values.is_empty() {
        return "empty".to_string();
    }
    let mut lo = values[0];
    let mut hi = values[0];
    let mut total = 0;
    let mut negatives = 0;
    for &v in values {
        if v < lo {
            lo = v;
        } else if v > hi {
            hi = v;
        }
        if v < 0 {
            negatives += 1;
        }
        total += v;
    }
    let label = if negatives == 0 {
        "positive"
    } else if negatives == values.len() {
        "negative"
    } else {
        "mixed"
    };
    format!("{} values {}..{} sum {} ({})", values.len(), lo, hi, total, label)
}

pub fn route(method: &str, path: &str, authed: bool) -> u16 {
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    match segments.first() {
        None => 200,
        Some(&"admin") => {
            if !authed {
                401
            } else if method == "GET" || method == "HEAD" {
                200
            } else if segments.len() > 1 && method == "DELETE" {
                204
            } else {
                405
            }
        }
        Some(&"api") => {
            if segments.len() < 2 {
                404
            } else if method == "POST" && !authed {
                401
            } else {
                200
            }
        }
        Some(_) => 404,
    }
}

pub fn normalize_path(path: &str) -> String {
    let mut stack: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if !stack.is_empty() && stack[stack.len() - 1] != ".." {
                    stack.pop();
                } else if !path.starts_with('/') {
                    stack.push("..");
                }
            }
            other => stack.push(other),
        }
    }
    let joined = stack.join("/");
    if path.starts_with('/') {
        format!("/{}", joined)
    } else if joined.is_empty() {
        ".".to_string()
    } else {
        joined
    }
}
