const crypto = require('crypto');
const twilio = require('twilio');

function buildHoneypotTwiML(scamType, caller, callId = crypto.randomUUID()) {
  const response = new twilio.twiml.VoiceResponse();
  const dial = response.dial({
    action: '/webhook/call-status',
    method: 'POST'
  });
  const sipUri = process.env.ASTERISK_SIP_URI || 'sip:honeypot@asterisk:5060';

  const params = new URLSearchParams({
    'X-Scam-Type': scamType || 'unknown',
    'X-Caller': caller || 'unknown',
    'X-Call-ID': callId
  });

  dial.sip(`${sipUri}?${params.toString()}`);
  return { callId, twiml: response.toString() };
}

function buildRejectTwiML() {
  const response = new twilio.twiml.VoiceResponse();
  response.say({ language: 'es-ES', voice: 'alice' }, 'Lo sentimos, este numero no esta disponible.');
  response.hangup();
  return response.toString();
}

module.exports = { buildHoneypotTwiML, buildRejectTwiML };
