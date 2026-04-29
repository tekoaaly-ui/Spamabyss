const { createClient } = require('redis');

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const ACTIVE_KEY = 'calls:active';
const RECENT_KEY = 'calls:recent';
const INTEL_KEY = 'stats:intel';

const redis = createClient({ url: REDIS_URL });
redis.on('error', (err) => console.warn('Redis state-store error:', err.message));

let connected = false;

async function init() {
  try {
    if (!redis.isOpen) await redis.connect();
    connected = true;
  } catch (err) {
    console.warn('Redis unavailable, state-store uses in-memory fallback:', err.message);
  }
}

function isOpen() {
  return redis.isOpen && connected;
}

async function addActiveCall(call) {
  if (!isOpen()) return false;
  try {
    await redis.set(`call:${call.callId}`, JSON.stringify(call));
    await redis.sAdd(ACTIVE_KEY, call.callId);
    return true;
  } catch (_) {
    return false;
  }
}

async function removeActiveCall(callId) {
  if (!isOpen()) return null;
  try {
    const raw = await redis.get(`call:${callId}`);
    const call = raw ? JSON.parse(raw) : null;
    if (call) {
      await redis.sRem(ACTIVE_KEY, callId);
      await redis.del(`call:${callId}`);
    }
    return call;
  } catch (_) {
    return null;
  }
}

async function addRecentCall(call) {
  if (!isOpen()) return false;
  try {
    await redis.rPush(RECENT_KEY, JSON.stringify(call));
    await redis.lTrim(RECENT_KEY, -50);
    return true;
  } catch (_) {
    return false;
  }
}

async function getActiveCalls() {
  if (!isOpen()) return [];
  try {
    const ids = await redis.sMembers(ACTIVE_KEY);
    const calls = [];
    for (const id of ids) {
      try {
        const raw = await redis.get(`call:${id}`);
        const call = raw ? JSON.parse(raw) : null;
        if (call) calls.push(call);
      } catch (_) {}
    }
    return calls;
  } catch (_) {
    return [];
  }
}

async function getRecentCalls() {
  if (!isOpen()) return [];
  try {
    const items = await redis.lRange(RECENT_KEY, -25, -1);
    return items.map((item) => JSON.parse(item)).reverse();
  } catch (_) {
    return [];
  }
}

async function getIntelCount() {
  if (!isOpen()) return 0;
  try {
    const val = await redis.get(INTEL_KEY);
    return Number(val) || 0;
  } catch (_) {
    return 0;
  }
}

async function incrementIntelCount() {
  if (!isOpen()) return;
  try {
    await redis.incr(INTEL_KEY);
  } catch (_) {}
}

async function endCall(callId, duration, turns) {
  const call = await removeActiveCall(callId);
  if (!call) return null;
  const ended = { ...call, status: 'completed', duration: duration || 0, endedAt: Date.now(), turns: turns || call.turns || 0 };
  await addRecentCall(ended);
  return ended;
}

module.exports = {
  redis,
  init,
  isOpen,
  addActiveCall,
  removeActiveCall,
  addRecentCall,
  getActiveCalls,
  getRecentCalls,
  getIntelCount,
  incrementIntelCount,
  endCall
};
