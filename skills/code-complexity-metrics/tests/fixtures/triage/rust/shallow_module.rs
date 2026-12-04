// triage fixture: shallow-module (thin pass-through functions that add little behavior)
use std::collections::HashMap;

pub struct Registry {
    inner: HashMap<String, String>,
}

impl Registry {
    pub fn new() -> Self {
        Registry { inner: HashMap::new() }
    }

    pub fn size(&self) -> usize {
        self.inner.len()
    }

    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }

    pub fn get(&self, key: &str) -> Option<&String> {
        self.inner.get(key)
    }

    pub fn put(&mut self, key: String, value: String) -> Option<String> {
        self.inner.insert(key, value)
    }

    pub fn remove(&mut self, key: &str) -> Option<String> {
        self.inner.remove(key)
    }

    pub fn contains(&self, key: &str) -> bool {
        self.inner.contains_key(key)
    }

    pub fn clear(&mut self) {
        self.inner.clear()
    }

    pub fn keys(&self) -> Vec<&String> {
        self.inner.keys().collect()
    }
}

pub fn registry_size(r: &Registry) -> usize {
    r.size()
}

pub fn registry_is_empty(r: &Registry) -> bool {
    r.is_empty()
}

pub fn registry_get<'a>(r: &'a Registry, key: &str) -> Option<&'a String> {
    r.get(key)
}

pub fn registry_put(r: &mut Registry, key: String, value: String) -> Option<String> {
    r.put(key, value)
}

pub fn registry_clear(r: &mut Registry) {
    r.clear()
}
