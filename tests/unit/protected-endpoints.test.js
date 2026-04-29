const assert = require('assert');
const http = require('http');

const BASE = 'http://127.0.0.1:3000';
const TEST_USER = 'admin';
const TEST_PASS = 'cojonera-spammers';

function request(method, path, body, cookie = '') {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: {}
    };
    if (cookie) options.headers.Cookie = cookie;
    if (body) {
      const data = typeof body === 'string' ? body : JSON.stringify(body);
      options.headers['Content-Type'] = 'application/json';
      options.headers['Content-Length'] = Buffer.byteLength(data);
    }

    const req = http.request(options, (res) => {
      let chunks = '';
      res.on('data', (d) => chunks += d);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: chunks }));
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function extractCookie(setCookieHeader) {
  if (!setCookieHeader) return '';
  const entries = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return entries.map((h) => h.split(';')[0]).join('; ');
}

async function testUnauthenticatedApiReturns401() {
  const res = await request('GET', '/api/stats');
  assert.strictEqual(res.status, 401);
  console.log('  testUnauthenticatedApiReturns401 passed');
}

async function testUnauthenticatedPersonasReturns401() {
  const res = await request('GET', '/api/personas');
  assert.strictEqual(res.status, 401);
  console.log('  testUnauthenticatedPersonasReturns401 passed');
}

async function testUnauthenticatedVoicesReturns401() {
  const res = await request('GET', '/api/voices');
  assert.strictEqual(res.status, 401);
  console.log('  testUnauthenticatedVoicesReturns401 passed');
}

async function testUnauthenticatedSettingsReturns401() {
  const res = await request('GET', '/api/settings');
  assert.strictEqual(res.status, 401);
  console.log('  testUnauthenticatedSettingsReturns401 passed');
}

async function testLoginRejectsWrongPassword() {
  const res = await request('POST', '/login', `username=${TEST_USER}&password=wrong`, '');
  assert.ok(res.status === 401 || res.status === 400, `Expected 401 or 400, got ${res.status}`);
  console.log('  testLoginRejectsWrongPassword passed');
}

async function testDemoCallRequiresAuth() {
  const res = await request('POST', '/api/demo-call', {});
  assert.strictEqual(res.status, 401);
  console.log('  testDemoCallRequiresAuth passed');
}

async function testEndCallRequiresAuth() {
  const res = await request('POST', '/api/calls/test-123/end', {});
  assert.strictEqual(res.status, 401);
  console.log('  testEndCallRequiresAuth passed');
}

async function testPromptsPreviewRequiresAuth() {
  const res = await request('POST', '/api/prompts/preview', {});
  assert.strictEqual(res.status, 401);
  console.log('  testPromptsPreviewRequiresAuth passed');
}

async function runProtectedEndpoints() {
  try {
    await testUnauthenticatedApiReturns401();
    await testUnauthenticatedPersonasReturns401();
    await testUnauthenticatedVoicesReturns401();
    await testUnauthenticatedSettingsReturns401();
    await testLoginRejectsWrongPassword();
    await testDemoCallRequiresAuth();
    await testEndCallRequiresAuth();
    await testPromptsPreviewRequiresAuth();
    console.log('protected-endpoints tests passed');
  } catch (err) {
    if (err.code === 'ECONNREFUSED') {
      console.log('protected-endpoints tests SKIPPED (server not running)');
    } else {
      throw err;
    }
  }
}

runProtectedEndpoints();
