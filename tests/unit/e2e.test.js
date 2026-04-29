const assert = require('assert');
const http = require('http');

const BASE = 'http://127.0.0.1:3000';

function request(method, path, body, cookie = '', csrfToken = '') {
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
    if (csrfToken && method !== 'GET') options.headers['X-CSRF-Token'] = csrfToken;
    if (body) {
      const data = typeof body === 'string' ? body : JSON.stringify(body);
      options.headers['Content-Type'] = method === 'POST' && path === '/login'
        ? 'application/x-www-form-urlencoded'
        : 'application/json';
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

function extractCookies(setCookieHeader) {
  if (!setCookieHeader) return {};
  const entries = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  const cookies = {};
  for (const h of entries) {
    const [nameVal] = h.split(';');
    const [name, ...rest] = nameVal.split('=');
    cookies[name.trim()] = rest.join('=').trim();
  }
  return cookies;
}

async function login() {
  const res = await request('POST', '/login', 'username=admin&password=cojonera-spammers');
  if (res.status !== 302) throw new Error(`Login failed: ${res.status}`);
  const cookies = extractCookies(res.headers['set-cookie']);
  const cookieStr = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const csrfRes = await request('GET', '/api/csrf-token', null, cookieStr);
  let csrfToken = '';
  if (csrfRes.status === 200) {
    try { csrfToken = JSON.parse(csrfRes.body).csrfToken; } catch (_) {}
  }
  return { cookieStr, csrfToken };
}

async function testE2ELogin() {
  const res = await request('POST', '/login', 'username=admin&password=cojonera-spammers');
  assert.strictEqual(res.status, 302);
  const cookies = extractCookies(res.headers['set-cookie']);
  assert.ok(cookies['cojonera_auth'], 'should set auth cookie');
  console.log('  testE2ELogin passed');
}

async function testE2ECreateDemoCall() {
  const { cookieStr, csrfToken } = await login();
  const res = await request('POST', '/api/demo-call', {}, cookieStr, csrfToken);
  assert.strictEqual(res.status, 200);
  const data = JSON.parse(res.body);
  assert.strictEqual(data.ok, true);
  assert.ok(data.call.callId, 'should return callId');
  console.log('  testE2ECreateDemoCall passed');
  return { cookieStr, csrfToken, callId: data.call.callId };
}

async function testE2ESeeActiveCall() {
  const { cookieStr, csrfToken, callId } = await testE2ECreateDemoCall();
  const res = await request('GET', '/api/stats', null, cookieStr);
  assert.strictEqual(res.status, 200);
  const data = JSON.parse(res.body);
  assert.ok(data.activeCalls.length > 0, 'should have active calls');
  const demoCall = data.activeCalls.find((c) => c.callId === callId);
  assert.ok(demoCall, 'demo call should appear in active calls');
  console.log('  testE2ESeeActiveCall passed');
  return { cookieStr, csrfToken, callId };
}

async function testE2ECreatePersona() {
  const { cookieStr, csrfToken } = await login();
  const res = await request('POST', '/api/personas', {
    id: 'e2e-test-persona',
    name: 'E2E Test Persona',
    age: 55,
    language: 'es',
    scamType: 'bank_fraud',
    tone: 'nervous_eager',
    goal: 'E2E test',
    basePrompt: 'E2E test prompt',
    voice: 'es-ES-ElviraNeural',
    enabled: true
  }, cookieStr, csrfToken);
  assert.strictEqual(res.status, 201);
  const data = JSON.parse(res.body);
  assert.strictEqual(data.name, 'E2E Test Persona');

  await request('DELETE', `/api/personas/e2e-test-persona`, null, cookieStr, csrfToken);
  console.log('  testE2ECreatePersona passed');
}

async function testE2ESelectVoice() {
  const { cookieStr, csrfToken } = await login();
  const res = await request('GET', '/api/voices', null, cookieStr);
  assert.strictEqual(res.status, 200);
  const voices = JSON.parse(res.body);
  assert.ok(voices.length >= 5, 'should have at least 5 voices');
  assert.ok(voices.find((v) => v.id === 'es-MX-JorgeNeural'));
  console.log('  testE2ESelectVoice passed');
}

async function runE2E() {
  try {
    await testE2ELogin();
    await testE2ESeeActiveCall();
    await testE2ECreatePersona();
    await testE2ESelectVoice();
    console.log('e2e tests passed');
  } catch (err) {
    if (err.code === 'ECONNREFUSED') {
      console.log('e2e tests SKIPPED (server not running)');
    } else {
      throw err;
    }
  }
}

runE2E();
