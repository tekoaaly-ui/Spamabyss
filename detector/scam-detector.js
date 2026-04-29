const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map();

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MODEL = 'google/gemma-4-31b-it:free';
const VALID_TYPES = new Set(['tech_support', 'crypto_exchange', 'bank_fraud', 'unknown']);

function cacheKey(caller, callData = {}) {
  return `${caller || 'unknown'}:${callData.scamType || callData.scam_type || ''}`;
}

function normalizeResult(result) {
  const type = VALID_TYPES.has(result.type) ? result.type : 'unknown';
  const confidence = Number.isFinite(Number(result.confidence))
    ? Math.max(0, Math.min(1, Number(result.confidence)))
    : 0;

  return {
    isScam: Boolean(result.isScam ?? result.is_scam),
    confidence,
    type
  };
}

function parseJsonResponse(content) {
  if (!content || typeof content !== 'string') {
    throw new Error('Empty LLM response');
  }

  try {
    return JSON.parse(content);
  } catch (_) {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('LLM response did not contain JSON');
    }
    return JSON.parse(match[0]);
  }
}

function fallbackDetect(caller, callData = {}) {
  const text = [
    caller,
    callData.scamType,
    callData.scam_type,
    callData.CallSid,
    callData.From,
    callData.To,
    JSON.stringify(callData)
  ].filter(Boolean).join(' ').toLowerCase();

  const patterns = [
    { type: 'tech_support', confidence: 0.82, regex: /(microsoft|windows|support|virus|malware|anydesk|teamviewer|remote access|soporte|tecnico)/i },
    { type: 'crypto_exchange', confidence: 0.84, regex: /(coinbase|binance|crypto|bitcoin|ethereum|wallet|exchange|seed phrase|blockchain)/i },
    { type: 'bank_fraud', confidence: 0.80, regex: /(bank|banco|fraud|fraude|card|tarjeta|account|cuenta|transfer|wire|zelle|verification|verificacion)/i }
  ];

  for (const pattern of patterns) {
    if (pattern.regex.test(text)) {
      return { isScam: true, confidence: pattern.confidence, type: pattern.type };
    }
  }

  return { isScam: false, confidence: 0.2, type: 'unknown' };
}

async function detectScam(caller, callData = {}) {
  const key = cacheKey(caller, callData);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) {
    return cached.result;
  }

  if (!process.env.OPENROUTER_API_KEY) {
    const result = fallbackDetect(caller, callData);
    cache.set(key, { createdAt: Date.now(), result });
    return result;
  }

  const prompt = [
    'Classify this incoming phone call for a scam honeypot.',
    'Return only strict JSON with this shape:',
    '{"is_scam": boolean, "confidence": number, "type": "tech_support|crypto_exchange|bank_fraud|unknown"}',
    '',
    `Caller: ${caller || 'unknown'}`,
    `Call data: ${JSON.stringify(callData)}`
  ].join('\n');

  try {
    const axios = require('axios');
    const response = await axios.post(
      OPENROUTER_URL,
      {
        model: process.env.OPENROUTER_MODEL || DEFAULT_MODEL,
        messages: [
          { role: 'system', content: 'You are a strict JSON classifier for scam calls.' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.1,
        max_tokens: 120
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

    const content = response.data?.choices?.[0]?.message?.content;
    const result = normalizeResult(parseJsonResponse(content));
    cache.set(key, { createdAt: Date.now(), result });
    return result;
  } catch (error) {
    console.warn('OpenRouter scam detection failed, using regex fallback:', error.message);
    const result = fallbackDetect(caller, callData);
    cache.set(key, { createdAt: Date.now(), result });
    return result;
  }
}

module.exports = { detectScam, fallbackDetect, parseJsonResponse };
