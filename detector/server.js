const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: process.env.DOTENV_CONFIG_PATH || path.join(__dirname, '..', '.env') });

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const twilio = require('twilio');
const { detectScam } = require('./scam-detector');
const { buildHoneypotTwiML, buildRejectTwiML } = require('./twilio-handler');
const { notifyTelegram } = require('./notification');
const stateStore = require('./state-store');
const personaStore = require('./persona-store');
const settingsStore = require('./settings-store');
const securityLog = require('./security-log');

const PORT = Number(process.env.PORT || 3000);
const THRESHOLD = Number(process.env.SCAM_CONFIDENCE_THRESHOLD || 0.7);
const ORCHESTRATOR_HOST = process.env.ORCHESTRATOR_HOST || 'orchestrator';
const ORCHESTRATOR_PORT = Number(process.env.AUDIOSOCKET_PORT || 9000);
const ORCHESTRATOR_HTTP_PORT = Number(process.env.ORCHESTRATOR_HTTP_PORT || 9001);
const DASHBOARD_USER = process.env.DASHBOARD_USER || 'admin';
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || 'spamabyss';
const DASHBOARD_PASSWORD_HASH = process.env.DASHBOARD_PASSWORD_HASH || '';
const DASHBOARD_SECRET = process.env.DASHBOARD_SECRET || DASHBOARD_PASSWORD;
const AUTH_COOKIE = 'spamabyss_auth';
const CSRF_COOKIE = 'spamabyss_csrf';
const SESSION_TTL_SECONDS = Number(process.env.DASHBOARD_SESSION_TTL_SECONDS || 12 * 60 * 60);
const MAX_LOGIN_ATTEMPTS = Number(process.env.LOGIN_MAX_ATTEMPTS || 5);
const LOGIN_LOCKOUT_SECONDS = Number(process.env.LOGIN_LOCKOUT_SECONDS || 15 * 60);
const LOGIN_WINDOW_SECONDS = Number(process.env.LOGIN_WINDOW_SECONDS || 15 * 60);

const app = express();
const startedAt = Date.now();
const sseClients = new Set();
const localState = {
  activeCalls: new Map(),
  recentCalls: [],
  intelCount: 0
};

const fallbackSessions = new Map();
const loginAttempts = new Map();

const VOICES = [
  { id: 'es-ES-AlvaroNeural', name: 'Hombre ES', lang: 'es-ES', gender: 'Hombre' },
  { id: 'es-ES-ElviraNeural', name: 'Mujer ES', lang: 'es-ES', gender: 'Mujer' }
];

const CSRF_TOKENS = new Map();

function isLocalRequest(req) {
  const ip = String(req.ip || '');
  const host = String(req.headers.host || '');
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || host.startsWith('127.0.0.1:') || host.startsWith('localhost:');
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"]
    }
  }
}));
app.use(cors({
  origin: process.env.CORS_ORIGIN || false,
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX || (process.env.NODE_ENV === 'production' ? 100 : 1000)),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
  skip: (req) => isLocalRequest(req),
});
app.use(limiter);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de login. Intenta mas tarde.' },
  skipSuccessfulRequests: true,
});

app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(express.json({ limit: '100kb' }));

function emitEvent(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) {
    client.write(payload);
  }

  if (stateStore.isOpen()) {
    stateStore.redis.publish('sipsentinel:events', JSON.stringify(event)).catch(() => {});
  }
}

async function statsSnapshot() {
  let activeCalls, recentCalls, intelCount;

  if (stateStore.isOpen()) {
    activeCalls = await stateStore.getActiveCalls();
    recentCalls = await stateStore.getRecentCalls();
    intelCount = await stateStore.getIntelCount();
  } else {
    activeCalls = Array.from(localState.activeCalls.values());
    recentCalls = localState.recentCalls.slice(-25).reverse();
    intelCount = localState.intelCount;
  }

  const totalDuration = recentCalls.reduce((sum, call) => sum + (call.duration || 0), 0);
  return {
    status: 'ok',
    uptime: Math.floor((Date.now() - startedAt) / 1000),
    activeCalls,
    recentCalls,
    stats: {
      totalCalls: recentCalls.length + activeCalls.length,
      activeCalls: activeCalls.length,
      avgDuration: recentCalls.length ? Math.round(totalDuration / recentCalls.length) : 0,
      intelCount
    }
  };
}

function parseCookies(req) {
  return String(req.headers.cookie || '').split(';').reduce((cookies, item) => {
    const index = item.indexOf('=');
    if (index === -1) return cookies;
    cookies[item.slice(0, index).trim()] = decodeURIComponent(item.slice(index + 1));
    return cookies;
  }, {});
}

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

function generateSessionId() {
  return crypto.randomBytes(32).toString('base64url');
}

function generateCsrfToken() {
  return crypto.randomBytes(32).toString('base64url');
}

async function createSession(user) {
  const sessionId = generateSessionId();
  const csrfToken = generateCsrfToken();
  CSRF_TOKENS.set(sessionId, csrfToken);
  fallbackSessions.set(sessionId, { user, csrfToken, createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000 });

  if (stateStore.isOpen()) {
    try {
      await stateStore.redis.set(`session:${sessionId}`, JSON.stringify({ user, csrfToken, createdAt: Date.now() }), { EX: SESSION_TTL_SECONDS });
    } catch (_) {}
  }

  return { sessionId, csrfToken };
}

async function destroySession(sessionId) {
  CSRF_TOKENS.delete(sessionId);
  fallbackSessions.delete(sessionId);
  if (stateStore.isOpen()) {
    try {
      await stateStore.redis.del(`session:${sessionId}`);
    } catch (_) {}
  }
}

async function getSession(sessionId) {
  if (!sessionId) return null;
  if (stateStore.isOpen()) {
    try {
      const data = await stateStore.redis.get(`session:${sessionId}`);
      if (data) return JSON.parse(data);
    } catch (_) {}
  }
  const session = fallbackSessions.get(sessionId);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    fallbackSessions.delete(sessionId);
    CSRF_TOKENS.delete(sessionId);
    return null;
  }
  return session;
}

function isUsingDefaultPassword() {
  return DASHBOARD_PASSWORD === 'spamabyss' && !DASHBOARD_PASSWORD_HASH;
}

async function setSessionCsrfToken(sessionId, csrfToken) {
  const fallback = fallbackSessions.get(sessionId);
  if (fallback) {
    fallback.csrfToken = csrfToken;
    fallbackSessions.set(sessionId, fallback);
  }

  if (stateStore.isOpen()) {
    try {
      const session = await getSession(sessionId);
      if (session) {
        await stateStore.redis.set(`session:${sessionId}`, JSON.stringify({ ...session, csrfToken }), { EX: SESSION_TTL_SECONDS });
      }
    } catch (_) {}
  }
}

function hashKey(value) {
  return crypto.createHash('sha256').update(String(value || 'unknown')).digest('hex').slice(0, 32);
}

function getClientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.ip || req.connection?.remoteAddress || 'unknown';
}

function loginAttemptKey(ip, username) {
  return `auth:login:${hashKey(ip)}:${hashKey(String(username || '').toLowerCase())}`;
}

async function getLoginAttempt(ip, username) {
  const fallbackKey = `${ip}:${String(username || '').toLowerCase()}`;

  if (stateStore.isOpen()) {
    try {
      const data = await stateStore.redis.get(loginAttemptKey(ip, username));
      return data ? JSON.parse(data) : { count: 0, lockedUntil: 0 };
    } catch (_) {}
  }

  const attempt = loginAttempts.get(fallbackKey);
  if (!attempt) return { count: 0, lockedUntil: 0 };
  if (attempt.expiresAt && Date.now() > attempt.expiresAt) {
    loginAttempts.delete(fallbackKey);
    return { count: 0, lockedUntil: 0 };
  }
  return attempt;
}

async function isLoginLocked(ip, username) {
  const attempt = await getLoginAttempt(ip, username);
  return attempt.lockedUntil && Date.now() < attempt.lockedUntil;
}

async function recordLoginFailure(ip, username) {
  const fallbackKey = `${ip}:${String(username || '').toLowerCase()}`;
  const attempt = await getLoginAttempt(ip, username);
  const count = Number(attempt.count || 0) + 1;
  const lockedUntil = count >= MAX_LOGIN_ATTEMPTS ? Date.now() + LOGIN_LOCKOUT_SECONDS * 1000 : 0;
  const next = { count, lockedUntil, lastAttempt: Date.now() };

  if (stateStore.isOpen()) {
    try {
      await stateStore.redis.set(loginAttemptKey(ip, username), JSON.stringify(next), { EX: LOGIN_WINDOW_SECONDS + LOGIN_LOCKOUT_SECONDS });
      return next;
    } catch (_) {}
  }

  loginAttempts.set(fallbackKey, { ...next, expiresAt: Date.now() + (LOGIN_WINDOW_SECONDS + LOGIN_LOCKOUT_SECONDS) * 1000 });
  return next;
}

async function recordLoginSuccess(ip, username) {
  const fallbackKey = `${ip}:${String(username || '').toLowerCase()}`;
  loginAttempts.delete(fallbackKey);

  if (stateStore.isOpen()) {
    try {
      await stateStore.redis.del(loginAttemptKey(ip, username));
    } catch (_) {}
  }
}

async function isAuthenticated(req) {
  const token = parseCookies(req)[AUTH_COOKIE];
  if (!token || !token.includes('.')) return false;
  const [payload, signature] = token.split('.');
  const expected = sign(payload);
  if (!secureEquals(signature, expected)) return false;
  const sessionId = extractSessionId(req);
  return Boolean(await getSession(sessionId));
}

function extractSessionId(req) {
  const token = parseCookies(req)[AUTH_COOKIE];
  if (!token || !token.includes('.')) return null;
  try {
    const [payload] = token.split('.');
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.sid || null;
  } catch (_) {
    return null;
  }
}

async function requireDashboardAuth(req, res, next) {
  if (await isAuthenticated(req)) return next();
  if (req.path.startsWith('/api/') || req.path === '/events') {
    return res.status(401).json({ error: 'No autorizado' });
  }
  return res.redirect('/login');
}

async function requireCsrf(req, res, next) {
  if (req.method === 'GET' || req.method === 'OPTIONS' || req.method === 'HEAD') return next();

  const csrfHeader = req.headers['x-csrf-token'];
  const sessionId = extractSessionId(req);
  const session = await getSession(sessionId);
  const expected = CSRF_TOKENS.get(sessionId) || session?.csrfToken;

  if (!csrfHeader || !expected || !secureEquals(csrfHeader, expected)) {
    return res.status(403).json({ error: 'Token CSRF invalido' });
  }
  next();
}

function renderLogin(error = false, csrfToken = '') {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Acceso | SpamAbyss</title>
<link rel="stylesheet" href="/login.css">
</head>
<body class="login-page">
<main class="login-shell">
<section class="login-panel">
<p class="login-kicker">Iron Tarpit</p>
<h1>SpamAbyss</h1>
<form method="post" action="/login">
<input type="hidden" name="_csrf" value="${csrfToken}">
<label>Usuario<input name="username" autocomplete="username" required></label>
<label>Contrasena<input name="password" type="password" autocomplete="current-password" required></label>
${error ? '<p class="login-error">Usuario o contrasena incorrectos.</p>' : ''}
${isUsingDefaultPassword() ? '<p class="login-warning">Estas usando la contrasena por defecto. Cambiala en Ajustes.</p>' : ''}
<button type="submit">Entrar</button>
</form>
</section>
</main>
</body>
</html>`;
}

function publicWebhookUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}${req.originalUrl}`;
}

function verifyTwilioWebhook(req, res, next) {
  const required = process.env.NODE_ENV === 'production' || process.env.VERIFY_TWILIO_SIGNATURE === 'true';
  const signature = req.headers['x-twilio-signature'];
  const token = process.env.TWILIO_AUTH_TOKEN;

  if (!required && (!token || !signature)) {
    return next();
  }

  if (!token) {
    return res.status(500).json({ error: 'TWILIO_AUTH_TOKEN is required for webhook verification' });
  }

  if (!signature) {
    return res.status(403).json({ error: 'Forbidden: missing Twilio signature' });
  }

  const isValid = twilio.validateRequest(token, signature, publicWebhookUrl(req), req.body || {});
  if (!isValid) {
    return res.status(403).json({ error: 'Forbidden: invalid Twilio signature' });
  }

  return next();
}

async function startCall(call) {
  localState.activeCalls.set(call.callId, call);
  await stateStore.addActiveCall(call);
  emitEvent({ type: 'call_started', call });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function updateCall(callId, updates) {
  const current = localState.activeCalls.get(callId);
  if (current) {
    const next = { ...current, ...updates };
    localState.activeCalls.set(callId, next);
  }

  if (stateStore.isOpen()) {
    try {
      const raw = await stateStore.redis.get(`call:${callId}`);
      if (raw) {
        const next = { ...JSON.parse(raw), ...updates };
        await stateStore.redis.set(`call:${callId}`, JSON.stringify(next));
      }
    } catch (_) {}
  }

  emitEvent({ type: 'call_updated', callId, updates });
}

async function appendTranscript(callId, role, text, audioIndex = null) {
  if (!stateStore.isOpen()) return;
  const payload = { role, text };
  if (audioIndex !== null) payload.audio_index = audioIndex;
  await stateStore.redis.rPush(`call:${callId}:transcript`, JSON.stringify(payload));
}

async function runLocalDemoConversation(call) {
  const script = [
    {
      user: 'Hola, le llamo del soporte tecnico de Microsoft. Detectamos actividad sospechosa en su ordenador.',
      assistant: 'Vaya, pues menos mal que ha llamado. Lo tengo encendido, pero va un poco lento desde esta manana.'
    },
    {
      user: 'Necesito que se siente delante del equipo y siga mis instrucciones para bloquear el acceso no autorizado.',
      assistant: 'Si, si, espere que me pongo las gafas. Un momento... vale, ya estoy delante. Digame despacio que yo con esto me lio.'
    },
    {
      user: 'Lo primero es abrir una ventana de ejecutar para que yo pueda comprobar el identificador del sistema.',
      assistant: 'De acuerdo. Espere, que antes voy a por papel para apuntarlo todo y no equivocarme, que luego mi hijo me regana.'
    }
  ];

  let turns = 0;
  for (const step of script) {
    await delay(1200);
    turns += 1;
    await appendTranscript(call.callId, 'user', step.user);
    await updateCall(call.callId, { turns });

    await delay(900);
    turns += 1;
    await appendTranscript(call.callId, 'assistant', step.assistant);
    await updateCall(call.callId, { turns });
  }
}

async function triggerDemoConversation(call) {
  const axios = require('axios');
  const steps = [
    {
      user: 'Hola, le llamo del soporte tecnico de Microsoft. Detectamos actividad sospechosa en su ordenador.',
      assistant: 'Vaya, pues menos mal que ha llamado. Lo tengo encendido, pero va un poco lento desde esta manana.'
    },
    {
      user: 'Necesito que se siente delante del equipo y siga mis instrucciones para bloquear el acceso no autorizado.',
      assistant: 'Si, si, espere que me pongo las gafas. Un momento... vale, ya estoy delante. Digame despacio que yo con esto me lio.'
    },
    {
      user: 'Lo primero es abrir una ventana de ejecutar para que yo pueda comprobar el identificador del sistema.',
      assistant: 'De acuerdo. Espere, que antes voy a por papel para apuntarlo todo y no equivocarme, que luego mi hijo me regana.'
    }
  ];

  try {
    await axios.post(
      `http://${ORCHESTRATOR_HOST}:${ORCHESTRATOR_HTTP_PORT}/internal/demo-call`,
      {
        callId: call.callId,
        caller: call.caller,
        scamType: call.scamType,
        steps
      },
      { timeout: 5000 }
    );
  } catch (error) {
    console.error('demo-call orchestration failed:', error.message);
    await runLocalDemoConversation(call);
  }
}

async function endCallById(callId) {
  const localCall = localState.activeCalls.get(callId);
  if (localCall) {
    const duration = Math.floor((Date.now() - localCall.startedAt) / 1000);
    const ended = { ...localCall, status: 'completed', duration, endedAt: Date.now() };
    localState.activeCalls.delete(callId);
    localState.recentCalls.push(ended);
    await stateStore.endCall(callId, duration, ended.turns);
    emitEvent({ type: 'call_ended', call: ended });
    await notifyTelegram('call_ended', { callId, duration, turns: ended.turns || 0 }).catch(() => {});
    return ended;
  }

  if (stateStore.isOpen()) {
    const ended = await stateStore.endCall(callId);
    if (ended) {
      emitEvent({ type: 'call_ended', call: ended });
      return ended;
    }
  }
  return null;
}

app.post('/webhook/incoming-call', verifyTwilioWebhook, async (req, res) => {
  const caller = req.body.From || req.body.Caller || req.query.phone || 'unknown';
  const callData = { ...req.body, ...req.query };

  try {
    const detection = await detectScam(caller, callData);
    if (!detection.isScam || detection.confidence < THRESHOLD) {
      res.type('text/xml').send(buildRejectTwiML());
      return;
    }

    const { callId, twiml } = buildHoneypotTwiML(detection.type, caller);
    const call = {
      callId,
      caller,
      scamType: detection.type,
      confidence: detection.confidence,
      startedAt: Date.now(),
      status: 'active',
      turns: 0
    };
    await startCall(call);
    await notifyTelegram('call_started', { callId, caller, scamType: detection.type });

    res.type('text/xml').send(twiml);
  } catch (error) {
    console.error('incoming-call failed:', error);
    res.type('text/xml').send(buildRejectTwiML());
  }
});

app.post('/webhook/call-status', verifyTwilioWebhook, async (req, res) => {
  const callId = req.body.CallSid || req.body.callId || req.query.callId;
  if (callId) await endCallById(callId);
  res.json({ ok: true });
});

app.get('/login', async (req, res) => {
  if (await isAuthenticated(req)) return res.redirect('/');
  const csrfToken = generateCsrfToken();
  return res.type('html').send(renderLogin(false, csrfToken));
});

app.post('/login', loginLimiter, async (req, res) => {
  const ip = getClientIp(req);
  const username = String(req.body.username || '');
  const password = String(req.body.password || '');

  if (await isLoginLocked(ip, username)) {
    securityLog.logEvent('login_locked', { ip, username });
    return res.status(429).type('html').send(renderLogin(true, generateCsrfToken()));
  }

  let validPassword = false;
  if (DASHBOARD_PASSWORD_HASH) {
    try {
      const bcrypt = require('bcryptjs');
      validPassword = await bcrypt.compare(password, DASHBOARD_PASSWORD_HASH);
    } catch (_) {
      validPassword = false;
    }
  }
  if (!validPassword && !DASHBOARD_PASSWORD_HASH) {
    validPassword = secureEquals(password, DASHBOARD_PASSWORD);
  }

  const validUser = secureEquals(username, DASHBOARD_USER);

  if (!validUser || !validPassword) {
    const attempt = await recordLoginFailure(ip, username);
    securityLog.logEvent('login_failed', { ip, username });
    if (attempt.lockedUntil) {
      securityLog.logEvent('login_locked', { ip, username, lockedUntil: attempt.lockedUntil });
    }
    return res.status(401).type('html').send(renderLogin(true, generateCsrfToken()));
  }

  await recordLoginSuccess(ip, username);
  const { sessionId, csrfToken } = await createSession(username);
  securityLog.logEvent('login_success', { ip, username });

  res.cookie(AUTH_COOKIE, authToken(sessionId), {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_SECONDS * 1000
  });
  res.cookie(CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_SECONDS * 1000
  });
  return res.redirect('/');
});

app.get('/login.css', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'login.css'));
});

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.post('/logout', requireDashboardAuth, async (req, res) => {
  const sessionId = extractSessionId(req);
  if (sessionId) await destroySession(sessionId);
  securityLog.logEvent('logout', {});
  res.clearCookie(AUTH_COOKIE);
  res.clearCookie(CSRF_COOKIE);
  res.redirect('/login');
});

app.get('/health', async (_req, res) => {
  let redisStatus = 'disconnected';
  try {
    if (stateStore.isOpen()) {
      await stateStore.redis.ping();
      redisStatus = 'connected';
    }
  } catch (_) {
    redisStatus = 'error';
  }

  let orchestratorStatus = 'unknown';
  try {
    const net = require('net');
    await new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: ORCHESTRATOR_HOST, port: ORCHESTRATOR_PORT });
      socket.setTimeout(3000);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('timeout', () => {
        socket.destroy();
        reject(new Error('timeout'));
      });
      socket.once('error', reject);
    });
    orchestratorStatus = 'reachable';
  } catch (_) {
    orchestratorStatus = 'unreachable';
  }

  res.json({
    status: 'ok',
    services: { redis: redisStatus, orchestrator: orchestratorStatus },
    uptime: Math.floor((Date.now() - startedAt) / 1000)
  });
});

app.get('/api/csrf-token', requireDashboardAuth, (req, res) => {
  const sessionId = extractSessionId(req);
  let csrfToken = CSRF_TOKENS.get(sessionId);
  getSession(sessionId).then(async (session) => {
    if (!csrfToken) csrfToken = session?.csrfToken;
    if (!csrfToken) {
      csrfToken = generateCsrfToken();
      CSRF_TOKENS.set(sessionId, csrfToken);
      await setSessionCsrfToken(sessionId, csrfToken);
    }
    res.json({ csrfToken });
  }).catch(() => res.status(404).json({ error: 'No CSRF token' }));
});

app.use(requireDashboardAuth, express.static(path.join(__dirname, '..', 'public')));

app.get('/test', requireDashboardAuth, async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'Not found' });
  }
  const caller = req.query.phone || '+12025551234';
  const scamType = req.query.scamType || 'tech_support';
  const detection = await detectScam(caller, { scamType, test: true });
  const callId = `test-${Date.now()}`;
  const call = {
    callId,
    caller,
    scamType: detection.type || scamType,
    confidence: detection.confidence,
    startedAt: Date.now(),
    status: 'active',
    turns: 0
  };
  await startCall(call);
  setImmediate(() => {
    triggerDemoConversation(call).catch((error) => {
      console.error('demo-call failed:', error.message);
    });
  });
  res.json({ ok: true, call });
});

app.post('/api/demo-call', requireDashboardAuth, requireCsrf, async (req, res) => {
  const settings = settingsStore.get();
  if (!settings.demoModeEnabled) {
    return res.status(403).json({ error: 'Modo demo desactivado' });
  }

  const caller = req.body.caller || '+12025551234';
  const scamType = req.body.scamType || 'tech_support';
  const callId = `demo-${Date.now()}`;
  const call = {
    callId,
    caller,
    scamType,
    confidence: 0.9,
    startedAt: Date.now(),
    status: 'active',
    turns: 0,
    isDemo: true
  };
  await startCall(call);
  res.json({ ok: true, call });
});

app.post('/demo-call', requireDashboardAuth, async (_req, res) => {
  const settings = settingsStore.get();
  if (!settings.demoModeEnabled) {
    return res.redirect('/?demo_error=disabled');
  }

  const callId = `demo-${Date.now()}`;
  const call = {
    callId,
    caller: '+12025551234',
    scamType: 'tech_support',
    confidence: 0.9,
    startedAt: Date.now(),
    status: 'active',
    turns: 0,
    isDemo: true
  };

  await startCall(call);
  setImmediate(() => {
    triggerDemoConversation(call).catch((error) => {
      console.error('demo-call failed:', error.message);
    });
  });
  return res.redirect('/?demo_ok=1');
});

app.get('/api/calls/:callId/transcript', requireDashboardAuth, async (req, res) => {
  if (!stateStore.isOpen()) return res.json({ items: [] });

  try {
    const items = await stateStore.redis.lRange(`call:${req.params.callId}:transcript`, 0, -1);
    const parsed = items.map((item, index) => {
      try {
        const data = JSON.parse(item);
        return {
          index,
          role: data.role || 'unknown',
          text: data.text || '',
          turnCount: Number(data.turn_count || 0),
          audioIndex: Number.isInteger(data.audio_index) ? data.audio_index : null
        };
      } catch (_) {
        const [role, ...rest] = String(item).split(':');
        return { index, role: role || 'unknown', text: rest.join(':').trim(), audioIndex: null };
      }
    });
    res.json({ items: parsed });
  } catch (_) {
    res.status(500).json({ error: 'No se pudo leer la transcripcion' });
  }
});

app.get('/api/calls/:callId/audio/:audioIndex', requireDashboardAuth, async (req, res) => {
  if (!stateStore.isOpen()) return res.status(404).json({ error: 'Audio no disponible' });

  try {
    const raw = await stateStore.redis.lIndex(`call:${req.params.callId}:audio`, Number(req.params.audioIndex));
    if (!raw) return res.status(404).json({ error: 'Audio no encontrado' });
    const item = JSON.parse(raw);
    const mimeType = item.mime_type || 'audio/wav';
    const buffer = Buffer.from(item.audio_b64 || '', 'base64');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  } catch (_) {
    res.status(500).json({ error: 'No se pudo cargar el audio' });
  }
});

app.post('/api/calls/:callId/end', requireDashboardAuth, requireCsrf, async (req, res) => {
  const ended = await endCallById(req.params.callId);
  if (!ended) return res.status(404).json({ error: 'Llamada no encontrada' });
  res.json({ ok: true, call: ended });
});

app.get('/events', requireDashboardAuth, (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });
  statsSnapshot().then((snapshot) => {
    res.write(`data: ${JSON.stringify({ type: 'snapshot', data: snapshot })}\n\n`);
  });
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

app.get('/api/stats', requireDashboardAuth, async (_req, res) => {
  res.json(await statsSnapshot());
});

app.get('/api/personas', requireDashboardAuth, (_req, res) => {
  res.json(personaStore.getAll());
});

app.post('/api/personas', requireDashboardAuth, requireCsrf, (req, res) => {
  securityLog.logEvent('persona_created', { id: req.body.id });
  const result = personaStore.create(req.body);
  if (result.error) return res.status(400).json({ error: result.error });
  res.status(201).json(result);
});

app.put('/api/personas/:id', requireDashboardAuth, requireCsrf, (req, res) => {
  securityLog.logEvent('persona_updated', { id: req.params.id });
  const result = personaStore.update(req.params.id, req.body);
  if (!result) return res.status(404).json({ error: 'Personaje no encontrado' });
  if (result.error) return res.status(400).json({ error: result.error });
  res.json(result);
});

app.delete('/api/personas/:id', requireDashboardAuth, requireCsrf, (req, res) => {
  securityLog.logEvent('persona_deleted', { id: req.params.id });
  const ok = personaStore.remove(req.params.id);
  if (!ok) return res.status(404).json({ error: 'No se puede eliminar' });
  res.json({ ok: true });
});

app.post('/api/personas/:id/duplicate', requireDashboardAuth, requireCsrf, (req, res) => {
  const result = personaStore.duplicate(req.params.id);
  if (!result) return res.status(404).json({ error: 'Personaje no encontrado' });
  res.json(result);
});

app.post('/api/personas/:id/default', requireDashboardAuth, requireCsrf, (req, res) => {
  securityLog.logEvent('persona_default_changed', { id: req.params.id });
  const result = personaStore.setDefault(req.params.id);
  if (!result) return res.status(404).json({ error: 'Personaje no encontrado' });
  res.json(result);
});

app.get('/api/personas/:id/prompt-versions', requireDashboardAuth, (req, res) => {
  const versions = personaStore.getPromptVersions(req.params.id);
  res.json(versions);
});

app.post('/api/personas/:id/restore-prompt-version', requireDashboardAuth, requireCsrf, (req, res) => {
  const { versionIndex } = req.body;
  const result = personaStore.restorePromptVersion(req.params.id, versionIndex);
  if (!result) return res.status(400).json({ error: 'Version no encontrada' });
  securityLog.logEvent('prompt_version_restored', { id: req.params.id, versionIndex });
  res.json(result);
});

app.post('/api/prompts/preview', requireDashboardAuth, requireCsrf, (req, res) => {
  const { personaId, variables } = req.body;
  const persona = personaId ? personaStore.getById(personaId) : personaStore.getDefault();

  if (!persona) return res.status(404).json({ error: 'Personaje no encontrado' });

  let prompt = persona.basePrompt || '';
  const vars = variables || {};
  const allowedVars = ['email', 'password', 'otp', 'turn_count', 'scam_type', 'persona_name'];
  for (const v of allowedVars) {
    prompt = prompt.replaceAll(`{${v}}`, vars[v] || `[${v}]`);
  }

  res.json({ prompt, personaName: persona.name });
});

app.post('/api/prompts/test-response', requireDashboardAuth, requireCsrf, async (req, res) => {
  const { personaId, userMessage, variables } = req.body;
  const persona = personaId ? personaStore.getById(personaId) : personaStore.getDefault();

  if (!persona) return res.status(404).json({ error: 'Personaje no encontrado' });

  let systemPrompt = persona.basePrompt || '';
  const vars = variables || {};
  const allowedVars = ['email', 'password', 'otp', 'turn_count', 'scam_type', 'persona_name'];
  for (const v of allowedVars) {
    systemPrompt = systemPrompt.replaceAll(`{${v}}`, vars[v] || `[${v}]`);
  }

  if (!process.env.OPENROUTER_API_KEY) {
    return res.json({
      response: '[Simulado] No hay OPENROUTER_API_KEY configurada. El personaje respondiera con: "Ay, espere un momento, por favor..."',
      simulated: true
    });
  }

  try {
    const axios = require('axios');
    const settings = settingsStore.get();
    const result = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: settings.openrouterModel || 'google/gemma-4-31b-it:free',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage || 'Hola, le llamo del soporte tecnico de su ordenador.' }
        ],
        temperature: 0.85,
        max_tokens: 180
      },
      {
        timeout: 15000,
        headers: {
          Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:3000',
          'X-Title': 'SpamAbyss - Iron Tarpit'
        }
      }
    );
    const answer = result.data?.choices?.[0]?.message?.content?.trim() || '';
    res.json({ response: answer, simulated: false });
  } catch (err) {
    res.json({
      response: `[Error de API] ${err.message}`,
      simulated: true,
      error: true
    });
  }
});

app.get('/api/voices', requireDashboardAuth, (_req, res) => {
  res.json(VOICES);
});

app.post('/api/voices/test', requireDashboardAuth, requireCsrf, async (req, res) => {
  const { voiceId, text } = req.body;
  const voice = VOICES.find((v) => v.id === voiceId);
  if (!voice) return res.status(400).json({ error: 'Voz no encontrada' });

  const sampleText = text || 'Hola, soy una voz de prueba del sistema SpamAbyss.';

  try {
    const { spawn } = require('child_process');
    const tmpPath = path.join(require('os').tmpdir(), `voice-test-${Date.now()}.mp3`);

    await new Promise((resolve, reject) => {
      const proc = spawn('edge-tts', ['--voice', voiceId, '--text', sampleText, '--write-media', tmpPath]);
      let stderr = '';
      proc.stderr.on('data', (d) => stderr += d.toString());
      proc.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `exit code ${code}`)));
      proc.on('error', reject);
    });

    const fs = require('fs');
    if (!fs.existsSync(tmpPath)) return res.status(500).json({ error: 'No se genero el audio' });

    const stat = fs.statSync(tmpPath);
    res.json({ ok: true, voiceId, fileSize: stat.size, text: sampleText });
    fs.unlink(tmpPath, () => {});
  } catch (err) {
    res.json({ ok: false, voiceId, error: err.message, hint: 'edge-tts no esta instalado o no esta en PATH' });
  }
});

app.get('/api/settings', requireDashboardAuth, (_req, res) => {
  const settings = settingsStore.get();
  const safeSettings = { ...settings };

  const keys = {
    OPENROUTER_API_KEY: !!process.env.OPENROUTER_API_KEY,
    GROQ_API_KEY: !!process.env.GROQ_API_KEY,
    TWILIO_ACCOUNT_SID: !!process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: !!process.env.TWILIO_AUTH_TOKEN,
    TELEGRAM_BOT_TOKEN: !!process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: !!process.env.TELEGRAM_CHAT_ID
  };

  safeSettings.apiKeys = keys;
  safeSettings.usingDefaultPassword = isUsingDefaultPassword();

  res.json(safeSettings);
});

app.put('/api/settings', requireDashboardAuth, requireCsrf, (req, res) => {
  const result = settingsStore.update(req.body);
  securityLog.logEvent('settings_updated', {});
  res.json(result);
});

app.get('/api/security-log', requireDashboardAuth, (_req, res) => {
  res.json(securityLog.getRecent(50));
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

async function init() {
  await stateStore.init();

  if (stateStore.isOpen()) {
    const persistedActive = await stateStore.getActiveCalls();
    for (const call of persistedActive) {
      localState.activeCalls.set(call.callId, call);
    }
  }

  app.listen(PORT, () => {
    console.log(`SpamAbyss detector listening on ${PORT}`);
  });
}

init();
