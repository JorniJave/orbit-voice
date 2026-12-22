'use strict';

const fs = require('fs');
const path = require('path');

let cache = null;

function loadMap() {
  if (cache) return cache;
  const p = path.join(__dirname, 'emojis.json');
  try {
    cache = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    cache = { emojis: {} };
  }
  return cache;
}

function e(name, fallback) {
  const row = loadMap().emojis?.[name];
  if (row?.id) return { id: row.id, name: row.name || name };
  return fallback || undefined;
}

function mention(name, fallback = '') {
  const row = loadMap().emojis?.[name];
  if (row?.id) return `<:${row.name || name}:${row.id}>`;
  return fallback;
}

module.exports = { e, mention, loadMap };
