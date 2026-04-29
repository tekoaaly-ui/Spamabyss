const fs = require('fs');
const path = require('path');

const LOG_PATH = path.join(__dirname, '..', 'config', 'security-log.json');
const MAX_ENTRIES = 200;

function _ensureDir() {
  const dir = path.dirname(LOG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function _read() {
  try {
    if (!fs.existsSync(LOG_PATH)) return [];
    return JSON.parse(fs.readFileSync(LOG_PATH, 'utf-8'));
  } catch (_) {
    return [];
  }
}

function _write(entries) {
  _ensureDir();
  if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  fs.writeFileSync(LOG_PATH, JSON.stringify(entries, null, 2), 'utf-8');
}

function logEvent(event, meta = {}) {
  const entries = _read();
  entries.push({
    timestamp: Date.now(),
    event,
    ...meta
  });
  _write(entries);
}

function getRecent(count = 50) {
  const entries = _read();
  return entries.slice(-count).reverse();
}

module.exports = { logEvent, getRecent };
