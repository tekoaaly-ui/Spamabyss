const assert = require('assert');
const crypto = require('crypto');

const DASHBOARD_USER = 'admin';
const DASHBOARD_SECRET = 'test-secret-key';

function sign(value) {
  return crypto.createHmac('sha256', DASHBOARD_SECRET).update(value).digest('base64url');
}

function authToken(sessionId) {
  const payload = Buffer.from(JSON.stringify({ sid: sessionId })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function secureEquals(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function isAuthenticated(cookie) {
  if (!cookie || !cookie.includes('.')) return false;
  const [payload, signature] = cookie.split('.');
  const expected = sign(payload);
  return secureEquals(signature, expected);
}

function extractSessionId(cookie) {
  if (!cookie || !cookie.includes('.')) return null;
  try {
    const [payload] = cookie.split('.');
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.sid || null;
  } catch (_) {
    return null;
  }
}

function testAuthTokenRoundTrip() {
  const sid = 'session-123';
  const token = authToken(sid);
  assert.ok(isAuthenticated(token), 'token should be valid');
  console.log('  testAuthTokenRoundTrip passed');
}

function testInvalidToken() {
  assert.strictEqual(isAuthenticated('invalid'), false);
  assert.strictEqual(isAuthenticated(''), false);
  assert.strictEqual(isAuthenticated(null), false);
  assert.strictEqual(isAuthenticated('payload.wrongsig'), false);
  console.log('  testInvalidToken passed');
}

function testTamperedSignature() {
  const sid = 'session-456';
  const token = authToken(sid);
  const [payload] = token.split('.');
  const tampered = `${payload}.tampered_signature_here`;
  assert.strictEqual(isAuthenticated(tampered), false);
  console.log('  testTamperedSignature passed');
}

function testExtractSessionId() {
  const sid = 'my-session-id-abc';
  const token = authToken(sid);
  const extracted = extractSessionId(token);
  assert.strictEqual(extracted, sid);
  console.log('  testExtractSessionId passed');
}

function testExtractSessionIdInvalid() {
  assert.strictEqual(extractSessionId(''), null);
  assert.strictEqual(extractSessionId('not-a-token'), null);
  console.log('  testExtractSessionIdInvalid passed');
}

function testSecureEqualsDifferentLengths() {
  assert.strictEqual(secureEquals('abc', 'abcd'), false);
  assert.strictEqual(secureEquals('same', 'same'), true);
  assert.strictEqual(secureEquals('abc', 'def'), false);
  console.log('  testSecureEqualsDifferentLengths passed');
}

function testPasswordComparison() {
  const validPassword = secureEquals('cojonera-spammers', 'cojonera-spammers');
  assert.strictEqual(validPassword, true);
  const invalidPassword = secureEquals('wrong-password', 'cojonera-spammers');
  assert.strictEqual(invalidPassword, false);
  console.log('  testPasswordComparison passed');
}

testAuthTokenRoundTrip();
testInvalidToken();
testTamperedSignature();
testExtractSessionId();
testExtractSessionIdInvalid();
testSecureEqualsDifferentLengths();
testPasswordComparison();

console.log('login-security tests passed');
