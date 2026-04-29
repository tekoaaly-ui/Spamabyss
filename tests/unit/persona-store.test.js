const assert = require('assert');
const path = require('path');
const fs = require('fs');

const ORIGINAL_PERSONAS_PATH = path.join(__dirname, '..', '..', 'config', 'personas.json');
const TEST_PERSONAS_PATH = path.join(__dirname, 'test-personas.json');

const personaStore = require('../../detector/persona-store');

let backupData = null;

function setup() {
  if (fs.existsSync(ORIGINAL_PERSONAS_PATH)) {
    backupData = fs.readFileSync(ORIGINAL_PERSONAS_PATH, 'utf-8');
  }
}

function teardown() {
  if (backupData !== null) {
    fs.writeFileSync(ORIGINAL_PERSONAS_PATH, backupData, 'utf-8');
  }
}

function testGetAll() {
  const personas = personaStore.getAll();
  assert.ok(Array.isArray(personas), 'getAll should return array');
  assert.ok(personas.length > 0, 'should have at least one default persona');
  assert.ok(personas[0].id, 'persona should have id');
  assert.ok(personas[0].name, 'persona should have name');
  console.log('  testGetAll passed');
}

function testGetById() {
  const personas = personaStore.getAll();
  const first = personas[0];
  const found = personaStore.getById(first.id);
  assert.strictEqual(found.id, first.id);
  assert.strictEqual(personaStore.getById('nonexistent'), null);
  console.log('  testGetById passed');
}

function testGetDefault() {
  const def = personaStore.getDefault();
  assert.ok(def, 'should have a default persona');
  assert.strictEqual(def.isDefault, true);
  console.log('  testGetDefault passed');
}

function testCreateAndDelete() {
  const created = personaStore.create({
    id: 'test-persona-' + Date.now(),
    name: 'Test Persona',
    age: 45,
    language: 'es',
    scamType: 'tech_support',
    tone: 'nervous_eager',
    goal: 'Test goal',
    basePrompt: 'Test prompt',
    voice: 'es-ES-AlvaroNeural',
    enabled: true
  });
  assert.ok(created.id, 'created persona should have id');
  assert.strictEqual(created.name, 'Test Persona');
  assert.strictEqual(created.isDefault, false);

  const ok = personaStore.remove(created.id);
  assert.strictEqual(ok, true);
  assert.strictEqual(personaStore.getById(created.id), null);
  console.log('  testCreateAndDelete passed');
}

function testCreateDuplicateId() {
  const personas = personaStore.getAll();
  const first = personas[0];
  const result = personaStore.create({ id: first.id, name: 'Dup' });
  assert.ok(result.error, 'should return error for duplicate id');
  console.log('  testCreateDuplicateId passed');
}

function testUpdate() {
  const personas = personaStore.getAll();
  const first = personas[0];
  const updated = personaStore.update(first.id, { name: 'Updated Name' });
  assert.ok(updated, 'update should return persona');
  assert.strictEqual(updated.name, 'Updated Name');

  personaStore.update(first.id, { name: first.name });
  console.log('  testUpdate passed');
}

function testPromptTooLong() {
  const longPrompt = 'x'.repeat(4001);
  const result = personaStore.create({ id: 'long-prompt-test', basePrompt: longPrompt });
  assert.ok(result.error, 'should reject too long basePrompt');
  console.log('  testPromptTooLong passed');
}

function testDuplicate() {
  const personas = personaStore.getAll();
  const first = personas[0];
  const dup = personaStore.duplicate(first.id);
  assert.ok(dup, 'duplicate should return persona');
  assert.notStrictEqual(dup.id, first.id);
  assert.ok(dup.name.includes('copia'), 'duplicated name should contain copia');
  assert.strictEqual(dup.isDefault, false);

  personaStore.remove(dup.id);
  console.log('  testDuplicate passed');
}

function testSetDefault() {
  const personas = personaStore.getAll();
  const originalDefault = personas.find((p) => p.isDefault);
  const result = personaStore.setDefault(originalDefault.id);
  assert.ok(result, 'setDefault should return persona');
  assert.strictEqual(result.isDefault, true);
  console.log('  testSetDefault passed');
}

function testPromptVersions() {
  const personas = personaStore.getAll();
  const first = personas[0];
  const originalPrompt = first.basePrompt;
  personaStore.update(first.id, { basePrompt: 'New prompt version test' });

  const versions = personaStore.getPromptVersions(first.id);
  assert.ok(Array.isArray(versions), 'should return array');

  personaStore.update(first.id, { basePrompt: originalPrompt });
  console.log('  testPromptVersions passed');
}

function testRestorePromptVersion() {
  const personas = personaStore.getAll();
  const first = personas[0];
  const originalPrompt = first.basePrompt;

  personaStore.update(first.id, { basePrompt: 'Version A' });
  personaStore.update(first.id, { basePrompt: 'Version B' });

  const versions = personaStore.getPromptVersions(first.id);
  if (versions.length >= 2) {
    const restored = personaStore.restorePromptVersion(first.id, 0);
    assert.ok(restored, 'restore should return persona');
  }

  personaStore.update(first.id, { basePrompt: originalPrompt });
  console.log('  testRestorePromptVersion passed');
}

function testCannotDeleteLastPersona() {
  const personas = personaStore.getAll();
  for (let i = personas.length - 1; i >= 1; i--) {
    if (!personas[i].isDefault) personaStore.remove(personas[i].id);
  }
  const remaining = personaStore.getAll();
  const result = personaStore.remove(remaining[0].id);
  assert.strictEqual(result, false, 'should not delete last persona');
  console.log('  testCannotDeleteLastPersona passed');
}

setup();
try {
  testGetAll();
  testGetById();
  testGetDefault();
  testCreateAndDelete();
  testCreateDuplicateId();
  testUpdate();
  testPromptTooLong();
  testDuplicate();
  testSetDefault();
  testPromptVersions();
  testRestorePromptVersion();
  testCannotDeleteLastPersona();
  console.log('persona-store tests passed');
} finally {
  teardown();
}
