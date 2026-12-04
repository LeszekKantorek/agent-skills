// triage fixture: shallow-module (thin pass-through functions that add little behavior)
const store = require('./store');

function registrySize(registry) {
  return store.size(registry);
}

function registryIsEmpty(registry) {
  return store.isEmpty(registry);
}

function registryGet(registry, key) {
  return store.get(registry, key);
}

function registryPut(registry, key, value) {
  return store.put(registry, key, value);
}

function registryRemove(registry, key) {
  return store.remove(registry, key);
}

function registryHas(registry, key) {
  return store.has(registry, key);
}

function registryClear(registry) {
  return store.clear(registry);
}

function registryKeys(registry) {
  return store.keys(registry);
}

function registryValues(registry) {
  return store.values(registry);
}

function registryEntries(registry) {
  return store.entries(registry);
}

module.exports = {
  registrySize, registryIsEmpty, registryGet, registryPut, registryRemove,
  registryHas, registryClear, registryKeys, registryValues, registryEntries,
};
