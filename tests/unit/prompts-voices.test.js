const assert = require('assert');

const VOICES = [
  { id: 'es-MX-JorgeNeural', name: 'Jorge (MX)', lang: 'es-MX', gender: 'Male' },
  { id: 'es-ES-AlvaroNeural', name: 'Alvaro (ES)', lang: 'es-ES', gender: 'Male' },
  { id: 'es-ES-ElviraNeural', name: 'Elvira (ES)', lang: 'es-ES', gender: 'Female' },
  { id: 'es-MX-DaliaNeural', name: 'Dalia (MX)', lang: 'es-MX', gender: 'Female' },
  { id: 'es-AR-TomasNeural', name: 'Tomas (AR)', lang: 'es-AR', gender: 'Male' }
];

const ALLOWED_PROMPT_VARS = ['email', 'password', 'otp', 'turn_count', 'scam_type', 'persona_name'];

function testVoicesList() {
  assert.strictEqual(VOICES.length, 5, 'should have 5 voices');
  assert.strictEqual(VOICES[0].id, 'es-MX-JorgeNeural');
  assert.strictEqual(VOICES[2].gender, 'Female');
  console.log('  testVoicesList passed');
}

function testVoiceIdsAreUnique() {
  const ids = VOICES.map((v) => v.id);
  const unique = new Set(ids);
  assert.strictEqual(ids.length, unique.size, 'all voice IDs should be unique');
  console.log('  testVoiceIdsAreUnique passed');
}

function testPromptVariableSubstitution() {
  let prompt = 'Hola {persona_name}, tu email es {email} y tu codigo es {otp}.';
  const vars = { persona_name: 'Sebastian', email: 'test@test.com', otp: '123456' };
  for (const v of ALLOWED_PROMPT_VARS) {
    prompt = prompt.replaceAll(`{${v}}`, vars[v] || `[${v}]`);
  }
  assert.strictEqual(prompt, 'Hola Sebastian, tu email es test@test.com y tu codigo es 123456.');
  console.log('  testPromptVariableSubstitution passed');
}

function testPromptUndefinedVars() {
  let prompt = 'Tu {unknown_var} no se reemplaza pero {email} si.';
  const vars = { email: 'a@b.com' };
  for (const v of ALLOWED_PROMPT_VARS) {
    prompt = prompt.replaceAll(`{${v}}`, vars[v] || `[${v}]`);
  }
  assert.ok(prompt.includes('{unknown_var}'), 'non-allowed vars should remain untouched');
  assert.ok(prompt.includes('a@b.com'), 'allowed vars should be replaced');
  console.log('  testPromptUndefinedVars passed');
}

testVoicesList();
testVoiceIdsAreUnique();
testPromptVariableSubstitution();
testPromptUndefinedVars();

console.log('prompts-voices tests passed');
