const assert = require('assert');
const { fallbackDetect, parseJsonResponse } = require('../../detector/scam-detector');

function testCryptoDetection() {
  const result = fallbackDetect('+12025551234', { message: 'Coinbase wallet verification required' });
  assert.strictEqual(result.isScam, true);
  assert.strictEqual(result.type, 'crypto_exchange');
}

function testTechSupportDetection() {
  const result = fallbackDetect('+12025551234', { message: 'Microsoft Windows virus support' });
  assert.strictEqual(result.isScam, true);
  assert.strictEqual(result.type, 'tech_support');
}

function testLegitimateDetection() {
  const result = fallbackDetect('+12025551234', { message: 'Dentist appointment reminder' });
  assert.strictEqual(result.isScam, false);
  assert.strictEqual(result.type, 'unknown');
}

function testRobustJsonParsing() {
  const parsed = parseJsonResponse('Here is the result: {"is_scam":true,"confidence":0.91,"type":"bank_fraud"}');
  assert.strictEqual(parsed.is_scam, true);
  assert.strictEqual(parsed.type, 'bank_fraud');
}

testCryptoDetection();
testTechSupportDetection();
testLegitimateDetection();
testRobustJsonParsing();

console.log('scam-detector tests passed');
