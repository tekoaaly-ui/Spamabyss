const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = path.join(__dirname, '..', 'config', 'settings.json');

function _ensureDir() {
  const dir = path.dirname(SETTINGS_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function _read() {
  try {
    _ensureDir();
    if (!fs.existsSync(SETTINGS_PATH)) {
      const defaults = _defaults();
      _write(defaults);
      return defaults;
    }
    return { ..._defaults(), ...JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) };
  } catch (_) {
    return _defaults();
  }
}

function _write(settings) {
  _ensureDir();
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf-8');
}

function _defaults() {
  return {
    openrouterModel: 'google/gemma-4-31b-it:free',
    scamConfidenceThreshold: 0.70,
    ttsVoiceFallback: 'es-ES-AlvaroNeural',
    demoModeEnabled: true
  };
}

function get() {
  return _read();
}

function update(data) {
  const current = _read();
  const allowed = ['openrouterModel', 'scamConfidenceThreshold', 'ttsVoiceFallback', 'demoModeEnabled'];
  for (const key of allowed) {
    if (data[key] !== undefined) current[key] = data[key];
  }
  _write(current);
  return current;
}

module.exports = { get, update };
