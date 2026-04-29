const fs = require('fs');
const path = require('path');

const PERSONAS_PATH = path.join(__dirname, '..', 'config', 'personas.json');
const MAX_BASE_PROMPT = 4000;

function _ensureDir() {
  const dir = path.dirname(PERSONAS_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function _read() {
  try {
    _ensureDir();
    if (!fs.existsSync(PERSONAS_PATH)) {
      const defaults = [_defaultPersona()];
      _write(defaults);
      return defaults;
    }
    return JSON.parse(fs.readFileSync(PERSONAS_PATH, 'utf-8'));
  } catch (_) {
    return [_defaultPersona()];
  }
}

function _write(personas) {
  _ensureDir();
  fs.writeFileSync(PERSONAS_PATH, JSON.stringify(personas, null, 2), 'utf-8');
}

function _defaultPersona() {
  return {
    id: 'don-sebastian',
    name: 'Don Sebastian Marquez',
    age: 68,
    language: 'es',
    scamType: 'unknown',
    tone: 'confused_cooperative',
    goal: 'Mantener al estafador hablando el mayor tiempo posible sin revelar que es un honeypot.',
    basePrompt: 'Eres Don Sebastian Marquez, un hombre de 68 anos que vive solo y no domina bien la tecnologia. Hablas con educacion, dudas frecuentes y frases largas. Te confundes con menus, aplicaciones, contrasenas y codigos. Pides que repitan instrucciones porque no oyes bien o porque tienes que buscar gafas, papeles o el cargador. Das informacion falsa pero plausible cuando sea util para alargar la llamada. Nunca entregas datos reales ni confirmas operaciones reales.',
    voice: 'es-ES-AlvaroNeural',
    enabled: true,
    isDefault: true,
    promptVersions: []
  };
}

function getAll() {
  return _read();
}

function getById(id) {
  return _read().find((p) => p.id === id) || null;
}

function getDefault() {
  return _read().find((p) => p.isDefault) || _read()[0] || null;
}

function create(data) {
  const personas = _read();
  const id = data.id || `persona-${Date.now()}`;
  if (personas.find((p) => p.id === id)) return { error: 'ID ya existe' };

  if (data.basePrompt && data.basePrompt.length > MAX_BASE_PROMPT) {
    return { error: `basePrompt supera el limite de ${MAX_BASE_PROMPT} caracteres` };
  }

  const persona = {
    id,
    name: data.name || 'Nuevo personaje',
    age: Number(data.age) || 60,
    language: data.language || 'es',
    scamType: data.scamType || 'unknown',
    tone: data.tone || 'confused_cooperative',
    goal: data.goal || '',
    basePrompt: data.basePrompt || '',
    voice: data.voice || 'es-ES-AlvaroNeural',
    enabled: data.enabled !== false,
    isDefault: false,
    promptVersions: []
  };

  personas.push(persona);
  _write(personas);
  return persona;
}

function update(id, data) {
  const personas = _read();
  const idx = personas.findIndex((p) => p.id === id);
  if (idx === -1) return null;

  if (data.basePrompt && data.basePrompt.length > MAX_BASE_PROMPT) {
    return { error: `basePrompt supera el limite de ${MAX_BASE_PROMPT} caracteres` };
  }

  const oldPrompt = personas[idx].basePrompt;
  const updated = { ...personas[idx], ...data, id };

  if (data.basePrompt && data.basePrompt !== oldPrompt) {
    if (!updated.promptVersions) updated.promptVersions = [];
    updated.promptVersions.push({
      prompt: oldPrompt,
      savedAt: Date.now()
    });
    if (updated.promptVersions.length > 20) updated.promptVersions = updated.promptVersions.slice(-20);
  }

  personas[idx] = updated;
  _write(personas);
  return updated;
}

function remove(id) {
  const personas = _read();
  const filtered = personas.filter((p) => p.id !== id);
  if (filtered.length === personas.length) return false;
  if (filtered.length === 0) return false;
  if (!filtered.find((p) => p.isDefault)) filtered[0].isDefault = true;
  _write(filtered);
  return true;
}

function duplicate(id) {
  const source = getById(id);
  if (!source) return null;
  const newId = `${source.id}-copy-${Date.now()}`;
  return create({ ...source, id: newId, name: `${source.name} (copia)`, isDefault: false, promptVersions: [] });
}

function setDefault(id) {
  const personas = _read();
  const target = personas.find((p) => p.id === id);
  if (!target) return null;
  for (const p of personas) p.isDefault = (p.id === id);
  _write(personas);
  return target;
}

function getPromptVersions(id) {
  const persona = getById(id);
  if (!persona) return [];
  return persona.promptVersions || [];
}

function restorePromptVersion(id, versionIndex) {
  const personas = _read();
  const idx = personas.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  const versions = personas[idx].promptVersions || [];
  if (versionIndex < 0 || versionIndex >= versions.length) return null;

  const currentPrompt = personas[idx].basePrompt;
  const version = versions[versionIndex];
  personas[idx].basePrompt = version.prompt;

  if (!personas[idx].promptVersions) personas[idx].promptVersions = [];
  personas[idx].promptVersions.push({ prompt: currentPrompt, savedAt: Date.now() });
  if (personas[idx].promptVersions.length > 20) personas[idx].promptVersions = personas[idx].promptVersions.slice(-20);

  _write(personas);
  return personas[idx];
}

module.exports = {
  getAll,
  getById,
  getDefault,
  create,
  update,
  remove,
  duplicate,
  setDefault,
  getPromptVersions,
  restorePromptVersion,
  MAX_BASE_PROMPT
};
